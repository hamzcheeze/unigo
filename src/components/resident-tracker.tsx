"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { z } from "zod";
import { createClient } from "@supabase/supabase-js";
import { VEHICLES, vehicleIdSchema, positionSchema, mergePosition, freshness, type Position, type VehicleId } from "@/lib/domain";
import { VehicleMap } from "./vehicle-map";
import { BusIcon } from "./icons";
import { PICKUP_STOPS } from "@/lib/pickups";
import { usePickup } from "./use-pickup";

type Connection = "connecting" | "connected" | "reconnecting" | "offline" | "unconfigured" | "demo" | "usb";
const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL;
const supabaseKey = process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY || process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
const configured = Boolean(supabaseUrl && supabaseKey);

function demoPosition(vehicleId: VehicleId, tick: number): Position | null {
  if (vehicleId === "SHUTTLE-03") return null;
  const offset = vehicleId === "SHUTTLE-01" ? 0 : 1.7;
  const phase = tick / 70 + offset;
  return positionSchema.parse({
    vehicle_id: vehicleId, revision: tick + 1, session_id: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa", sequence: tick + 1,
    latitude: 13.7337 + Math.sin(phase) * .0018,
    longitude: 100.563 + Math.cos(phase) * .0026,
    accuracy_meters: vehicleId === "SHUTTLE-01" ? 8 : 17,
    speed_meters_per_second: 5.2,
    bearing_degrees: (phase * 180 / Math.PI + 90) % 360,
    captured_at: new Date().toISOString(), received_at: new Date().toISOString(),
  });
}

const usbEventSchema = z.object({ position: positionSchema.nullable(), connected: z.boolean(), error: z.string().nullable() });

function usePosition(vehicleId: VehicleId, demo: boolean, usb: boolean, refresh: number) {
  const [positions, setPositions] = useState<Partial<Record<VehicleId, Position>>>({});
  const [connection, setConnection] = useState<Connection>(demo ? "demo" : configured ? "connecting" : "unconfigured");
  const [error, setError] = useState<string | null>(null);
  const [recovery, setRecovery] = useState(0);
  const generation = useRef(0);

  useEffect(() => {
    const currentGeneration = ++generation.current;
    const active = () => generation.current === currentGeneration;
    setPositions({}); setError(null);
    if (demo) {
      setConnection("demo");
      let tick = 1;
      const update = () => {
        const next: Partial<Record<VehicleId, Position>> = {};
        for (const vehicle of VEHICLES) {
          const value = demoPosition(vehicle.id, tick);
          if (value) next[vehicle.id] = value;
        }
        tick++;
        setPositions(next);
      };
      update();
      const timer = window.setInterval(update, 1000);
      return () => { generation.current++; window.clearInterval(timer); };
    }
    if (usb) {
      setConnection("connecting");
      const stream = new EventSource("/api/usb-positions");
      stream.onmessage = (event) => {
        if (!active()) return;
        try {
          const raw: unknown = JSON.parse(event.data);
          const parsed = usbEventSchema.safeParse(raw);
          if (!parsed.success) { setError("รูปแบบข้อมูล USB ไม่ถูกต้อง"); return; }
          const value = parsed.data;
          setConnection(value.connected ? "usb" : "offline");
          setError(value.error);
          if (value.position?.vehicle_id === "SHUTTLE-01") setPositions({ "SHUTTLE-01": value.position });
        } catch { setError("อ่านข้อมูล GPS ผ่าน USB ไม่ได้"); }
      };
      stream.onerror = () => { if (active()) { setConnection("reconnecting"); setError("การเชื่อมต่อ USB ขาดหาย กำลังลองใหม่"); } };
      return () => { generation.current++; stream.close(); };
    }
    if (!supabaseUrl || !supabaseKey) { setConnection("unconfigured"); return; }
    setConnection("connecting");
    const client = createClient(supabaseUrl, supabaseKey, { auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false } });
    const accept = (value: unknown) => {
      const parsed = positionSchema.safeParse(value);
      if (!active()) return;
      if (!parsed.success) { setError("รูปแบบข้อมูลตำแหน่งไม่ถูกต้อง"); return; }
      setPositions(previous => ({ ...previous, [parsed.data.vehicle_id]: mergePosition(previous[parsed.data.vehicle_id] ?? null, parsed.data) }));
      setError(null);
    };
    const fetchSnapshot = async () => {
      const result = await client.from("vehicle_positions").select("*");
      if (!active()) return;
      if (result.error) { setError("โหลดตำแหน่งล่าสุดไม่ได้ กรุณาลองเชื่อมต่อใหม่"); return; }
      for (const value of result.data ?? []) accept(value);
    };
    const channel = client.channel("vehicles")
      .on("postgres_changes", { event: "*", schema: "public", table: "vehicle_positions" }, (payload) => {
        if (!active()) return;
        if (payload.eventType !== "DELETE") { accept(payload.new); return; }
        const id = vehicleIdSchema.safeParse(payload.old.vehicle_id);
        if (id.success) setPositions(previous => {
          const next = { ...previous };
          delete next[id.data];
          return next;
        });
      })
      .subscribe((status) => {
        if (!active()) return;
        if (status === "SUBSCRIBED") { setConnection("connected"); void fetchSnapshot(); }
        else if (status === "CHANNEL_ERROR" || status === "TIMED_OUT") setConnection(navigator.onLine ? "reconnecting" : "offline");
        else if (status === "CLOSED") setConnection("offline");
      });
    const onVisible = () => { if (document.visibilityState === "visible" && active()) setRecovery((value) => value + 1); };
    const onOnline = () => { if (active()) { setConnection("reconnecting"); setRecovery((value) => value + 1); } };
    const onOffline = () => { if (active()) setConnection("offline"); };
    document.addEventListener("visibilitychange", onVisible);
    window.addEventListener("online", onOnline); window.addEventListener("offline", onOffline);
    return () => {
      generation.current++;
      document.removeEventListener("visibilitychange", onVisible);
      window.removeEventListener("online", onOnline); window.removeEventListener("offline", onOffline);
      void client.removeChannel(channel);
    };
  }, [demo, usb, refresh, recovery]);
  return { position: positions[vehicleId] ?? null, connection, error };
}

