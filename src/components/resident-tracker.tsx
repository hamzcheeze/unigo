"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { VEHICLES, freshness, type VehicleId } from "@/lib/domain";
import { VehicleMap } from "./vehicle-map";
import { BusIcon } from "./icons";
import { PICKUP_STOPS } from "@/lib/pickups";
import { usePickup } from "./use-pickup";
import { useVehiclePositions } from "./use-vehicle-positions";
import { DEMO_SCENARIOS, demoScenarioSchema, demoState, type DemoScenario } from "./demo-scenarios";
import type { PickupSelection, PickupStopId } from "@/lib/pickups";

const ETA_DESCRIPTION = "ประเมินจากสภาพการจราจรล่าสุด เวลาจริงอาจคลาดเคลื่อนได้";
const REFRESH_ICON = (
  <svg width="16" height="16" viewBox="0 0 32 32" fill="currentColor" aria-hidden="true">
    <path d="M9 5.6A12 12 0 0 1 28 16h4l-7 12-7-12h6A8 8 0 0 0 11.3 9.1Z" />
    <path d="M9 5.6A12 12 0 0 1 28 16h4l-7 12-7-12h6A8 8 0 0 0 11.3 9.1Z" transform="rotate(180 16 16)" />
  </svg>
);
const BANGKOK_DAY = new Intl.DateTimeFormat("th-TH", { timeZone: "Asia/Bangkok", day: "numeric", month: "short" });
const BANGKOK_TIME = new Intl.DateTimeFormat("th-TH", { timeZone: "Asia/Bangkok", hour: "2-digit", minute: "2-digit" });
function lastSeen(iso: string, now: number) {
  const at = new Date(iso);
  const time = `${BANGKOK_TIME.format(at)} น.`;
  return BANGKOK_DAY.format(at) === BANGKOK_DAY.format(new Date(now)) ? time : `${BANGKOK_DAY.format(at)} ${time}`;
}

