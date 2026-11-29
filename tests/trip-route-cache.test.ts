import { test } from "node:test";
import assert from "node:assert/strict";
import { PickupRouteCache, RouteUnavailableError, type RoutePair } from "../src/lib/pickup-route-cache";
import type { RoadRoute } from "../src/lib/pickups";

const first: RoutePair = { vehicleId: "SHUTTLE-01", stopId: "talat-phlu", tripId: "round-1" };
const next: RoutePair = { ...first, tripId: "round-2" };
function road(pair: RoutePair, durationSeconds = 780): RoadRoute {
  return { vehicleId: pair.vehicleId, stopId: pair.stopId, durationSeconds,
    points: [[13.72, 100.47], [13.714582, 100.477552]], distanceMeters: 2000,
    fetchedAt: "2026-11-07T03:00:00Z", sourceRevision: 1, trafficAware: true, provider: "tomtom" };
}

test("a new trip retains geometry but requires manual refresh and cannot reuse the prior countdown", async () => {
  let calls = 0;
  let now = 1000;
  const cache = new PickupRouteCache(async pair => { calls++; return road(pair, calls === 1 ? 780 : 420); }, undefined, () => now);
  await cache.load(first);
  now = 3600000;
  assert.deepEqual(cache.get(next), { kind: "refresh-required", previousSnapshot: null });
  assert.deepEqual(cache.getGeometry(next), road(first));
  await cache.load(next);
  await cache.load(next);
  assert.equal(calls, 1);
  await cache.retry(next);
  assert.equal(calls, 2);
  assert.deepEqual(cache.get(next), { kind: "ready", snapshot: { route: road(next, 420), receivedAt: now } });
  assert.deepEqual(cache.get(first), { kind: "ready", snapshot: { route: road(first), receivedAt: 1000 } });
});

test("the first selection of another pair in the same trip still fetches once", async () => {
  let calls = 0;
  const cache = new PickupRouteCache(async pair => { calls++; return road(pair); });
  for (const pair of [first, { ...first, stopId: "tha-phra" } satisfies RoutePair, { ...first, vehicleId: "SHUTTLE-02" } satisfies RoutePair]) {
    await cache.load(pair);
    await cache.load(pair);
    assert.equal(cache.get(pair)?.kind, "ready");
  }
  assert.equal(calls, 3);
});

test("a cancelled old-trip response cannot replace new-trip data or retained geometry", async () => {
  const delayed = Promise.withResolvers<RoadRoute>();
  const started = Promise.withResolvers<AbortSignal>();
  const cache = new PickupRouteCache(async (pair, signal) => {
    if (pair.tripId === first.tripId) { started.resolve(signal); return delayed.promise; }
    return road(pair, 420);
  }, undefined, () => 2000);
  const previous = cache.load(first);
  const oldSignal = await started.promise;
  cache.cancelExcept({ vehicleId: first.vehicleId, tripId: next.tripId ?? null, stopIds: ["talat-phlu", "tha-phra"] });
  await cache.load(next);
  assert.equal(cache.get(next)?.kind, "refresh-required");
  await cache.retry(next);
  delayed.resolve(road(first));
  await previous;
  assert.equal(oldSignal.aborted, true);
  assert.deepEqual(cache.get(next), { kind: "ready", snapshot: { route: road(next, 420), receivedAt: 2000 } });
  assert.deepEqual(cache.getGeometry(next), road(next, 420));
  assert.deepEqual(cache.get(first), { kind: "refresh-required", previousSnapshot: null });
});

test("passed BTS cancels its 503 backoff while the approaching MRT request stays eligible", async () => {
  const waiting = Promise.withResolvers<void>();
  const calls: string[] = [];
  const mrt = { ...first, stopId: "tha-phra" } satisfies RoutePair;
  const cache = new PickupRouteCache(async pair => {
    calls.push(pair.stopId);
    if (pair.stopId === "talat-phlu") throw new RouteUnavailableError();
    return road(pair);
  }, signal => new Promise((resolve, reject) => {
    waiting.resolve();
    if (signal.aborted) reject(new Error("cancelled"));
    else signal.addEventListener("abort", () => reject(new Error("cancelled")), { once: true });
  }));
  const btsRequest = cache.load(first);
  await waiting.promise;
  await cache.load(mrt);
  cache.cancelExcept({ vehicleId: first.vehicleId, tripId: first.tripId ?? null, stopIds: ["tha-phra"] });
  await btsRequest;
  assert.deepEqual(calls, ["talat-phlu", "tha-phra"]);
  assert.deepEqual(cache.get(first), { kind: "refresh-required", previousSnapshot: null });
  assert.equal(cache.get(mrt)?.kind, "ready");
  await cache.load(first);
  assert.equal(calls.length, 2);
});

test("waiting, unknown or stale GPS cancels every pending request for this vehicle only", async () => {
  const started = Promise.withResolvers<void>();
  const pending = Promise.withResolvers<RoadRoute>();
  const other = { ...first, vehicleId: "SHUTTLE-02" } satisfies RoutePair;
  const cache = new PickupRouteCache(async pair => {
    if (pair.vehicleId === "SHUTTLE-01") { started.resolve(); return pending.promise; }
    return road(pair, 420);
  });
  const request = cache.load(first);
  await started.promise;
  await cache.load(other);
  cache.cancelExcept({ vehicleId: first.vehicleId, tripId: null, stopIds: [] });
  pending.resolve(road(first));
  await request;
  assert.equal(cache.get(first)?.kind, "refresh-required");
  assert.equal(cache.get(other)?.kind, "ready");
  assert.equal(cache.getGeometry(first), null);
});

test("cancellation during refresh retains the prior successful geometry and rejects the late result", async () => {
  let calls = 0;
  const delayed = Promise.withResolvers<RoadRoute>();
  const started = Promise.withResolvers<void>();
  const cache = new PickupRouteCache(async pair => {
    if (++calls === 1) return road(pair);
    started.resolve(); return delayed.promise;
  }, undefined, () => 1000);
  await cache.load(first);
  const refresh = cache.retry(first);
  await started.promise;
  cache.cancel(first);
  delayed.resolve(road(first, 60));
  await refresh;
  assert.deepEqual(cache.get(first), { kind: "refresh-required", previousSnapshot: { route: road(first), receivedAt: 1000 } });
  assert.deepEqual(cache.getGeometry(first), road(first));
});

test("a late uncancelled old-trip response cannot replace newer-trip geometry", async () => {
  const delayed = Promise.withResolvers<RoadRoute>();
  const started = Promise.withResolvers<void>();
  const cache = new PickupRouteCache(async pair => {
    if (pair.tripId === first.tripId) { started.resolve(); return delayed.promise; }
    return road(pair, 420);
  });
  const old = cache.load(first);
  await started.promise;
  await cache.retry(next);
  delayed.resolve(road(first));
  await old;
  assert.deepEqual(cache.getGeometry(next), road(next, 420));
  assert.equal(cache.get(first)?.kind, "ready");
  const entry = cache.get(next);
  assert.equal(entry?.kind, "ready");
  if (entry?.kind !== "ready") throw new Error("Expected the new trip's route");
  assert.equal(entry.snapshot.route.durationSeconds, 420);
});
