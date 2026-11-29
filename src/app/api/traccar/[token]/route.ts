import { incomingPositionSchema } from "@/lib/domain";
import { ingestionConfig } from "@/server/config";
import { BodyTooLargeError, jsonReply, readRequestText } from "@/server/http";
import { captureRejection, vehicleForToken } from "@/server/ingestion";
import { storePosition } from "@/server/position-store";
import { fieldsFromJson, fieldsFromParams, toIncomingPosition } from "@/server/traccar";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
type Context = { params: Promise<{ token: string }> };

async function readFields(request: Request) {
  const query = new URL(request.url).searchParams;
  if (request.method === "GET" || query.has("lat") || query.has("location")) return fieldsFromParams(query);
  const body = await readRequestText(request);
  const contentType = request.headers.get("content-type") ?? "";
  if (contentType.startsWith("application/json")) return fieldsFromJson(JSON.parse(body));
  return fieldsFromParams(new URLSearchParams(body));
}

async function receive(request: Request, context: Context) {
  const config = ingestionConfig();
  if (!config) return jsonReply({ error: "server_not_configured" }, 503);
  const { token } = await context.params;
  const vehicleId = token.length <= 256 ? vehicleForToken(token, config.tokens) : null;
  if (!vehicleId) return jsonReply({ error: "unauthorized" }, 401);
  let fields;
  try {
    fields = await readFields(request);
  } catch (error) {
    return error instanceof BodyTooLargeError
      ? jsonReply({ error: "body_too_large" }, 413)
      : jsonReply({ error: "invalid_body" }, 400);
  }
  const mapped = toIncomingPosition(fields, vehicleId);
  if ("error" in mapped) return jsonReply({ error: mapped.error }, mapped.error === "device_mismatch" ? 403 : 400);
  const parsed = incomingPositionSchema.safeParse(mapped.position);
  if (!parsed.success) return jsonReply({ error: "invalid_position" }, 400);
  const rejection = captureRejection(parsed.data);
  if (rejection) return jsonReply({ accepted: false, reason: rejection }, 200);
  const result = await storePosition(config.storage, parsed.data);
  if (!result) return jsonReply({ error: "storage_unavailable" }, 503);
  return jsonReply(result, 200);
}

export const GET = receive;
export const POST = receive;