export function ResidentTracker({
  demo,
  usb = false,
  initialDemoScenario = "initial",
}: {
  demo: boolean;
  usb?: boolean;
  initialDemoScenario?: DemoScenario;
}) {
  const [scenario, setScenario] = useState(initialDemoScenario);
  const [demoStopId, setDemoStopId] = useState<PickupStopId>("talat-phlu");
  const [demoRevision, setDemoRevision] = useState(1);
  const [selectedId, setSelectedId] = useState<VehicleId>("SHUTTLE-01");
  const [refresh, setRefresh] = useState(0);
  const [now, setNow] = useState(() => Date.now());
  const vehicle = VEHICLES.find((item) => item.id === selectedId) ?? VEHICLES[0];
  const livePosition = useVehiclePositions(selectedId, demo, usb, refresh);
  useEffect(() => {
    const timer = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(timer);
  }, []);
  const livePickup = usePickup({
    position: livePosition.position,
    vehicleId: selectedId,
    now: now,
    demo: demo || usb,
    reloadPosition: livePosition.reload,
  });
  const demoSelection = useMemo<PickupSelection | null>(
    () => (scenario === "initial" ? null : { stopId: demoStopId, source: "manual", revision: demoRevision }),
    [scenario, demoStopId, demoRevision],
  );
  const preview = demo
    ? demoState({
        scenario,
        vehicleId: selectedId,
        stopId: demoStopId,
        selection: demoSelection,
        now: now,
        select: (id) => {
          setDemoStopId(id);
          setDemoRevision((value) => value + 1);
          setScenario("estimated");
        },
        locate: () => {
          setDemoStopId("tha-phra");
          setDemoRevision((value) => value + 1);
          setScenario("estimated");
        },
        refreshRoute: () => setScenario("estimated"),
      })
    : null;
  const { position, connection, error } = preview ?? livePosition;
  const pickup = preview?.pickup ?? livePickup;
  const quality = freshness(position, now);
  const isLive = quality.kind === "live";
  const number = selectedId.slice(-1);
  const reconnect = useCallback(() => {
    if (demo) setScenario("estimated");
    else setRefresh((value) => value + 1);
  }, [demo]);

  return (
    <main className={"site" + (pickup.reloading ? " site-reloading" : "")}>
      {pickup.locationMessage && (
        <div className="location-notice" role="status">
          {pickup.locationMessage}
        </div>
      )}
      <header className="header">
        <h1 className="header-title">
          <span className="header-name">รถชมพู</span> <span className="header-descriptor">ยูนิโอ จรัญฯ 3</span>
        </h1>
      </header>

      {usb && (
        <div className="demo-banner">
          <span>
            <strong>ทดสอบผ่าน USB</strong> เชื่อมต่อเฉพาะรถคันที่ 1
          </span>
          <a href="/">ดูระบบจริง</a>
        </div>
      )}
      {demo && (
        <div className="demo-banner demo-controls">
          <label htmlFor="demo-scenario">
            <strong>ข้อมูลจำลอง</strong>
            <select
              id="demo-scenario"
              value={scenario}
              onChange={(event) => {
                setScenario(demoScenarioSchema.parse(event.target.value));
                setDemoRevision((value) => value + 1);
              }}
            >
              {demoScenarioSchema.options.map((id) => (
                <option key={id} value={id}>
                  {DEMO_SCENARIOS[id]}
                </option>
              ))}
            </select>
          </label>
          <a href="/">ดูรถจริง</a>
          <span>ข้อความและพิกัดจำลอง รถมาถึงจะค้างไว้ให้ดู</span>
        </div>
      )}

      <nav className="vehicle-tabs" aria-label="เลือกรถรับส่ง">
        {VEHICLES.map((item) => (
          <button
            key={item.id}
            className={"vehicle-tab " + (selectedId === item.id ? "selected" : "")}
            disabled={!demo && item.id !== "SHUTTLE-01"}
            aria-pressed={selectedId === item.id}
            onClick={() => setSelectedId(item.id)}
          >
            <BusIcon size={20} />
            <span>{item.label}</span>
          </button>
        ))}
      </nav>

      <section
        className={
          "pickup-panel" +
          (pickup.selected ? " pickup-panel-selected" : "") +
          (pickup.arrived ? " pickup-panel-arrived" : "")
        }
        aria-labelledby="pickup-heading"
      >
        <div className="pickup-heading">
          <div className="pickup-intro">
            <h2 id="pickup-heading">ขึ้นรถกลับคอนโด</h2>
            {!pickup.selected && <p>เลือกจุดขึ้นรถเพื่อดูเวลาถึงโดยประมาณ</p>}
          </div>
          <button
            className="locate-pickup"
            disabled={pickup.locating}
            aria-busy={pickup.locating}
            onClick={pickup.locate}
          >
            จุดขึ้นรถใกล้ฉัน
          </button>
        </div>
        {pickup.selected && pickup.silentSince ? (
          <div className="pickup-eta pickup-eta-silent">
            <div className="eta-heading">
              <div className="eta-value" role="status">
                <span className="eta-number">ไม่มีสัญญาณ GPS</span>
              </div>
              <button
                className="refresh-route"
                aria-label="ลองโหลดตำแหน่งรถอีกครั้ง"
                title="ลองโหลดตำแหน่งรถอีกครั้ง"
                aria-busy={pickup.checkingSignal}
                disabled={pickup.checkingSignal}
                onClick={pickup.refreshSignal}
              >
                {REFRESH_ICON}
              </button>
            </div>
            <span>รถอาจหยุดให้บริการ หรือสัญญาณขาดหาย</span>
            <small>ตำแหน่งล่าสุดเมื่อ {lastSeen(pickup.silentSince, now)}</small>
          </div>
        ) : pickup.selected ? (
          <div className="pickup-eta" aria-busy={pickup.routeLoading}>
            <div className="eta-heading">
              <div className="eta-value" role="status">
                {pickup.arrived ? (
                  <span className="eta-number eta-arrived">รถมาถึงแล้ว</span>
                ) : pickup.routeLoading ? (
                  <span className="eta-skeleton eta-skeleton-number" aria-label="กำลังอัพเดตเวลาถึง" />
                ) : pickup.estimate?.kind === "estimated" ? (
                  <span className="eta-number">
                    {pickup.estimate.remainingMinutes <= 2
                      ? "รถใกล้จะมาถึงแล้ว"
                      : `ประมาณ ${pickup.estimate.remainingMinutes} นาที`}
                  </span>
                ) : (
                  <span>{pickup.routeStatus || "ยังไม่มีเวลาถึงโดยประมาณ"}</span>
                )}
              </div>
              {pickup.canRefreshRoute && (
                <button
                  className="refresh-route"
                  aria-label="อัพเดตเส้นทาง"
                  title="อัพเดตเส้นทาง"
                  aria-busy={pickup.routeRefreshing}
                  disabled={pickup.routeLoading}
                  onClick={pickup.refreshRoute}
                >
                  {REFRESH_ICON}
                </button>
              )}
            </div>
            {pickup.arrived ? null : pickup.routeLoading ? (
              <span className="eta-skeleton eta-skeleton-distance" aria-hidden="true" />
            ) : (
              !pickup.arrived &&
              pickup.estimate?.kind === "estimated" && (
                <span>
                  {pickup.estimate.distanceMeters === null ? (
                    "กดรีเฟรชเพื่อประเมินระยะทางใหม่"
                  ) : (
                    <>ห่างออกไป {(pickup.estimate.distanceMeters / 1000).toFixed(1)} กม.</>
                  )}
                </span>
              )
            )}
            {pickup.arrived ? (
              <small className="arrival-next">ขอบคุณที่ใช้บริการ</small>
            ) : pickup.routeLoading ? (
              <small className="eta-skeleton eta-skeleton-description" aria-hidden="true">
                <span>{ETA_DESCRIPTION}</span>
              </small>
            ) : (
              pickup.estimate?.kind === "estimated" && <small>{ETA_DESCRIPTION}</small>
            )}
            {!pickup.arrived && !pickup.routeLoading && pickup.estimate?.kind === "estimated" && pickup.routeNotice && (
              <small role="status">{pickup.routeNotice}</small>
            )}
          </div>
        ) : null}
        <div className="pickup-options">
          {PICKUP_STOPS.map((stop) => (
            <button key={stop.id} aria-pressed={pickup.selected?.id === stop.id} onClick={() => pickup.select(stop.id)}>
              {stop.label}
            </button>
          ))}
        </div>
      </section>

      <section className="tracker-layout" aria-label="ตำแหน่งรถที่เลือก">
        <VehicleMap
          key={selectedId}
          position={position}
          color={vehicle.color}
          number={number}
          stale={!isLive}
          selection={position ? pickup.selection : null}
          route={pickup.arrived ? null : pickup.route}
          arrived={pickup.arrived}
          preview={preview?.mapPreview ?? "normal"}
        />
        {(connection === "unconfigured" || connection === "offline" || connection === "reconnecting" || error) && (
          <div className="connection-notice" role={error ? "alert" : "status"}>
            <span>
              {error ||
                (connection === "unconfigured"
                  ? "ยังไม่ได้เชื่อมต่อระบบพิกัด"
                  : connection === "offline"
                    ? "การเชื่อมต่อขาดหาย"
                    : "กำลังเชื่อมต่อใหม่")}
            </span>
            {connection === "unconfigured" ? (
              process.env.NODE_ENV === "development" && <a href="/?demo=1">ดูตัวอย่าง</a>
            ) : (
              <button onClick={reconnect}>เชื่อมต่อใหม่</button>
            )}
          </div>
        )}
      </section>
    </main>
  );
}
