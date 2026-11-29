import { z } from "zod";
import { vehicleIdSchema } from "@/lib/domain";
import { pickupStopIdSchema } from "@/lib/pickups";
import { routingConfig } from "@/server/config";
import { jsonReply, readRequestJson } from "@/server/http";
import { planPickupRoute, type RouteError } from "@/server/road-routing";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const requestSchema = z.object({ vehicleId: vehicleIdSchema, stopId: pickupStopIdSchema }).strict();
const STATUS_BY_ERROR: Record<RouteError, number> = {
  storage_unavailable: 503,
  vehicle_unavailable: 409,
  vehicle_position_inaccurate: 422,
  vehicle_outside_service_area: 422,
  routing_unavailable: 503,
  route_not_found: 404,
};

export async function POST(request: Request) {
  let raw: unknown;
  try {
    raw = await readRequestJson(request);
  } catch {
    return jsonReply({ error: "invalid_request" }, 400);
  }
  const input = requestSchema.safeParse(raw);
  if (!input.success) return jsonReply({ error: "invalid_request" }, 400);
  const config = routingConfig();
  if (config.kind === "missing") return jsonReply({ error: config.error }, 503);
  const outcome = await planPickupRoute({ ...config, ...input.data });
  return outcome.kind === "route"
    ? jsonReply(outcome.route, 200)
    : jsonReply({ error: outcome.error }, STATUS_BY_ERROR[outcome.error]);
}
