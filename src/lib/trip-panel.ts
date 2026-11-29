import { freshness, type Position, type TripStatus } from "./domain";
import type { PickupStopId } from "./pickups";
import { nextScheduledDeparture } from "./shuttle-schedule";

export type TripPanel =
  | { kind: "approaching"; tripId: string }
  | { kind: "message"; heading: string; detail: string };

function scheduleDetail({ now, departedAt, waiting }: { now: number; departedAt: number; waiting: boolean }) {
  const next = nextScheduledDeparture({ after: Math.max(now, departedAt), inclusive: waiting });
  if (next.kind === "tomorrow") return `ไม่มีรอบถัดไปตามตารางวันนี้ รอบแรกพรุ่งนี้ออกจากคอนโดตามตาราง ${next.label} น.`;
  return `${waiting ? "ออก" : "รอบถัดไปออกจากคอนโด"}ตามตาราง ${next.label} น.`;
}

function eventTimes(status: TripStatus): number[] {
  if (status.kind === "unknown") return [];
  if (status.kind === "at-condo") return [Date.parse(status.arrivedAt)];
  return [status.departedAt, status.btsPassedAt, status.mrtPassedAt].filter(value => value !== null).map(value => Date.parse(value));
}

export function pickupTripPanel({ position, stopId, now, demo }: {
  position: Position | null; stopId: PickupStopId; now: number; demo: boolean;
}): TripPanel {
  if (demo) return { kind: "message", heading: "โหมดตัวอย่างไม่คำนวณเวลาถึงจุดขึ้นรถ", detail: "" };
  if (!position) return { kind: "message", heading: "ยังไม่ได้เชื่อมต่อระบบพิกัด", detail: "" };
  if (freshness(position, now).kind !== "live" || position.accuracy_meters === null || position.accuracy_meters > 50) {
    return { kind: "message", heading: "รอตำแหน่งรถที่ชัดเจนและเป็นปัจจุบัน", detail: "ดูตำแหน่งรถบนแผนที่ประกอบ" };
  }
  const status = position.trip_status ?? { kind: "unknown" };
  if (status.kind === "unknown" || eventTimes(status).some(time => time > Math.min(now, Date.parse(position.captured_at)))) {
    return { kind: "message", heading: "ยังยืนยันไม่ได้ว่ารถผ่านจุดนี้แล้วหรือยัง", detail: "ดูตำแหน่งรถบนแผนที่ประกอบ" };
  }
  if (status.kind === "at-condo") return {
    kind: "message", heading: "รถรอออกรอบที่คอนโด", detail: scheduleDetail({ now, departedAt: now, waiting: true }),
  };
  const passed = status.stage === "after-mrt" || (stopId === "talat-phlu" && status.stage === "after-bts");
  if (passed) return {
    kind: "message", heading: "รถผ่านจุดขึ้นรถนี้แล้ว",
    detail: scheduleDetail({ now, departedAt: Date.parse(status.departedAt), waiting: false }),
  };
  return { kind: "approaching", tripId: status.tripId };
}
