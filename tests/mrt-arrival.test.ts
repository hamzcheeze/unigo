import { test } from "node:test";
import assert from "node:assert/strict";
import { positionSchema, type Position, type TripStatus } from "../src/lib/domain";
import { advanceArrival, pickupArrivalNotice, type ArrivalState } from "../src/lib/pickup-arrival";
import { advanceMrtApproach } from "../src/lib/mrt-approach";
import type { PickupSelection, RoadRoute } from "../src/lib/pickups";

const now = Date.parse("2026-11-07T03:00:00Z");
const selection: PickupSelection = { stopId: "tha-phra", source: "manual", revision: 1 };
const route: RoadRoute = {
  points: [[13.729377, 100.474142], [13.730175, 100.473615]], distanceMeters: 110, durationSeconds: 120,
  vehicleId: "SHUTTLE-01", stopId: "tha-phra", sourceRevision: 1,
  fetchedAt: new Date(now).toISOString(), trafficAware: true, provider: "tomtom",
};
const trip: TripStatus = { kind: "running", tripId: "round-1", departedAt: new Date(now - 600000).toISOString(),
  stage: "after-bts", btsPassedAt: new Date(now - 60000).toISOString(), mrtPassedAt: null };
const initial: ArrivalState = { key: null, kind: "watching" };
function fix(elapsed: number, latitude = 13.730175, longitude = 100.473615, patch: Partial<Position> = {}): Position {
  return {
    vehicle_id: "SHUTTLE-01", revision: elapsed + 1, session_id: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa", sequence: elapsed + 1,
    latitude, longitude, accuracy_meters: 5, speed_meters_per_second: 0, bearing_degrees: 135,
    captured_at: new Date(now + elapsed).toISOString(), received_at: new Date(now + elapsed).toISOString(), trip_status: trip, ...patch,
  };
}
function step(state: ArrivalState = initial, elapsed = 0, latitude = 13.730175, longitude = 100.473615, patch: Partial<Position> = {}) {
  return advanceArrival({ state, vehicleId: "SHUTTLE-01", selection, position: fix(elapsed, latitude, longitude, patch), route, now: now + elapsed, demo: false });
}
function approach() {
  const start = step(initial, 0, 13.729377, 100.474142);
  return step(start, 5000, 13.73015, 100.47363);
}

test("outbound stop inside the pickup circle cannot arrive before BTS even at the route endpoint", () => {
  const outbound: TripStatus = { ...trip, stage: "before-bts", btsPassedAt: null };
  let state: ArrivalState = initial;
  for (const elapsed of [0, 2000, 4000, 60000]) state = step(state, elapsed, 13.73015, 100.4739, { trip_status: outbound });
  assert.deepEqual(state, { key: "SHUTTLE-01:tha-phra:1", kind: "watching" });
  assert.equal(step(initial, 0, 13.729377, 100.474142, { trip_status: outbound }).kind, "watching");
});

test("same-round inbound movement then a stationary stop confirms and latches the existing sixty-second deadline", () => {
  const confirming = approach();
  assert.equal(confirming.kind, "confirming-mrt");
  const arrived = step(confirming, 7000, 13.73015, 100.47363);
  assert.deepEqual(arrived, { key: "SHUTTLE-01:tha-phra:1", kind: "arrived", reloadAt: now + 67000 });
  assert.deepEqual(step(arrived, 20000, 13.729377, 100.474142, { trip_status: { kind: "unknown" } }), arrived);
});

test("southeast outbound movement is rejected even with after-BTS metadata and a misleading northward bearing", () => {
  let state = step(initial, 0, 13.7305, 100.4734, { bearing_degrees: 330 });
  state = step(state, 5000, 13.73015, 100.47363, { bearing_degrees: 330 });
  state = step(state, 7000, 13.73015, 100.47363, { bearing_degrees: 330 });
  assert.equal(state.kind, "tracking-mrt");
  if (state.kind !== "tracking-mrt") throw new Error("Expected unconfirmed MRT approach");
  assert.equal(state.approach.kind, "tracking");
});

test("a stationary late joiner and small GPS jitter cannot manufacture inbound direction", () => {
  let state = step();
  for (const [elapsed, latitude, longitude] of [[2000, 13.73018, 100.47362], [4000, 13.73016, 100.47361], [6000, 13.730175, 100.473615]]) {
    state = step(state, elapsed, latitude, longitude);
    assert.equal(state.kind, "tracking-mrt");
  }
});

test("missing, unknown, waiting, passed and malformed trip metadata preserve GPS but block MRT arrival", () => {
  for (const status of [undefined, null, {}, { kind: "unknown" }, { kind: "at-condo", arrivedAt: new Date(now).toISOString(), tripId: null },
    { ...trip, stage: "after-mrt", mrtPassedAt: new Date(now - 10000).toISOString() }, { ...trip, btsPassedAt: null }, { ...trip, departedAt: "invalid" }]) {
    const position = positionSchema.parse({ ...fix(2000), trip_status: status });
    assert.equal(position.latitude, 13.730175);
    assert.equal(advanceArrival({ state: approach(), vehicleId: "SHUTTLE-01", selection, position, route, now: now + 2000, demo: false }).kind, "watching");
  }
});

