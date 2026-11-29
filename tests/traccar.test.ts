import test from "node:test";
import assert from "node:assert/strict";
import { GET, POST } from "../src/app/api/traccar/[token]/route";
import { parseTimestamp, traccarSessionId } from "../src/server/traccar";

const tokens = { "SHUTTLE-01": "a".repeat(43), "SHUTTLE-02": "b".repeat(43), "SHUTTLE-03": "c".repeat(43) };
const context = (token: string) => ({ params: Promise.resolve({ token }) });

function withEnv(t: test.TestContext) {
  const names = ["NEXT_PUBLIC_SUPABASE_URL", "SUPABASE_SERVICE_ROLE_KEY", "DRIVER_TOKENS_JSON"];
  const previous = names.map((name) => ({ name, value: process.env[name] }));
  t.after(() => {
    for (const { name, value } of previous) {
      if (value === undefined) delete process.env[name];
      else process.env[name] = value;
    }
  });
  process.env.NEXT_PUBLIC_SUPABASE_URL = "https://storage.test/";
  process.env.SUPABASE_SERVICE_ROLE_KEY = "test-service-key";
  process.env.DRIVER_TOKENS_JSON = JSON.stringify(tokens);
}
function captureStorage(
  t: test.TestContext,
  reply: () => Response = () => Response.json({ accepted: true, revision: 3 }),
) {
  const bodies: unknown[] = [];
  t.mock.method(globalThis, "fetch", async (_url: unknown, init?: RequestInit) => {
    bodies.push(JSON.parse(String(init?.body)).p_position);
    return reply();
  });
  return bodies;
}

test("timestamps follow the OsmAnd rules for seconds, milliseconds, ISO and plain UTC text", () => {
  assert.equal(parseTimestamp("1767225600"), 1767225600000);
  assert.equal(parseTimestamp("1767225600123"), 1767225600123);
  assert.equal(parseTimestamp("2026-01-01T00:00:00.500Z"), 1767225600500);
  assert.equal(parseTimestamp("2026-01-01T07:00:00+07:00"), 1767225600000);
  assert.equal(parseTimestamp("2026-01-01 00:00:00"), 1767225600000);
  for (const value of [undefined, "", "soon", "-5", null]) assert.equal(parseTimestamp(value), null, String(value));
});

