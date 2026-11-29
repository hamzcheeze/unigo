"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { z } from "zod";
import { createClient } from "@supabase/supabase-js";
import { mergePosition, positionSchema, vehicleIdSchema, type Position, type VehicleId } from "@/lib/domain";
import { SUPABASE_PUBLIC_CONFIG } from "@/lib/public-config";

export type Connection = "connecting" | "connected" | "reconnecting" | "offline" | "unconfigured" | "demo" | "usb";
type Feed = {
  session: string;
  positions: Partial<Record<VehicleId, Position>>;
  connection: Connection;
  error: string | null;
};

const usbEventSchema = z.object({
  position: positionSchema.nullable(),
  connected: z.boolean(),
  error: z.string().nullable(),
});

function emptyFeed(session: string): Feed {
  return { session, positions: {}, connection: "connecting", error: null };
}

export function useVehiclePositions(vehicleId: VehicleId, demo: boolean, usb: boolean, refresh: number) {
  const [recovery, setRecovery] = useState(0);
  const source = demo ? "demo" : usb ? "usb" : SUPABASE_PUBLIC_CONFIG ? "supabase" : "unconfigured";
  const session = `${source}:${refresh}:${recovery}`;
  const [feed, setFeed] = useState<Feed>(() => emptyFeed(session));
  const snapshot = useRef<((signal: AbortSignal) => Promise<void>) | null>(null);
  const reload = useCallback(async () => {
    if (snapshot.current) await snapshot.current(AbortSignal.timeout(3000));
    else setRecovery((value) => value + 1);
  }, []);

  useEffect(() => {
    let active = true;
    const update = (change: (current: Feed) => Partial<Feed>) => {
      if (!active) return;
      setFeed((previous) => {
        const current = previous.session === session ? previous : emptyFeed(session);
        return { ...current, ...change(current) };
      });
    };
    if (source === "usb") {
      const stream = new EventSource("/api/usb-positions");
      stream.onmessage = (event) => {
        try {
          const parsed = usbEventSchema.safeParse(JSON.parse(event.data));
          if (!parsed.success) {
            update(() => ({ error: "รูปแบบข้อมูล USB ไม่ถูกต้อง" }));
            return;
          }
          const value = parsed.data;
          update(() => ({
            connection: value.connected ? "usb" : "offline",
            error: value.error,
            ...(value.position?.vehicle_id === "SHUTTLE-01" ? { positions: { "SHUTTLE-01": value.position } } : {}),
          }));
        } catch {
          update(() => ({ error: "อ่านข้อมูล GPS ผ่าน USB ไม่ได้" }));
        }
      };
      stream.onerror = () => update(() => ({ connection: "reconnecting", error: "การเชื่อมต่อ USB ขาดหาย กำลังลองใหม่" }));
      return () => {
        active = false;
        stream.close();
      };
    }
    if (source !== "supabase" || !SUPABASE_PUBLIC_CONFIG) return;
    const client = createClient(SUPABASE_PUBLIC_CONFIG.url, SUPABASE_PUBLIC_CONFIG.key, {
      auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
    });
    const accept = (value: unknown) => {
      const parsed = positionSchema.safeParse(value);
      if (!parsed.success) {
        update(() => ({ error: "รูปแบบข้อมูลตำแหน่งไม่ถูกต้อง" }));
        return;
      }
      const incoming = parsed.data;
      update(({ positions }) => ({
        positions: {
          ...positions,
          [incoming.vehicle_id]: mergePosition(positions[incoming.vehicle_id] ?? null, incoming),
        },
        error: null,
      }));
    };
    const fetchSnapshot = async (signal?: AbortSignal) => {
      const query = client.from("vehicle_positions").select("*");
      const result = await (signal ? query.abortSignal(signal) : query);
      if (!active) return;
      if (result.error) {
        update(() => ({ error: "โหลดตำแหน่งล่าสุดไม่ได้ กรุณาลองเชื่อมต่อใหม่" }));
        return;
      }
      for (const value of result.data ?? []) accept(value);
    };
    snapshot.current = fetchSnapshot;
    const channel = client
      .channel("vehicles")
      .on("postgres_changes", { event: "*", schema: "public", table: "vehicle_positions" }, (payload) => {
        if (payload.eventType !== "DELETE") {
          accept(payload.new);
          return;
        }
        const id = vehicleIdSchema.safeParse(payload.old.vehicle_id);
        if (!id.success) return;
        update(({ positions }) => {
          const next = { ...positions };
          delete next[id.data];
          return { positions: next };
        });
      })
      .subscribe((status) => {
        if (!active) return;
        if (status === "SUBSCRIBED") {
          update(() => ({ connection: "connected" }));
          void fetchSnapshot();
        } else if (status === "CHANNEL_ERROR" || status === "TIMED_OUT")
          update(() => ({ connection: navigator.onLine ? "reconnecting" : "offline" }));
        else if (status === "CLOSED") update(() => ({ connection: "offline" }));
      });
    const onVisible = () => {
      if (document.visibilityState !== "visible" || !active) return;
      if (channel.state === "closed" || channel.state === "errored") setRecovery((value) => value + 1);
      else void fetchSnapshot();
    };
    const onOnline = () => {
      if (!active) return;
      update(() => ({ connection: "reconnecting" }));
      setRecovery((value) => value + 1);
    };
    const onOffline = () => update(() => ({ connection: "offline" }));
    document.addEventListener("visibilitychange", onVisible);
    window.addEventListener("online", onOnline);
    window.addEventListener("offline", onOffline);
    return () => {
      active = false;
      snapshot.current = null;
      document.removeEventListener("visibilitychange", onVisible);
      window.removeEventListener("online", onOnline);
      window.removeEventListener("offline", onOffline);
      void client.removeChannel(channel);
    };
  }, [source, session]);

  const current = feed.session === session ? feed : emptyFeed(session);
  const connection: Connection =
    source === "demo" ? "demo" : source === "unconfigured" ? "unconfigured" : current.connection;
  return {
    position: current.positions[vehicleId] ?? null,
    connection,
    error: current.error,
    reload: source === "supabase" ? reload : undefined,
  };
}