function ageLabel(seconds: number | null) {
  if (seconds === null) return "ยังไม่มีข้อมูล";
  if (seconds < 1) return "เมื่อสักครู่";
  if (seconds < 60) return Math.floor(seconds) + " วินาทีที่แล้ว";
  if (seconds < 3600) return Math.floor(seconds / 60) + " นาทีที่แล้ว";
  return Math.floor(seconds / 3600) + " ชั่วโมงที่แล้ว";
}
function timeLabel(value: string) {
  return new Date(value).toLocaleTimeString("th-TH", { hour: "2-digit", minute: "2-digit", second: "2-digit", timeZone: "Asia/Bangkok" });
}

export function ResidentTracker({ demo, usb = false }: { demo: boolean; usb?: boolean }) {
  const [selectedId, setSelectedId] = useState<VehicleId>("SHUTTLE-01");
  const [refresh, setRefresh] = useState(0);
  const [now, setNow] = useState(0);
  const vehicle = VEHICLES.find((item) => item.id === selectedId) ?? VEHICLES[0];
  const { position, connection, error } = usePosition(selectedId, demo, usb, refresh);
  useEffect(() => { setNow(Date.now()); const timer = window.setInterval(() => setNow(Date.now()), 1000); return () => window.clearInterval(timer); }, []);
  const quality = freshness(position, now || Date.now());
  const pickup = usePickup({ position, vehicleId: selectedId, now: now || Date.now(), demo: demo || usb });
  const poorGps = position !== null && (position.accuracy_meters === null || position.accuracy_meters > 30);
  const isLive = quality.kind === "live";
  const status = !position ? "ยังไม่มีตำแหน่ง" : !isLive ? "อัพเดตล่าสุดเมื่อ" : poorGps ? "สัญญาณ GPS ไม่เสถียร" : "อัพเดตตำแหน่งปัจจุบัน";
  const number = selectedId.slice(-1);
  const reconnect = useCallback(() => setRefresh((value) => value + 1), []);

  return <main className={"site" + (pickup.reloading ? " site-reloading" : "")}>
    <header className="header">
      <h1 className="header-title"><span className="header-name">UNiO Charan 3</span>{" "}<span className="header-descriptor">รถชมพู</span></h1>
    </header>

    {usb && <div className="demo-banner"><span><strong>ทดสอบผ่าน USB</strong> เชื่อมต่อเฉพาะรถคันที่ 1</span><a href="/">ดูระบบจริง</a></div>}
    {demo && <div className="demo-banner"><span><strong>ข้อมูลจำลอง</strong> ตำแหน่งและการเคลื่อนที่ใช้สำหรับสาธิต</span><a href="/">ดูรถจริง</a></div>}

    <nav className="vehicle-tabs" aria-label="เลือกรถรับส่ง">
      {VEHICLES.map((item) => <button key={item.id} className={"vehicle-tab " + (selectedId === item.id ? "selected" : "")} disabled={item.id !== "SHUTTLE-01"} aria-pressed={selectedId === item.id} onClick={() => setSelectedId(item.id)}>
        <BusIcon size={20}/><span>{item.label}</span>
      </button>)}
    </nav>

    <section className={"pickup-panel" + (pickup.selected ? " pickup-panel-selected" : "")} aria-labelledby="pickup-heading">
      <div className="pickup-heading"><div className="pickup-intro"><h2 id="pickup-heading">ขึ้นรถกลับคอนโด</h2>{!pickup.selected && <p>เลือกจุดขึ้นรถเพื่อดูเวลาถึงโดยประมาณ</p>}</div><button className="locate-pickup" onClick={pickup.locate}>จุดขึ้นรถใกล้ฉัน</button></div>
      {pickup.selected ? <div className="pickup-eta" aria-busy={pickup.routeLoading}>
        <div className="eta-heading">
          <div className="eta-value" role="status">
            {pickup.arrived ? <span className="eta-number eta-arrived">รถมาถึงแล้ว</span> : pickup.routeLoading ? <span className="eta-skeleton eta-skeleton-number" aria-label="กำลังอัพเดตเวลาถึง" /> :
              pickup.estimate?.kind === "estimated" ? <span className="eta-number">{pickup.estimate.remainingMinutes <= 2 ? pickup.arrivalPending ? "ยังยืนยันการมาถึงฝั่งขากลับไม่ได้" : "รถใกล้จะถึงแล้ว" : `ประมาณ ${pickup.estimate.remainingMinutes} นาที`}</span> :
              <span>{!position ? "ยังไม่ได้เชื่อมต่อระบบพิกัด" : pickup.arrivalNotice ?? (pickup.routeStatus || "ยังไม่มีเวลาถึงโดยประมาณ")}</span>}
          </div>
          {pickup.canRefreshRoute && <button className="refresh-route" aria-label="อัพเดตเส้นทาง" title="อัพเดตเส้นทาง" disabled={pickup.routeLoading} onClick={pickup.refreshRoute}>
            <svg width="16" height="16" viewBox="0 0 32 32" fill="currentColor" aria-hidden="true"><path d="M9 5.6A12 12 0 0 1 28 16h4l-7 12-7-12h6A8 8 0 0 0 11.3 9.1Z" /><path d="M9 5.6A12 12 0 0 1 28 16h4l-7 12-7-12h6A8 8 0 0 0 11.3 9.1Z" transform="rotate(180 16 16)" /></svg>
          </button>}
        </div>
        {pickup.arrived ? <span className="arrival-placeholder" aria-hidden="true">ห่างออกไป 0.0 กม. จากจุดที่คุณเลือก</span> : pickup.routeLoading ? <span className="eta-skeleton eta-skeleton-distance" aria-hidden="true" /> :
          !pickup.arrived && pickup.estimate?.kind === "estimated" && <span>{pickup.estimate.distanceMeters === null ? "กดรีเฟรชเพื่อประเมินระยะทางใหม่" : <>ห่างออกไป {(pickup.estimate.distanceMeters / 1000).toFixed(1)} กม. จากจุดที่คุณเลือก</>}</span>}
        {pickup.arrived ? <small className="arrival-placeholder" aria-hidden="true">ระยะทางจาก GPS บนเส้นทางที่บันทึกไว้ เวลานับถอยหลังจากการอัพเดตล่าสุด</small> : pickup.routeLoading ? <span className="eta-skeleton eta-skeleton-description" aria-hidden="true" /> :
          pickup.estimate?.kind === "estimated" && <small>{pickup.arrivalNotice ?? "ระยะทางจาก GPS บนเส้นทางที่บันทึกไว้ เวลานับถอยหลังจากการอัพเดตล่าสุด"}</small>}
        {!pickup.arrived && pickup.arrivalNotice && pickup.estimate?.kind !== "estimated" && <small role="status">{pickup.arrivalNotice}</small>}
        {!pickup.arrived && !pickup.routeLoading && pickup.estimate?.kind === "estimated" && pickup.routeNotice && <small role="status">{pickup.routeNotice}</small>}
      </div> : null}
      {pickup.locationMessage && <p role="status">{pickup.locationMessage}</p>}
      <div className="pickup-options">{PICKUP_STOPS.map(stop => <button key={stop.id} aria-pressed={pickup.selected?.id === stop.id} onClick={() => pickup.select(stop.id)}>{stop.label}</button>)}</div>
    </section>

    <section className="tracker-layout" aria-label="ตำแหน่งรถที่เลือก">
      <VehicleMap key={selectedId} position={position} color={vehicle.color} number={number} stale={!isLive} selection={position ? pickup.selection : null} route={pickup.route}/>
      <div className="vehicle-panel">
        <div className="status-strip">
          <div className="vehicle-status"><h2>{vehicle.label}</h2><div className={"gps-status " + (!position ? "waiting" : isLive && !poorGps ? "fresh" : "stale")} role="status"><span className="small-dot"/><strong>{status}</strong><span>{position && quality.ageSeconds === null ? "ตรวจสอบเวลาในอุปกรณ์" : ageLabel(quality.ageSeconds)}</span></div></div>
          {position && <dl className="metrics"><div><dt>ความเร็วรถ</dt><dd>{position.speed_meters_per_second === null ? "ไม่ทราบ" : Math.round(position.speed_meters_per_second * 3.6)}{position.speed_meters_per_second !== null && <small> กม./ชม.</small>}</dd></div><div><dt>ความคลาดเคลื่อน</dt><dd>{position.accuracy_meters === null ? "ไม่ทราบ" : Math.round(position.accuracy_meters)}{position.accuracy_meters !== null && <small> เมตร</small>}</dd></div></dl>}
        </div>

        {connection === "unconfigured" ? <div className="setup-note"><p>ยังไม่ได้เชื่อมต่อระบบพิกัด</p><a className="demo-link" href="/?demo=1">ดูตัวอย่าง</a></div> :
          !position ? <p className="waiting-note">{usb && selectedId !== "SHUTTLE-01" ? "โหมด USB เชื่อมเฉพาะรถคันที่ 1" : demo && selectedId === "SHUTTLE-03" ? "ตัวอย่างรถที่ยังไม่ได้ส่งพิกัด" : "ยังไม่ได้เชื่อมต่อระบบพิกัด"}</p> :
          <>
            {!isLive && <p className="warning-copy">ยังไม่ได้รับพิกัดใหม่ ตำแหน่งรถอาจเปลี่ยนแล้ว</p>}
            <div className="position-summary"><p></p><details className="position-disclosure"><summary>รายละเอียดพิกัด</summary><dl className="position-details"><div><dt>GPS บันทึกเมื่อ</dt><dd>{timeLabel(position.captured_at)} น.</dd></div><div><dt>ระบบรับข้อมูลเมื่อ</dt><dd>{timeLabel(position.received_at)} น.</dd></div><div><dt>ละติจูด / ลองจิจูด</dt><dd className="coordinates">{position.latitude.toFixed(6)}, {position.longitude.toFixed(6)}</dd></div></dl></details></div>
          </>}
        {error && <p className="error-copy" role="alert">{error}</p>}
        {(connection === "offline" || connection === "reconnecting" || error) && <button className="reconnect-button" onClick={reconnect}>เชื่อมต่อใหม่</button>}
      </div>
    </section>
  </main>;
}
