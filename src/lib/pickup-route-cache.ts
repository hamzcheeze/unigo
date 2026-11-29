import type { VehicleId } from "./domain";
import type { PickupStopId, RoadRoute } from "./pickups";

export type RoutePair = { vehicleId: VehicleId; stopId: PickupStopId; tripId?: string };
export type RouteSnapshot = { route: RoadRoute; receivedAt: number };
export type PickupRouteEntry =
  | { kind: "loading" | "refresh-required"; previousSnapshot: RouteSnapshot | null }
  | { kind: "ready"; snapshot: RouteSnapshot }
  | { kind: "error"; previousSnapshot: RouteSnapshot | null; message: string };

export class RouteUnavailableError extends Error {
  constructor() { super("ยังไม่พร้อมแสดงเส้นทางและเวลาถึง"); }
}

function waitForRetry(signal: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    const cancel = () => { clearTimeout(timer); reject(new Error("หยุดการอัพเดตเส้นทางแล้ว")); };
    const timer = setTimeout(() => { signal.removeEventListener("abort", cancel); resolve(); }, 30000);
    if (signal.aborted) cancel();
    else signal.addEventListener("abort", cancel, { once: true });
  });
}

export class PickupRouteCache {
  private readonly entries = new Map<string, PickupRouteEntry>();
  private readonly pending = new Map<string, Promise<void>>();
  private readonly controllers = new Map<string, AbortController>();
  private readonly requestPairs = new Map<string, RoutePair>();
  private readonly latestRequests = new Map<string, string>();
  private readonly geometry = new Map<string, RouteSnapshot>();
  private readonly seenPairs = new Set<string>();

  constructor(
    private readonly loader: (pair: RoutePair, signal: AbortSignal) => Promise<RoadRoute>,
    private readonly waitToRetry: (signal: AbortSignal) => Promise<void> = waitForRetry,
    private readonly clock: () => number = Date.now,
  ) {}

  cancelRetries() {
    for (const controller of this.controllers.values()) controller.abort();
  }

  cancelExcept({ vehicleId, tripId, stopIds }: { vehicleId: VehicleId; tripId: string | null; stopIds: PickupStopId[] }) {
    for (const pair of this.requestPairs.values()) {
      if (pair.vehicleId === vehicleId && (pair.tripId !== tripId || !stopIds.includes(pair.stopId))) this.cancel(pair);
    }
  }

  cancel(pair: RoutePair) {
    const key = this.key(pair);
    const controller = this.controllers.get(key);
    if (!controller) return;
    controller.abort();
    const entry = this.entries.get(key);
    this.entries.set(key, { kind: "refresh-required", previousSnapshot: entry?.kind === "ready" ? entry.snapshot : entry?.previousSnapshot ?? null });
    this.controllers.delete(key);
    this.pending.delete(key);
    this.requestPairs.delete(key);
  }

  private pairKey(pair: RoutePair) {
    return pair.vehicleId + ":" + pair.stopId;
  }

  private key(pair: RoutePair) {
    return this.pairKey(pair) + ":" + (pair.tripId ?? "");
  }

  getGeometry(pair: RoutePair): RoadRoute | null {
    return this.geometry.get(this.pairKey(pair))?.route ?? null;
  }

  get(pair: RoutePair): PickupRouteEntry | undefined {
    const entry = this.entries.get(this.key(pair));
    if (entry) return entry;
    if (this.seenPairs.has(this.pairKey(pair))) return { kind: "refresh-required", previousSnapshot: null };
    return undefined;
  }

  load(pair: RoutePair): Promise<void> {
    const existing = this.pending.get(this.key(pair));
    if (existing) return existing;
    if (this.get(pair)) return Promise.resolve();
    return this.request(pair, null);
  }

  private request(pair: RoutePair, previousSnapshot: RouteSnapshot | null): Promise<void> {
    const key = this.key(pair);
    this.seenPairs.add(this.pairKey(pair));
    this.entries.set(key, { kind: "loading", previousSnapshot });
    const controller = new AbortController();
    this.controllers.set(key, controller);
    this.requestPairs.set(key, pair);
    this.latestRequests.set(this.pairKey(pair), key);
    const load = async () => {
      let retries = 0;
      while (true) {
        if (controller.signal.aborted) throw new Error("หยุดการอัพเดตเส้นทางแล้ว");
        try { return await this.loader(pair, controller.signal); }
        catch (error) {
          if (!(error instanceof RouteUnavailableError) || retries >= 3) throw error;
          retries++;
          await this.waitToRetry(controller.signal);
        }
      }
    };
    const request = Promise.resolve().then(load).then((route) => {
      if (controller.signal.aborted) return;
      if (route.vehicleId !== pair.vehicleId || route.stopId !== pair.stopId) {
        throw new Error("ข้อมูลเส้นทางไม่ตรงกับรถหรือจุดขึ้นรถที่เลือก");
      }
      const snapshot = { route, receivedAt: this.clock() };
      this.entries.set(key, { kind: "ready", snapshot });
      if (this.latestRequests.get(this.pairKey(pair)) === key) this.geometry.set(this.pairKey(pair), snapshot);
    }).catch((error: unknown) => {
      if (this.controllers.get(key) !== controller) return;
      this.entries.set(key, { kind: "error", previousSnapshot, message: error instanceof Error ? error.message : "โหลดเส้นทางไม่ได้ กรุณาลองใหม่" });
    }).finally(() => {
      if (this.pending.get(key) === request) this.pending.delete(key);
      if (this.controllers.get(key) === controller) {
        this.controllers.delete(key);
        this.requestPairs.delete(key);
      }
    });
    this.pending.set(key, request);
    return request;
  }

  retry(pair: RoutePair): Promise<void> {
    const existing = this.pending.get(this.key(pair));
    if (existing) return existing;
    const previous = this.get(pair);
    const previousSnapshot = previous?.kind === "ready" ? previous.snapshot : previous?.previousSnapshot ?? null;
    return this.request(pair, previousSnapshot);
  }
}
