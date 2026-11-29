"use client";

import { useEffect, useRef, useState } from "react";
import {
  PICKUP_STOPS,
  nearestPickup,
  routeResponseSchema,
  type PickupSelection,
  type PickupStopId,
} from "@/lib/pickups";
import { freshness, usableRoutePosition, type Position, type VehicleId } from "@/lib/domain";
import {
  advanceRouteSignal,
  routeSignalGap,
  vehicleSilentSince,
  nextSilentLatch,
  type RouteSignal,
  type SilentLatch,
} from "@/lib/route-signal";
import { PickupRouteCache, RouteUnavailableError } from "@/lib/pickup-route-cache";
import { estimateRemainingRoute } from "@/lib/route-estimate";
import { usePickupArrival } from "./use-pickup-arrival";
import { requestResidentLocation, type ResidentLocation } from "@/lib/resident-location";

type LocationState = { kind: "idle" | "searching" | "denied" | "unavailable" } | ResidentLocation;

export function usePickup({
  position,
  vehicleId,
  now,
  demo,
  reloadPosition,
}: {
  position: Position | null;
  vehicleId: VehicleId;
  now: number;
  demo: boolean;
  reloadPosition?: () => Promise<void>;
}) {
  const [visible, setVisible] = useState(true);
  const [visibleSince, setVisibleSince] = useState(() => Date.now());
  const [silentLatch, setSilentLatch] = useState<SilentLatch>(null);
  const [checkingSignal, setCheckingSignal] = useState(false);
  const [location, setLocation] = useState<LocationState>({ kind: "idle" });
  const [selection, setSelection] = useState<PickupSelection | null>(null);
  const lookup = useRef<AbortController | null>(null);
  const [signal, setSignal] = useState<RouteSignal>({ vehicleId, kind: "waiting" });
  const [routeCache] = useState(
    () =>
      new PickupRouteCache(async ({ vehicleId, stopId }, signal) => {
        const response = await fetch("/api/route", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ vehicleId, stopId }),
          signal: AbortSignal.any([signal, AbortSignal.timeout(15000)]),
        }).catch(() => {
          throw new Error("โหลดเส้นทางไม่ได้ กรุณากดอัพเดตเส้นทางเพื่อลองใหม่");
        });
        if (response.status === 503) throw new RouteUnavailableError();
        if (!response.ok) throw new Error("โหลดเส้นทางไม่ได้ กรุณากดอัพเดตเส้นทางเพื่อลองใหม่");
        const parsed = routeResponseSchema.safeParse(await response.json());
        if (!parsed.success) throw new Error("ข้อมูลเส้นทางไม่ถูกต้อง กรุณากดอัพเดตเส้นทางเพื่อลองใหม่");
        return parsed.data;
      }),
  );
  const [, renderRoutes] = useState(0);
  const cacheMounts = useRef(0);
  useEffect(() => {
    const mounts = cacheMounts;
    const mount = ++mounts.current;
    return () => {
      queueMicrotask(() => {
        if (mounts.current === mount) routeCache.cancelRetries();
      });
    };
  }, [routeCache]);
  useEffect(() => () => lookup.current?.abort(), []);
  useEffect(() => {
    const change = () => {
      const shown = document.visibilityState === "visible";
      setVisible(shown);
      if (shown) setVisibleSince(Date.now());
    };
    change();
    document.addEventListener("visibilitychange", change);
    return () => document.removeEventListener("visibilitychange", change);
  }, []);
  const selected = PICKUP_STOPS.find((stop) => stop.id === selection?.stopId) ?? null;
  const stopId = selected?.id ?? null;
  const live = usableRoutePosition(position, vehicleId, now);
  const gap = routeSignalGap(signal, position, vehicleId);
  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- the GPS stability machine advances once per fix or clock tick
    if (!demo) setSignal((previous) => advanceRouteSignal(previous, position, vehicleId, now));
  }, [position, vehicleId, now, demo]);
  useEffect(() => {
    if ((!live || gap) && !demo) routeCache.invalidateVehicle(vehicleId);
  }, [live, gap, demo, vehicleId, routeCache]);
  const stable = live && !gap && signal.vehicleId === vehicleId && signal.kind === "ready";
  const entry = stopId ? routeCache.get({ vehicleId, stopId }) : undefined;
  const snapshot = stable ? (entry?.kind === "ready" ? entry.snapshot : (entry?.previousSnapshot ?? null)) : null;
  const route = snapshot?.route ?? null;
  const estimate = snapshot ? estimateRemainingRoute({ snapshot, position, now }) : null;
  const arrival = usePickupArrival({ vehicleId, selection, position, route, now, demo });
  useEffect(() => {
    if (!stopId || demo || !stable || !visible || arrival.arrived) return;
    let active = true;
    const request = routeCache.load({ vehicleId, stopId });
    // eslint-disable-next-line react-hooks/set-state-in-effect -- re-render to show the external route cache entry this effect just started
    renderRoutes((value) => value + 1);
    void request.then(() => {
      if (active) renderRoutes((value) => value + 1);
    });
    return () => {
      active = false;
    };
  }, [vehicleId, stopId, stable, visible, demo, routeCache, arrival.arrived]);
  useEffect(() => {
    if (arrival.arrived) routeCache.cancelRetries();
  }, [arrival.arrived, routeCache]);
  let routeStatus = "เลือกจุดขึ้นรถเพื่อดูเส้นทาง";
  if (stopId) {
    if (demo) routeStatus = "โหมดตัวอย่างไม่คำนวณเวลาถึงจุดขึ้นรถ";
    else if (!live) routeStatus = "รอตำแหน่งรถที่ชัดเจนและเป็นปัจจุบัน";
    else if (!stable) routeStatus = "กำลังอัพเดตสัญญาณ GPS ของรถใหม่...";
    else if (entry?.kind === "loading") routeStatus = route ? "กำลังอัพเดตเส้นทาง..." : "กำลังหาเส้นทาง...";
    else if (entry?.kind === "error") routeStatus = entry.message;
    else if (estimate?.kind === "unavailable") {
      routeStatus = "รอตำแหน่งรถที่ชัดเจนและเป็นปัจจุบัน";
    } else if (estimate?.kind === "estimated") routeStatus = "";
    else routeStatus = visible ? "กำลังหาเส้นทาง..." : "รอกลับมาเปิดหน้าเว็บเพื่อหาเส้นทาง";
  }
  const refreshRoute = () => {
    if (!stopId || !stable || demo || arrival.arrived) return;
    const request = routeCache.retry({ vehicleId, stopId });
    renderRoutes((value) => value + 1);
    void request.then(() => renderRoutes((value) => value + 1));
  };
  const select = (stopId: PickupStopId) => {
    lookup.current?.abort();
    lookup.current = null;
    setLocation({ kind: "idle" });
    setSelection((previous) => ({ stopId, source: "manual", revision: (previous?.revision ?? 0) + 1 }));
  };
  const locate = () => {
    if (location.kind === "searching") return;
    if (!navigator.geolocation) {
      setLocation({ kind: "unavailable" });
      return;
    }
    const controller = new AbortController();
    lookup.current = controller;
    setLocation({ kind: "searching" });
    void requestResidentLocation({ geolocation: navigator.geolocation, signal: controller.signal }).then((result) => {
      if (controller.signal.aborted || result.kind === "cancelled") return;
      lookup.current = null;
      if (result.kind !== "located") {
        setLocation({ kind: result.kind });
        return;
      }
      setLocation(result);
      const stop = nearestPickup(result);
      setSelection((previous) => ({ stopId: stop.id, source: "nearest", revision: (previous?.revision ?? 0) + 1 }));
    });
  };
  let locationMessage: string | null = null;
  if (location.kind === "denied") locationMessage = "ยังไม่ได้อนุญาตตำแหน่ง เลือกจุดขึ้นรถเองได้";
  else if (location.kind === "unavailable") locationMessage = "หาตำแหน่งไม่ได้ ลองใหม่หรือเลือกจุดขึ้นรถเอง";
  const silentNow = demo ? null : vehicleSilentSince(position, vehicleId, now, visibleSince);
  const fresh = Boolean(position && position.vehicle_id === vehicleId && freshness(position, now).kind === "live");
  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- persist the no-GPS latch so it survives tab returns and reconnects
    setSilentLatch((previous) => nextSilentLatch(previous, vehicleId, silentNow, fresh));
  }, [vehicleId, silentNow, fresh]);
  const latched = nextSilentLatch(silentLatch, vehicleId, silentNow, fresh)?.lastSeenAt ?? null;
  const silentSince = stopId && !demo && !arrival.arrived ? latched : null;
  const refreshSignal = () => {
    if (checkingSignal || !reloadPosition) return;
    setCheckingSignal(true);
    const started = Date.now();
    void reloadPosition()
      .catch(() => undefined)
      .finally(() => {
        window.setTimeout(() => setCheckingSignal(false), Math.max(0, 900 - (Date.now() - started)));
      });
  };
  const routeLoading = Boolean(
    stopId && !demo && !arrival.arrived && !silentSince && (!stable || !entry || entry.kind === "loading"),
  );
  const routeRefreshing = routeLoading && stable && entry?.kind === "loading" && entry.trigger === "manual";
  return {
    ...arrival,
    silentSince,
    refreshSignal,
    checkingSignal,
    selected,
    selection,
    select,
    locate,
    locating: location.kind === "searching",
    locationMessage,
    route,
    estimate,
    routeStatus,
    refreshRoute,
    routeNotice: route && entry?.kind === "error" ? entry.message : null,
    routeLoading,
    routeRefreshing,
    canRefreshRoute: stable && !demo && !arrival.arrived && (!routeLoading || routeRefreshing),
  };
}
