import "global-jsdom/register";
import { afterEach, test } from "node:test";
import assert from "node:assert/strict";
import { act, cleanup, renderHook, waitFor } from "@testing-library/react";
import { usePickup } from "../src/components/use-pickup";
import type { Position, VehicleId } from "../src/lib/domain";
import type { RoadRoute } from "../src/lib/pickups";

afterEach(() => cleanup());

const vehicleId: VehicleId = "SHUTTLE-01";
const base = Date.now();

function fix(second: number, overrides: Partial<Position> = {}): Position {
  const at = new Date(base + second * 1000).toISOString();
  return {
    vehicle_id: vehicleId,
    revision: second + 1,
    session_id: "a0000000-0000-4000-8000-000000000001",
    sequence: second + 1,
    latitude: 13.7286,
    longitude: 100.4745,
    accuracy_meters: 5,
    speed_meters_per_second: 6,
    bearing_degrees: 180,
    captured_at: at,
    received_at: at,
    ...overrides,
  };
}

const route: RoadRoute = {
  points: [
    [13.7286, 100.4745],
    [13.7146, 100.4776],
  ],
  durationSeconds: 600,
  distanceMeters: 1800,
  fetchedAt: new Date(base).toISOString(),
  vehicleId,
  stopId: "talat-phlu",
  sourceRevision: 1,
  trafficAware: true,
  provider: "tomtom",
};

type Props = { position: Position | null; now: number };

function mountPickup(t: { mock: { method: typeof import("node:test").mock.method } }) {
  const requests: unknown[] = [];
  t.mock.method(globalThis, "fetch", async (_url: string, init: RequestInit) => {
    requests.push(JSON.parse(String(init.body)));
    return Response.json(route);
  });
  const hook = renderHook(({ position, now }: Props) => usePickup({ position, vehicleId, now, demo: false }), {
    initialProps: { position: null, now: base } as Props,
  });
  const feed = (second: number, position: Position | null = fix(second)) =>
    act(() => hook.rerender({ position, now: base + second * 1000 + 200 }));
  return { hook, requests, feed };
}

test("a stable fresh GPS signal loads the selected route once and shows the ETA", async (t) => {
  const { hook, requests, feed } = mountPickup(t);
  act(() => hook.result.current.select("talat-phlu"));
  await feed(0);
  await feed(1);
  await feed(2);
  assert.equal(requests.length, 0, "two seconds of fixes are not yet a stable signal");
  await feed(3);
  await waitFor(() => assert.equal(hook.result.current.estimate?.kind, "estimated"));
  assert.deepEqual(requests, [{ vehicleId, stopId: "talat-phlu" }]);
  assert.deepEqual(hook.result.current.estimate, { kind: "estimated", distanceMeters: 1800, remainingMinutes: 10 });
  await feed(4);
  await feed(5);
  assert.equal(requests.length, 1, "later fixes reuse the cached route");
});

test("duplicate fixes never establish a stable signal", async (t) => {
  const { hook, requests, feed } = mountPickup(t);
  act(() => hook.result.current.select("talat-phlu"));
  for (const second of [0, 1, 2, 3, 4, 5]) await feed(second, fix(0));
  assert.equal(requests.length, 0);
  assert.equal(hook.result.current.route, null);
});

test("losing vehicle GPS clears the route and latches the no-GPS state with the last fix time", async (t) => {
  const { hook, feed } = mountPickup(t);
  act(() => hook.result.current.select("talat-phlu"));
  for (const second of [0, 1, 2, 3]) await feed(second);
  await waitFor(() => assert.notEqual(hook.result.current.route, null));
  const last = fix(3);
  await act(() => hook.rerender({ position: last, now: base + 15_000 }));
  assert.equal(hook.result.current.route, null);
  assert.equal(hook.result.current.estimate, null);
  assert.equal(hook.result.current.silentSince, last.captured_at);
  assert.equal(hook.result.current.selected?.id, "talat-phlu", "the pickup selection is kept");
});

test("a fix less accurate than 50 m never starts a route request", async (t) => {
  const { hook, requests, feed } = mountPickup(t);
  act(() => hook.result.current.select("tha-phra"));
  for (const second of [0, 1, 2, 3, 4]) await feed(second, fix(second, { accuracy_meters: 51 }));
  assert.equal(requests.length, 0);
  assert.equal(hook.result.current.routeStatus, "รอตำแหน่งรถที่ชัดเจนและเป็นปัจจุบัน");
});

function stubGeolocation(
  t: { mock: { method: typeof import("node:test").mock.method } },
  respond: (success: PositionCallback, failure: PositionErrorCallback) => void,
) {
  const geolocation = {
    getCurrentPosition: (success: PositionCallback, failure: PositionErrorCallback) => respond(success, failure),
  };
  Object.defineProperty(navigator, "geolocation", { value: geolocation, configurable: true });
  t.mock.method(globalThis, "fetch", async () => Response.json(route));
}

test("denied location shows the top notice and keeps the button usable", async (t) => {
  stubGeolocation(t, (_success, failure) => failure({ code: 1 } as GeolocationPositionError));
  const { result } = renderHook(() => usePickup({ position: null, vehicleId, now: base, demo: false }));
  act(() => result.current.locate());
  await waitFor(() => assert.equal(result.current.locationMessage, "ยังไม่ได้อนุญาตตำแหน่ง เลือกจุดขึ้นรถเองได้"));
  assert.equal(result.current.locating, false);
});

test("the nearest-pickup lookup selects the closest boarding point", async (t) => {
  stubGeolocation(t, (success) =>
    success({
      coords: { latitude: 13.7301, longitude: 100.4736, accuracy: 10 },
      timestamp: Date.now(),
    } as GeolocationPosition),
  );
  const { result } = renderHook(() => usePickup({ position: null, vehicleId, now: base, demo: false }));
  act(() => result.current.locate());
  await waitFor(() => assert.equal(result.current.selected?.id, "tha-phra"));
  assert.equal(result.current.selection?.source, "nearest");
  assert.equal(result.current.locationMessage, null);
});

test("choosing a pickup by hand cancels a pending lookup and clears its error", async (t) => {
  let answer: PositionCallback | undefined;
  stubGeolocation(t, (success) => {
    answer = success;
  });
  const { result } = renderHook(() => usePickup({ position: null, vehicleId, now: base, demo: false }));
  act(() => result.current.locate());
  assert.equal(result.current.locating, true);
  act(() => result.current.select("talat-phlu"));
  await act(async () =>
    answer?.({
      coords: { latitude: 13.7301, longitude: 100.4736, accuracy: 10 },
      timestamp: Date.now(),
    } as GeolocationPosition),
  );
  assert.equal(result.current.selected?.id, "talat-phlu");
  assert.equal(result.current.selection?.source, "manual");
  assert.equal(result.current.locating, false);
});
