import { incomingPositionSchema } from "../../../../lib/domain";
import { boundedText, captureRejection, parseDriverTokens } from "../../../../lib/ingestion";
import { storePosition } from "../../../../lib/store-position";
import { fieldsFromJson, fieldsFromParams, toIncomingPosition, vehicleForToken } from "../../../../lib/traccar";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
type Context = { params: Promise<{ token: string }> };

function reply(body: unknown, status: number) {
  return Response.json(body, { status, headers: { "Cache-Control": "no-store" } });
}
async function readFields(request: Request) {
  const query = new URL(request.url).searchParams;
  if (request.method === "GET" || query.has("lat") || query.has("location")) return fieldsFromParams(query);
  const body = await boundedText(request);
  const contentType = request.headers.get("content-type") ?? "";
  if (contentType.startsWith("application/json")) return fieldsFromJson(JSON.parse(body));
  return fieldsFromParams(new URLSearchParams(body));
}

async function receive(request: Request, context: Context) {
  const tokens = parseDriverTokens(process.env.DRIVER_TOKENS_JSON);
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!tokens || !url || !key) return reply({ error: "server_not_configured" }, 503);
  const { token } = await context.params;
  const vehicleId = token.length <= 256 ? vehicleForToken(token, tokens) : null;
  if (!vehicleId) return reply({ error: "unauthorized" }, 401);
  let fields;
  try {
    fields = await readFields(request);
  } catch (error) {
    const tooLarge = error instanceof Error && error.message === "body_too_large";
    return reply({ error: tooLarge ? "body_too_large" : "invalid_body" }, tooLarge ? 413 : 400);
  }
  const mapped = toIncomingPosition(fields, vehicleId);
  if ("error" in mapped) return reply({ error: mapped.error }, mapped.error === "device_mismatch" ? 403 : 400);
  const parsed = incomingPositionSchema.safeParse(mapped.position);
  if (!parsed.success) return reply({ error: "invalid_position" }, 400);
  const rejection = captureRejection(parsed.data);
  if (rejection) return reply({ accepted: false, reason: rejection }, 200);
  const result = await storePosition(url, key, parsed.data);
  if (!result) return reply({ error: "storage_unavailable" }, 503);
  return reply(result, 200);
}

export const GET = receive;
export const POST = receive;
