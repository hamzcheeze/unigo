import { incomingPositionSchema } from "@/lib/domain";
import { ingestionConfig } from "@/server/config";
import { BodyTooLargeError, jsonReply, readRequestJson } from "@/server/http";
import { authorizeDriver, captureRejection } from "@/server/ingestion";
import { storePosition } from "@/server/position-store";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function POST(request: Request) {
  const config = ingestionConfig();
  if (!config) return jsonReply({ error: "server_not_configured" }, 503);
  let raw: unknown;
  try {
    raw = await readRequestJson(request);
  } catch (error) {
    return error instanceof BodyTooLargeError
      ? jsonReply({ error: "body_too_large" }, 413)
      : jsonReply({ error: "invalid_json" }, 400);
  }
  const parsed = incomingPositionSchema.safeParse(raw);
  if (!parsed.success) return jsonReply({ error: "invalid_position" }, 400);
  const position = parsed.data;
  if (!authorizeDriver(request.headers.get("authorization"), position.vehicleId, config.tokens))
    return jsonReply({ error: "unauthorized" }, 401);
  const rejection = captureRejection(position);
  if (rejection) return jsonReply({ error: rejection }, 422);
  const result = await storePosition(config.storage, position);
  if (!result) return jsonReply({ error: "storage_unavailable" }, 503);
  if (!result.accepted) return jsonReply({ error: result.reason }, 409);
  return jsonReply({ accepted: true, revision: result.revision }, 200);
}
