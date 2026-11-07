import { freshness, type Position } from "./domain";
import { distanceMeters } from "./geofence";
import { PICKUP_STOPS } from "./pickups";

type ApproachFix = { latitude: number; longitude: number; accuracy: number; capturedAt: number; along: number; across: number };
export type MrtApproach = { kind: "tracking" | "inbound"; tripId: string; origin: ApproachFix; last: ApproachFix; furthest: ApproachFix };

export function advanceMrtApproach({ previous, position, now }: {
  previous: MrtApproach | null; position: Position; now: number;
}): MrtApproach | null {
  const trip = position.trip_status;
  const capturedAt = Date.parse(position.captured_at);
  if (!trip || trip.kind !== "running" || trip.stage !== "after-bts" || trip.btsPassedAt === null
    || Date.parse(trip.departedAt) > Date.parse(trip.btsPassedAt)
    || Date.parse(trip.btsPassedAt) > Math.min(now, capturedAt)
    || freshness(position, now).kind !== "live" || position.accuracy_meters === null || position.accuracy_meters > 50) return null;
  const stop = PICKUP_STOPS.find(value => value.id === "tha-phra");
  if (!stop) return null;
  const metresPerDegree = 6371000 * Math.PI / 180;
  const longitudeScale = Math.cos(stop.latitude * Math.PI / 180);
  const axisNorth = stop.latitude - 13.729377;
  const axisEast = (stop.longitude - 100.474142) * longitudeScale;
  const axisLength = Math.hypot(axisNorth, axisEast);
  const north = (position.latitude - stop.latitude) * metresPerDegree;
  const east = (position.longitude - stop.longitude) * metresPerDegree * longitudeScale;
  const fix: ApproachFix = {
    latitude: position.latitude, longitude: position.longitude, accuracy: position.accuracy_meters, capturedAt,
    along: (north * axisNorth + east * axisEast) / axisLength,
    across: (east * axisNorth - north * axisEast) / axisLength,
  };
  if (fix.along < -500 || fix.along > 50 || Math.abs(fix.across) + fix.accuracy > 80) return null;
  const restart = (): MrtApproach => ({ kind: "tracking", tripId: trip.tripId, origin: fix, last: fix, furthest: fix });
  if (!previous || previous.tripId !== trip.tripId) return restart();
  if (capturedAt <= previous.last.capturedAt) return previous;
  const elapsed = (capturedAt - previous.last.capturedAt) / 1000;
  const moved = distanceMeters(previous.last, fix);
  const uncertainty = previous.last.accuracy + fix.accuracy;
  if (elapsed > 10 || moved > elapsed * 45 + uncertainty || fix.along < previous.furthest.along - previous.furthest.accuracy - fix.accuracy - 10) return restart();
  const forward = fix.along - previous.origin.along;
  const lateral = fix.across - previous.origin.across;
  const inbound = previous.kind === "inbound" || (previous.origin.along <= -20 && capturedAt - previous.origin.capturedAt >= 2000
    && forward > 20 + previous.origin.accuracy + fix.accuracy
    && forward / Math.hypot(forward, lateral) >= 0.7);
  return { ...previous, kind: inbound ? "inbound" : "tracking", last: fix, furthest: fix.along > previous.furthest.along ? fix : previous.furthest };
}
