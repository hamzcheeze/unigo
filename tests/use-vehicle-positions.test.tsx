import "global-jsdom/register";
import { afterEach, test } from "node:test";
import assert from "node:assert/strict";
import { act, cleanup, renderHook } from "@testing-library/react";
import { useVehiclePositions } from "../src/components/use-vehicle-positions";
import type { Position } from "../src/lib/domain";

afterEach(() => cleanup());

class FakeEventSource {
  static instances: FakeEventSource[] = [];
  onmessage: ((event: MessageEvent) => void) | null = null;
  onerror: (() => void) | null = null;
  closed = false;
  constructor(readonly url: string) {
    FakeEventSource.instances.push(this);
  }
  close() {
    this.closed = true;
  }
  send(data: unknown) {
    act(() => this.onmessage?.({ data: JSON.stringify(data) } as MessageEvent));
  }
}
Object.assign(globalThis, { EventSource: FakeEventSource });

const at = new Date().toISOString();
const fix: Position = {
  vehicle_id: "SHUTTLE-01",
  revision: 4,
  session_id: "a0000000-0000-4000-8000-000000000001",
  sequence: 4,
  latitude: 13.72,
  longitude: 100.47,
  accuracy_meters: 6,
  speed_meters_per_second: null,
  bearing_degrees: null,
  captured_at: at,
  received_at: at,
};

test("the USB stream feeds positions and reports a dropped connection", () => {
  FakeEventSource.instances = [];
  const { result } = renderHook(() => useVehiclePositions("SHUTTLE-01", false, true, 0));
  const stream = FakeEventSource.instances.at(-1)!;
  assert.equal(stream.url, "/api/usb-positions");
  assert.equal(result.current.connection, "connecting");
  stream.send({ position: fix, connected: true, error: null });
  assert.deepEqual(result.current.position, fix);
  assert.equal(result.current.connection, "usb");
  act(() => stream.onerror?.());
  assert.equal(result.current.connection, "reconnecting");
  assert.equal(result.current.error, "การเชื่อมต่อ USB ขาดหาย กำลังลองใหม่");
  assert.deepEqual(result.current.position, fix, "the last fix stays until a new session");
});

test("malformed stream data shows an error without dropping the last fix", () => {
  FakeEventSource.instances = [];
  const { result } = renderHook(() => useVehiclePositions("SHUTTLE-01", false, true, 0));
  const stream = FakeEventSource.instances.at(-1)!;
  stream.send({ position: fix, connected: true, error: null });
  stream.send({ position: { ...fix, latitude: 200 }, connected: true, error: null });
  assert.equal(result.current.error, "รูปแบบข้อมูล USB ไม่ถูกต้อง");
  assert.deepEqual(result.current.position, fix);
});

test("a reconnect starts an empty session, closes the old stream and ignores its late messages", () => {
  FakeEventSource.instances = [];
  const { result, rerender } = renderHook(({ refresh }) => useVehiclePositions("SHUTTLE-01", false, true, refresh), {
    initialProps: { refresh: 0 },
  });
  const position = () => result.current.position;
  const first = FakeEventSource.instances.at(-1)!;
  first.send({ position: fix, connected: true, error: null });
  rerender({ refresh: 1 });
  assert.equal(first.closed, true);
  assert.equal(position(), null);
  assert.equal(result.current.connection, "connecting");
  first.send({ position: { ...fix, revision: 9 }, connected: true, error: null });
  assert.equal(position(), null);
  const second = FakeEventSource.instances.at(-1)!;
  second.send({ position: { ...fix, revision: 5 }, connected: true, error: null });
  first.send({ position: { ...fix, revision: 10 }, connected: true, error: "old stream" });
  assert.equal(position()?.revision, 5);
  assert.equal(result.current.error, null);
});

test("without Supabase settings the live page reports an unconfigured connection", () => {
  const { result } = renderHook(() => useVehiclePositions("SHUTTLE-01", false, false, 0));
  assert.equal(result.current.connection, "unconfigured");
  assert.equal(result.current.reload, undefined);
});
