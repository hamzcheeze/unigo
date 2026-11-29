import { test } from "node:test";
import assert from "node:assert/strict";
import { positionSchema, type Position, type TripStatus } from "../src/lib/domain";
import { pickupTripPanel } from "../src/lib/trip-panel";

const now = Date.parse("2026-11-07T10:05:00+07:00");
const base = {
  vehicle_id: "SHUTTLE-01", revision: 1, sequence: 1,
  session_id: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
  latitude: 13.72, longitude: 100.47, accuracy_meters: 5,
  speed_meters_per_second: 0, bearing_degrees: 90,
  captured_at: new Date(now).toISOString(), received_at: new Date(now).toISOString(),
};
const departedAt = "2026-11-07T10:00:00+07:00";
const btsPassedAt = "2026-11-07T10:03:00+07:00";
const mrtPassedAt = "2026-11-07T10:04:00+07:00";
const before: TripStatus = { kind: "running", tripId: "round-1", departedAt, stage: "before-bts", btsPassedAt: null, mrtPassedAt: null };
const afterBts: TripStatus = { ...before, stage: "after-bts", btsPassedAt };
const afterMrt: TripStatus = { ...afterBts, stage: "after-mrt", mrtPassedAt };
const unknown = { kind: "message", heading: "ยังยืนยันไม่ได้ว่ารถผ่านจุดนี้แล้วหรือยัง", detail: "ดูตำแหน่งรถบนแผนที่ประกอบ" };
function panel(status: unknown, stopId: "talat-phlu" | "tha-phra" = "talat-phlu", time = now) {
  return pickupTripPanel({ position: positionSchema.parse({ ...base, captured_at: new Date(time).toISOString(), received_at: new Date(time).toISOString(), trip_status: status }), stopId, now: time, demo: false });
}

test("both stops approach before BTS and MRT outbound cannot mark the return pickup passed", () => {
  for (const stopId of ["talat-phlu", "tha-phra"] satisfies ("talat-phlu" | "tha-phra")[]) {
    assert.deepEqual(panel(before, stopId), { kind: "approaching", tripId: "round-1" });
  }
});

test("a late joiner sees BTS passed while MRT still approaches, then both passed after MRT", () => {
  const passed = { kind: "message", heading: "รถผ่านจุดขึ้นรถนี้แล้ว", detail: "รอบถัดไปออกจากคอนโดตามตาราง 11:00 น." };
  assert.deepEqual(panel(afterBts), passed);
  assert.deepEqual(panel(afterBts, "tha-phra"), { kind: "approaching", tripId: "round-1" });
  assert.deepEqual(panel(afterMrt), passed);
  assert.deepEqual(panel(afterMrt, "tha-phra"), passed);
});

test("waiting shows the scheduled departure and exact departure time is inclusive", () => {
  const status = { kind: "at-condo", arrivedAt: "2026-11-07T09:55:00+07:00", tripId: null };
  assert.deepEqual(panel(status), { kind: "message", heading: "รถรอออกรอบที่คอนโด", detail: "ออกตามตาราง 11:00 น." });
  assert.deepEqual(panel(status, "talat-phlu", Date.parse(departedAt)), { kind: "message", heading: "รถรอออกรอบที่คอนโด", detail: "ออกตามตาราง 10:00 น." });
});

test("passed status excludes the departed round at an exact timetable boundary", () => {
  const time = Date.parse("2026-11-07T10:00:00+07:00");
  const status = { ...afterMrt, departedAt: "2026-11-07T09:30:00+07:00", btsPassedAt: "2026-11-07T09:45:00+07:00", mrtPassedAt: "2026-11-07T09:55:00+07:00" };
  assert.deepEqual(panel(status, "talat-phlu", time), { kind: "message", heading: "รถผ่านจุดขึ้นรถนี้แล้ว", detail: "รอบถัดไปออกจากคอนโดตามตาราง 11:00 น." });
});

