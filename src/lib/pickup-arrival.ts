import { freshness, type Position, type VehicleId } from "./domain";
import { distanceMeters, withinPickupRadius } from "./geofence";
import { PICKUP_STOPS, type PickupSelection, type RoadRoute } from "./pickups";
import { remainingRoute } from "./remaining-route";
import { advanceMrtApproach, type MrtApproach } from "./mrt-approach";

export type ArrivalState = { key: string | null } & (
  | { kind: "watching" }
  | { kind: "confirming"; firstCapturedAt: number; lastCapturedAt: number }
  | { kind: "arrived"; reloadAt: number }
  | { kind: "tracking-mrt"; approach: MrtApproach }
  | { kind: "confirming-mrt"; approach: MrtApproach; firstCapturedAt: number; lastCapturedAt: number }
);

export function arrivalKey(vehicleId: VehicleId, selection: PickupSelection | null): string | null {
  return selection ? `${vehicleId}:${selection.stopId}:${selection.revision}` : null;
}

export function advanceArrival({ state, vehicleId, selection, position, route, now, demo }: {
  state: ArrivalState; vehicleId: VehicleId; selection: PickupSelection | null;
  position: Position | null; route: RoadRoute | null; now: number; demo: boolean;
}): ArrivalState {
  const key = arrivalKey(vehicleId, selection);
  if (!demo && key !== null && state.key === key && state.kind === "arrived") return state;
  const stop = PICKUP_STOPS.find(value => value.id === selection?.stopId);
  const watching: ArrivalState = { key, kind: "watching" };
  if (demo || !stop || !position || position.vehicle_id !== vehicleId || !route || route.vehicleId !== vehicleId || route.stopId !== stop.id
    || freshness(position, now).kind !== "live" || position.accuracy_meters === null) return watching;
  let approach: MrtApproach | null = null;
  if (stop.id === "tha-phra") {
    const previous = state.key === key && (state.kind === "tracking-mrt" || state.kind === "confirming-mrt") ? state.approach : null;
    approach = advanceMrtApproach({ previous, position, now });
    if (!approach) return watching;
    const tracking: ArrivalState = { key, kind: "tracking-mrt", approach };
    if (approach.kind !== "inbound" || !withinPickupRadius({ ...position, accuracy: position.accuracy_meters }, stop)) return tracking;
    const progress = remainingRoute({ route, position, now });
    if (!progress || route.distanceMeters * progress.remainingFraction > 50) return tracking;
    const capturedAt = Date.parse(position.captured_at);
    if (state.key !== key || state.kind !== "confirming-mrt" || state.approach.tripId !== approach.tripId
      || capturedAt - state.lastCapturedAt > 10000) return { key, kind: "confirming-mrt", approach, firstCapturedAt: capturedAt, lastCapturedAt: capturedAt };
    if (capturedAt <= state.lastCapturedAt) return state;
    return capturedAt - state.firstCapturedAt >= 2000
      ? { key, kind: "arrived", reloadAt: now + 60000 }
      : { ...state, approach, lastCapturedAt: capturedAt };
  }
  if (!withinPickupRadius({ ...position, accuracy: position.accuracy_meters }, stop)) return watching;
  const progress = remainingRoute({ route, position, now });
  if (!progress || route.distanceMeters * progress.remainingFraction > 50) return watching;
  const capturedAt = Date.parse(position.captured_at);
  if (state.key !== key || state.kind !== "confirming") return { key, kind: "confirming", firstCapturedAt: capturedAt, lastCapturedAt: capturedAt };
  if (capturedAt <= state.lastCapturedAt) return state;
  if (capturedAt - state.lastCapturedAt > 10000) return { key, kind: "confirming", firstCapturedAt: capturedAt, lastCapturedAt: capturedAt };
  return capturedAt - state.firstCapturedAt >= 2000
    ? { key, kind: "arrived", reloadAt: now + 60000 }
    : { ...state, lastCapturedAt: capturedAt };
}

export function pickupArrivalNotice({ state, selection, position, now, demo }: {
  state: ArrivalState; selection: PickupSelection | null; position: Position | null; now: number; demo: boolean;
}): string | null {
  if (demo || selection?.stopId !== "tha-phra" || state.kind === "arrived" || !position) return null;
  if (freshness(position, now).kind !== "live") return "สัญญาณ GPS รถขาดช่วง ยังยืนยันการมาถึงไม่ได้";
  const stop = PICKUP_STOPS.find(value => value.id === "tha-phra");
  return stop && distanceMeters(position, stop) <= 100 ? "ยังยืนยันการมาถึงฝั่งขากลับไม่ได้" : null;
}

export function scheduleArrivalReload({ reloadAt, now, schedule, cancel, onFade, onReload, onVisible }: {
  reloadAt: number; now: () => number;
  schedule: (callback: () => void, delay: number) => number; cancel: (timer: number) => void;
  onFade: () => void; onReload: () => void; onVisible: (callback: () => void) => () => void;
}): () => void {
  let active = true;
  let reloaded = false;
  let reloadTimer: number;
  const reload = () => {
    if (!active || reloaded) return;
    if (now() < reloadAt) {
      cancel(reloadTimer);
      reloadTimer = schedule(reload, reloadAt - now());
      return;
    }
    reloaded = true;
    onReload();
  };
  const fadeTimer = schedule(() => { if (active && !reloaded) onFade(); }, Math.max(0, reloadAt - now() - 180));
  reloadTimer = schedule(reload, Math.max(0, reloadAt - now()));
  const unsubscribe = onVisible(reload);
  if (now() >= reloadAt) reload();
  return () => { active = false; cancel(fadeTimer); cancel(reloadTimer); unsubscribe(); };
}
