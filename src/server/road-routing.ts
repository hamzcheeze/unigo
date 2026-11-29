import { z } from "zod";
import { freshness, MAX_ROUTE_ACCURACY_METERS, type Position, type VehicleId } from "../lib/domain";
import {
  insideServiceArea,
  PICKUP_STOPS,
  routeResponseSchema,
  type PickupStop,
  type PickupStopId,
  type RoadRoute,
} from "../lib/pickups";
import type { StorageAccess } from "./config";
import { readBoundedText } from "./http";
import { readVehiclePosition } from "./position-store";

export type RouteError =
  | "storage_unavailable"
  | "vehicle_unavailable"
  | "vehicle_position_inaccurate"
  | "vehicle_outside_service_area"
  | "routing_unavailable"
  | "route_not_found";
export type RouteOutcome = { kind: "route"; route: RoadRoute } | { kind: "error"; error: RouteError };

const pointSchema = z.object({
  latitude: z.number().finite().min(-90).max(90),
  longitude: z.number().finite().min(-180).max(180),
});
const providerSchema = z.object({
  routes: z
    .array(
      z.object({
        summary: z.object({
          lengthInMeters: z.number().finite().nonnegative(),
          travelTimeInSeconds: z.number().finite().nonnegative(),
        }),
        legs: z
          .array(z.object({ points: z.array(pointSchema).min(2).max(20000) }))
          .min(1)
          .max(4),
      }),
    )
    .min(1)
    .max(1),
});

const PROVIDER_RESPONSE_LIMIT_BYTES = 2_000_000;
const ROUTE_CACHE_MS = 30_000;
const cache = new Map<string, { expires: number; outcome: RouteOutcome }>();
const pending = new Map<string, Promise<RouteOutcome>>();
const failure = (error: RouteError): RouteOutcome => ({ kind: "error", error });

function routablePosition(position: Position | null, vehicleId: VehicleId): Position | RouteError {
  if (!position || position.vehicle_id !== vehicleId || freshness(position).kind !== "live")
    return "vehicle_unavailable";
  if (position.accuracy_meters === null || position.accuracy_meters > MAX_ROUTE_ACCURACY_METERS)
    return "vehicle_position_inaccurate";
  if (!insideServiceArea(position)) return "vehicle_outside_service_area";
  return position;
}

async function requestTomTomRoute(tomtomKey: string, position: Position, stop: PickupStop): Promise<RouteOutcome> {
  try {
    const endpoint = new URL(
      `https://api.tomtom.com/routing/1/calculateRoute/${position.latitude},${position.longitude}:${stop.latitude},${stop.longitude}/json`,
    );
    endpoint.search = new URLSearchParams({
      key: tomtomKey,
      traffic: "true",
      departAt: "now",
      travelMode: "car",
      routeType: "fastest",
      maxAlternatives: "0",
      routeRepresentation: "polyline",
    }).toString();
    if (position.bearing_degrees !== null && (position.speed_meters_per_second ?? 0) > 1)
      endpoint.searchParams.set("vehicleHeading", String(Math.round(position.bearing_degrees) % 360));
    const upstream = await fetch(endpoint, { cache: "no-store", signal: AbortSignal.timeout(8000), redirect: "error" });
    if (!upstream.ok) return failure("routing_unavailable");
    const data = providerSchema.safeParse(
      JSON.parse(await readBoundedText(upstream.body, PROVIDER_RESPONSE_LIMIT_BYTES)),
    );
    const route = data.success ? data.data.routes[0] : undefined;
    if (!route) return failure("route_not_found");
    const body = routeResponseSchema.safeParse({
      points: route.legs.flatMap((leg) => leg.points.map((point) => [point.latitude, point.longitude])),
      durationSeconds: route.summary.travelTimeInSeconds,
      distanceMeters: route.summary.lengthInMeters,
      fetchedAt: new Date().toISOString(),
      vehicleId: position.vehicle_id,
      stopId: stop.id,
      sourceRevision: position.revision,
      trafficAware: true,
      provider: "tomtom",
    });
    return body.success ? { kind: "route", route: body.data } : failure("routing_unavailable");
  } catch {
    return failure("routing_unavailable");
  }
}

export async function planPickupRoute({
  tomtomKey,
  storage,
  vehicleId,
  stopId,
}: {
  tomtomKey: string;
  storage: StorageAccess;
  vehicleId: VehicleId;
  stopId: PickupStopId;
}): Promise<RouteOutcome> {
  const stop = PICKUP_STOPS.find((item) => item.id === stopId);
  if (!stop) throw new Error(`unknown pickup stop ${stopId}`);
  const snapshot = await readVehiclePosition(storage, vehicleId);
  if (snapshot.kind === "unavailable") return failure("storage_unavailable");
  const position = routablePosition(snapshot.position, vehicleId);
  if (typeof position === "string") return failure(position);

  const cacheKey = `${vehicleId}:${stopId}`;
  const cached = cache.get(cacheKey);
  if (cached && cached.expires > Date.now()) return cached.outcome;
  const existing = pending.get(cacheKey);
  if (existing) return existing;
  const job = requestTomTomRoute(tomtomKey, position, stop)
    .then((outcome) => {
      cache.set(cacheKey, { expires: Date.now() + ROUTE_CACHE_MS, outcome });
      return outcome;
    })
    .finally(() => pending.delete(cacheKey));
  pending.set(cacheKey, job);
  return job;
}