test("future passage timestamps and passage after GPS capture cannot authorize the return leg", () => {
  for (const btsPassedAt of [new Date(now + 1).toISOString(), new Date(now + 10000).toISOString()]) {
    assert.equal(step(initial, 0, 13.730175, 100.473615, { trip_status: { ...trip, btsPassedAt } }).kind, "watching");
  }
});

test("GPS gaps, stale fixes, null accuracy and jumps clear approach proof before arrival", () => {
  const pending = approach();
  const gap = step(pending, 16000, 13.73015, 100.47363);
  assert.equal(gap.kind, "tracking-mrt");
  assert.equal(step(gap, 18000, 13.73015, 100.47363).kind, "tracking-mrt");
  for (const patch of [{ accuracy_meters: null }, { accuracy_meters: 51 }, { captured_at: new Date(now - 10001).toISOString() }]) {
    assert.equal(step(pending, 7000, 13.73015, 100.47363, patch).kind, "watching");
  }
  const first = step(initial, 0, 13.729377, 100.474142);
  const jump = step(first, 1, 13.73015, 100.47363);
  assert.equal(jump.kind, "tracking-mrt");
  assert.equal(step(jump, 2001, 13.73015, 100.47363).kind, "tracking-mrt");
});

test("a new round, unknown leg and selection changes cannot inherit an inbound proof", () => {
  const pending = approach();
  assert.equal(step(pending, 7000, 13.73015, 100.47363, { trip_status: { ...trip, tripId: "round-2" } }).kind, "tracking-mrt");
  const unknown = step(pending, 6000, 13.73015, 100.47363, { trip_status: { kind: "unknown" } });
  assert.equal(step(unknown, 8000, 13.73015, 100.47363).kind, "tracking-mrt");
  assert.equal(advanceArrival({ state: pending, vehicleId: "SHUTTLE-01", selection: { ...selection, revision: 2 }, position: fix(7000), route, now: now + 7000, demo: false }).kind, "tracking-mrt");
  assert.equal(advanceArrival({ state: pending, vehicleId: "SHUTTLE-02", selection, position: fix(7000), route, now: now + 7000, demo: false }).kind, "watching");
});

test("duplicate capture timestamps cannot confirm a direction or advance arrival", () => {
  const first = advanceMrtApproach({ previous: null, position: fix(0, 13.729377, 100.474142), now });
  assert.ok(first);
  assert.deepEqual(advanceMrtApproach({ previous: first, position: fix(0), now }), first);
  const pending = approach();
  assert.deepEqual(step(pending, 6000, 13.73015, 100.47363, { captured_at: new Date(now + 5000).toISOString() }), pending);
});

test("uncertain MRT arrival and lost GPS get plain status copy; BTS gets no new notice", () => {
  assert.equal(pickupArrivalNotice({ state: step(), selection, position: fix(0), now, demo: false }), "ยังยืนยันการมาถึงฝั่งขากลับไม่ได้");
  assert.equal(pickupArrivalNotice({ state: initial, selection, position: fix(0), now: now + 10001, demo: false }), "สัญญาณ GPS รถขาดช่วง ยังยืนยันการมาถึงไม่ได้");
  assert.equal(pickupArrivalNotice({ state: initial, selection: { ...selection, stopId: "talat-phlu" }, position: fix(0), now, demo: false }), null);
});


test("a subsecond near-threshold GPS spike cannot establish inbound direction", () => {
  const origin = fix(0, 13.729377, 100.474142);
  const first = advanceMrtApproach({ previous: null, position: origin, now });
  const near = fix(20, 13.729377 + 0.000235, 100.474142 - 0.000155);
  const spike = advanceMrtApproach({ previous: first, position: near, now: now + 20 });
  assert.equal(spike?.kind, "tracking");
  assert.equal(spike?.origin.capturedAt, now + 20);
});


test("cumulative small reverse movements clear previously confirmed inbound direction", () => {
  let previous = advanceMrtApproach({ previous: null, position: fix(0, 13.729377, 100.474142), now });
  previous = advanceMrtApproach({ previous, position: fix(5000, 13.7298, 100.47386), now: now + 5000 });
  assert.equal(previous?.kind, "inbound");
  for (let index = 1; index <= 6; index++) {
    previous = advanceMrtApproach({ previous, position: fix(5000 + index * 1000, 13.7298 - index * 0.000038, 100.47386 + index * 0.000025), now: now + 5000 + index * 1000 });
  }
  assert.equal(previous?.kind, "tracking");
  const stopped = advanceMrtApproach({ previous, position: fix(13000, 13.7298 - 6 * 0.000038, 100.47386 + 6 * 0.000025), now: now + 13000 });
  assert.equal(stopped?.kind, "tracking");
});
