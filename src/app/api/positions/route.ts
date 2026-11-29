import { incomingPositionSchema } from "../../../lib/domain";
import { authorizeDriver, boundedJson, captureRejection, parseDriverTokens } from "../../../lib/ingestion";
import { storePosition } from "../../../lib/store-position";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
function reply(body: unknown, status: number) {
  return Response.json(body, { status, headers: { "Cache-Control": "no-store" } });
}
export async function POST(request: Request) {
  const tokens = parseDriverTokens(process.env.DRIVER_TOKENS_JSON);
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!tokens || !url || !key) return reply({ error: "server_not_configured" }, 503);
  let raw: unknown;
  try {
    raw = await boundedJson(request);
  } catch (error) {
    return reply(
      { error: error instanceof Error && error.message === "body_too_large" ? "body_too_large" : "invalid_json" },
      error instanceof Error && error.message === "body_too_large" ? 413 : 400,
    );
  }
  const parsed = incomingPositionSchema.safeParse(raw);
  if (!parsed.success) return reply({ error: "invalid_position" }, 400);
  const position = parsed.data;
  if (!authorizeDriver(request.headers.get("authorization"), position.vehicleId, tokens))
    return reply({ error: "unauthorized" }, 401);
  const rejection = captureRejection(position);
  if (rejection) return reply({ error: rejection }, 422);
  const result = await storePosition(url, key, position);
  if (!result) return reply({ error: "storage_unavailable" }, 503);
  if (!result.accepted) return reply({ error: result.reason }, 409);
  return reply({ accepted: true, revision: result.revision }, 200);
}
