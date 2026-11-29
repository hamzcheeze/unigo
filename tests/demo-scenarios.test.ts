import { test } from "node:test";
import assert from "node:assert/strict";
import { demoScenarioSchema, demoState, type DemoScenario } from "../src/components/demo-scenarios";
import { PICKUP_STOPS } from "../src/lib/pickups";

const now = Date.UTC(2026, 10, 8);
function preview(scenario: DemoScenario) {
  return demoState({
    scenario,
    vehicleId: "SHUTTLE-02",
    stopId: "talat-phlu",
    selection: scenario === "initial" ? null : { stopId: "talat-phlu", source: "manual", revision: 1 },
    now,
    select: () => {},
    locate: () => {},
    refreshRoute: () => {},
  });
}
test("demo query accepts only known scenarios", () => {
  assert.equal(demoScenarioSchema.catch("initial").parse("arrived"), "arrived");
  assert.equal(demoScenarioSchema.catch("initial").parse("unknown"), "initial");
});
test("arrival preview remains inspectable without starting a reload", () => {
  const view = preview("arrived");
  assert.equal(view.pickup.arrived, true);
  assert.equal(view.pickup.reloading, false);
  assert.equal(view.pickup.canRefreshRoute, false);
  assert.equal(view.pickup.selected?.label, "BTS ตลาดพลู");
  assert.equal(view.position?.vehicle_id, "SHUTTLE-02");
});
test("near arrival uses a short geometry ending at the selected pickup", () => {
  const view = preview("near");
  assert.deepEqual(view.pickup.estimate, { kind: "estimated", remainingMinutes: 1, distanceMeters: 20 });
  assert.deepEqual(view.pickup.route?.points, [
    [13.714682, 100.477552],
    [PICKUP_STOPS[0].latitude, PICKUP_STOPS[0].longitude],
  ]);
});
test("GPS and error previews show their observable fallback", () => {
  assert.equal(preview("initial").pickup.selected, null);
  assert.equal(preview("no-gps").position, null);
  assert.equal(preview("stale-gps").position?.captured_at, new Date(now - 30000).toISOString());
  assert.equal(preview("provider-unavailable").pickup.routeStatus, "ยังไม่พร้อมแสดงเส้นทางและเวลาถึง");
  assert.equal(preview("offline").connection, "offline");
  assert.equal(preview("denied").pickup.locationMessage, "ยังไม่ได้อนุญาตตำแหน่ง เลือกจุดขึ้นรถเองได้");
  assert.equal(preview("refresh-error").pickup.estimate?.kind, "estimated");
  assert.equal(preview("map-error").mapPreview, "error");
});

test("silent vehicle preview replaces the skeleton with its last position time", () => {
  const { pickup, position } = preview("vehicle-silent");
  assert.equal(pickup.silentSince, new Date(now - 25 * 60_000).toISOString());
  assert.equal(position?.captured_at, pickup.silentSince);
  assert.deepEqual(
    { loading: pickup.routeLoading, button: pickup.canRefreshRoute, eta: pickup.estimate, route: pickup.route },
    { loading: false, button: false, eta: null, route: null },
  );
  assert.equal(preview("stale-gps").pickup.silentSince, null);
});

test("automatic loading keeps the skeleton without a refresh action, while manual refresh spins", () => {
  for (const scenario of ["no-gps", "stale-gps", "inaccurate-gps", "waiting-tab", "loading"] satisfies DemoScenario[]) {
    const { pickup } = preview(scenario);
    assert.deepEqual(
      {
        loading: pickup.routeLoading,
        spinning: pickup.routeRefreshing,
        button: pickup.canRefreshRoute,
        eta: pickup.estimate,
      },
      {
        loading: true,
        spinning: false,
        button: false,
        eta: null,
      },
    );
  }
  const { pickup } = preview("refreshing");
  assert.deepEqual(
    { loading: pickup.routeLoading, spinning: pickup.routeRefreshing, button: pickup.canRefreshRoute },
    {
      loading: true,
      spinning: true,
      button: true,
    },
  );
  const ready = preview("estimated").pickup;
  assert.deepEqual(
    {
      loading: ready.routeLoading,
      spinning: ready.routeRefreshing,
      button: ready.canRefreshRoute,
      eta: ready.estimate,
    },
    {
      loading: false,
      spinning: false,
      button: true,
      eta: { kind: "estimated", remainingMinutes: 8, distanceMeters: 1700 },
    },
  );
  assert.equal(ready.route?.distanceMeters, 1700);
});