test("session id is a stable UUID per vehicle and Bangkok day", () => {
  const morning = Date.parse("2026-11-28T00:30:00+07:00");
  assert.equal(traccarSessionId("SHUTTLE-01", morning), traccarSessionId("SHUTTLE-01", morning + 10 * 3_600_000));
  assert.notEqual(traccarSessionId("SHUTTLE-01", morning), traccarSessionId("SHUTTLE-01", morning - 3_600_000));
  assert.notEqual(traccarSessionId("SHUTTLE-01", morning), traccarSessionId("SHUTTLE-02", morning));
  assert.match(
    traccarSessionId("SHUTTLE-03", morning),
    /^[0-9a-f]{8}-[0-9a-f]{4}-8[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/,
  );
});

test("OsmAnd query fix is stored for the vehicle that owns the URL token", async (t) => {
  withEnv(t);
  const bodies = captureStorage(t);
  const now = Date.now();
  const query = `id=SHUTTLE-02&lat=13.7146&lon=100.4776&timestamp=${now}&speed=10&bearing=90&accuracy=6&batt=80`;
  const response = await GET(
    new Request(`https://example.test/api/traccar/${tokens["SHUTTLE-02"]}?${query}`),
    context(tokens["SHUTTLE-02"]),
  );
  assert.equal(response.status, 200);
  assert.deepEqual(await response.json(), { accepted: true, revision: 3 });
  assert.deepEqual(bodies, [
    {
      vehicleId: "SHUTTLE-02",
      sessionId: traccarSessionId("SHUTTLE-02", now),
      sequence: now,
      latitude: 13.7146,
      longitude: 100.4776,
      capturedAtMs: now,
      elapsedRealtimeNanos: 0,
      provider: "gps",
      accuracyMeters: 6,
      speedMetersPerSecond: (10 * 1852) / 3600,
      bearingDegrees: 90,
      mock: false,
    },
  ]);
});

test("form and JSON bodies map to the same stored fix", async (t) => {
  withEnv(t);
  const bodies = captureStorage(t);
  const now = Date.now();
  const token = tokens["SHUTTLE-01"];
  const form = new Request(`https://example.test/api/traccar/${token}`, {
    method: "POST",
    headers: { "content-type": "application/x-www-form-urlencoded" },
    body: `id=SHUTTLE-01&location=13.73%2C100.47&timestamp=${new Date(now).toISOString()}&speed=0&heading=-1&accuracy=-1`,
  });
  assert.equal((await POST(form, context(token))).status, 200);
  const json = new Request(`https://example.test/api/traccar/${token}`, {
    method: "POST",
    headers: { "content-type": "application/json; charset=utf-8" },
    body: JSON.stringify({
      device_id: "SHUTTLE-01",
      location: {
        timestamp: new Date(now).toISOString(),
        is_moving: true,
        coords: { latitude: 13.73, longitude: 100.47, speed: 0, heading: -1, accuracy: -1, altitude: 5 },
        battery: { level: 0.8 },
      },
    }),
  });
  assert.equal((await POST(json, context(token))).status, 200);
  const expected = {
    vehicleId: "SHUTTLE-01",
    sessionId: traccarSessionId("SHUTTLE-01", now),
    sequence: now,
    latitude: 13.73,
    longitude: 100.47,
    capturedAtMs: now,
    elapsedRealtimeNanos: 0,
    provider: "gps",
    accuracyMeters: null,
    speedMetersPerSecond: 0,
    bearingDegrees: null,
    mock: false,
  };
  assert.deepEqual(bodies, [expected, expected]);
});

test("bad token, device mismatch and malformed fixes are refused before storage", async (t) => {
  withEnv(t);
  const bodies = captureStorage(t);
  const now = Date.now();
  const token = tokens["SHUTTLE-01"];
  const get = (query: string, used = token) =>
    GET(new Request(`https://example.test/api/traccar/${used}?${query}`), context(used));
  const cases: [Promise<Response>, number, string][] = [
    [get(`id=SHUTTLE-01&lat=13.7&lon=100.4&timestamp=${now}`, "x".repeat(43)), 401, "unauthorized"],
    [get(`id=SHUTTLE-02&lat=13.7&lon=100.4&timestamp=${now}`), 403, "device_mismatch"],
    [get(`id=SHUTTLE-01&lat=13.7&lon=100.4`), 400, "missing_timestamp"],
    [get(`id=SHUTTLE-01&timestamp=${now}`), 400, "missing_coordinates"],
    [get(`id=SHUTTLE-01&lat=91&lon=100.4&timestamp=${now}`), 400, "invalid_position"],
    [get(`id=SHUTTLE-01&lat=13.7&lon=100.4&timestamp=${now}&valid=false`), 400, "invalid_fix"],
  ];
  for (const [pending, status, error] of cases) {
    const response = await pending;
    assert.equal(response.status, status, error);
    assert.deepEqual(await response.json(), { error });
  }
  assert.deepEqual(bodies, []);
});

test("stale, mock and storage-rejected fixes answer 200 so a buffered client queue drains", async (t) => {
  withEnv(t);
  const bodies = captureStorage(t, () => Response.json({ accepted: false, reason: "out_of_order" }));
  const token = tokens["SHUTTLE-03"];
  const get = (query: string) =>
    GET(
      new Request(`https://example.test/api/traccar/${token}?id=SHUTTLE-03&lat=13.7&lon=100.4&${query}`),
      context(token),
    );
  assert.deepEqual(await (await get(`timestamp=${Date.now() - 60_000}`)).json(), {
    accepted: false,
    reason: "stale_position",
  });
  assert.deepEqual(await (await get(`timestamp=${Date.now()}&mock=true`)).json(), {
    accepted: false,
    reason: "mock_position",
  });
  const rejected = await get(`timestamp=${Date.now()}`);
  assert.equal(rejected.status, 200);
  assert.deepEqual(await rejected.json(), { accepted: false, reason: "out_of_order" });
  assert.equal(bodies.length, 1);
});

test("missing configuration and unavailable storage answer 503", async (t) => {
  withEnv(t);
  t.mock.method(globalThis, "fetch", async () => new Response("private detail", { status: 500 }));
  const token = tokens["SHUTTLE-01"];
  const request = () =>
    new Request(`https://example.test/api/traccar/${token}?id=SHUTTLE-01&lat=13.7&lon=100.4&timestamp=${Date.now()}`);
  const unavailable = await GET(request(), context(token));
  assert.equal(unavailable.status, 503);
  assert.deepEqual(await unavailable.json(), { error: "storage_unavailable" });
  delete process.env.DRIVER_TOKENS_JSON;
  assert.equal((await GET(request(), context(token))).status, 503);
});