test("final trip can still approach after the last departure, while passed/waiting name tomorrow", () => {
  const time = Date.parse("2026-11-07T19:40:00+07:00");
  const departed = { ...before, departedAt: "2026-11-07T19:30:00+07:00" };
  assert.deepEqual(panel(departed, "tha-phra", time), { kind: "approaching", tripId: "round-1" });
  const passed = { ...departed, stage: "after-bts", btsPassedAt: "2026-11-07T19:35:00+07:00" };
  assert.deepEqual(panel(passed, "talat-phlu", time), {
    kind: "message", heading: "รถผ่านจุดขึ้นรถนี้แล้ว", detail: "ไม่มีรอบถัดไปตามตารางวันนี้ รอบแรกพรุ่งนี้ออกจากคอนโดตามตาราง 06:00 น.",
  });
  assert.deepEqual(panel({ kind: "at-condo", arrivedAt: "2026-11-07T19:39:00+07:00", tripId: "round-1" }, "tha-phra", time), {
    kind: "message", heading: "รถรอออกรอบที่คอนโด", detail: "ไม่มีรอบถัดไปตามตารางวันนี้ รอบแรกพรุ่งนี้ออกจากคอนโดตามตาราง 06:00 น.",
  });
});

test("missing, null and malformed summaries preserve valid GPS but display unknown", () => {
  for (const status of [undefined, null, {}, [], "running", { kind: "unknown" }, { kind: "at-condo" }, { ...before, tripId: "" }, { ...before, departedAt: "not-a-date" }, { ...afterMrt, mrtPassedAt: null }, { ...before, btsPassedAt }, { ...afterBts, btsPassedAt: "2026-11-07T09:00:00+07:00" }, { ...afterMrt, mrtPassedAt: "2026-11-07T10:02:00+07:00" }]) {
    const position = positionSchema.parse({ ...base, trip_status: status });
    assert.equal(position.latitude, 13.72);
    assert.deepEqual(pickupTripPanel({ position, stopId: "talat-phlu", now, demo: false }), unknown);
  }
});

test("future departure, arrival and passage events cannot support a trip status", () => {
  const future = new Date(now + 1).toISOString();
  for (const status of [{ ...before, departedAt: future }, { ...afterBts, btsPassedAt: future }, { ...afterMrt, mrtPassedAt: future }, { kind: "at-condo", arrivedAt: future, tripId: null }]) assert.deepEqual(panel(status), unknown);
  const position = positionSchema.parse({ ...base, captured_at: new Date(now - 1000).toISOString(), trip_status: { ...afterMrt, mrtPassedAt: new Date(now - 500).toISOString() } });
  assert.deepEqual(pickupTripPanel({ position, stopId: "talat-phlu", now, demo: false }), unknown);
});

test("GPS freshness and accuracy take precedence over every known trip phase", () => {
  for (const trip_status of [before, afterBts, afterMrt, { kind: "at-condo", arrivedAt: departedAt, tripId: null }]) {
    for (const patch of [{ captured_at: new Date(now - 10001).toISOString() }, { received_at: new Date(now - 10001).toISOString() }, { captured_at: new Date(now + 5001).toISOString() }, { accuracy_meters: null }, { accuracy_meters: 50.001 }]) {
      const position = positionSchema.parse({ ...base, trip_status, ...patch });
      assert.deepEqual(pickupTripPanel({ position, stopId: "talat-phlu", now, demo: false }), { kind: "message", heading: "รอตำแหน่งรถที่ชัดเจนและเป็นปัจจุบัน", detail: "ดูตำแหน่งรถบนแผนที่ประกอบ" });
    }
  }
  const position = positionSchema.parse({ ...base, accuracy_meters: 50, trip_status: before });
  assert.deepEqual(pickupTripPanel({ position, stopId: "talat-phlu", now, demo: false }), { kind: "approaching", tripId: "round-1" });
});

test("missing GPS and demo mode cannot produce a trip claim", () => {
  assert.deepEqual(pickupTripPanel({ position: null, stopId: "talat-phlu", now, demo: false }), { kind: "message", heading: "ยังไม่ได้เชื่อมต่อระบบพิกัด", detail: "" });
  const position: Position = positionSchema.parse({ ...base, trip_status: afterMrt });
  assert.deepEqual(pickupTripPanel({ position, stopId: "talat-phlu", now, demo: true }), { kind: "message", heading: "โหมดตัวอย่างไม่คำนวณเวลาถึงจุดขึ้นรถ", detail: "" });
});
