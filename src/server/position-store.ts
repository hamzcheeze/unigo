import { z } from "zod";
import { positionSchema, type IncomingPosition, type Position, type VehicleId } from "../lib/domain";
import type { StorageAccess } from "./config";
import { readBoundedText } from "./http";

const storeResultSchema = z.discriminatedUnion("accepted", [
  z.object({ accepted: z.literal(true), revision: z.number().int().positive() }),
  z.object({ accepted: z.literal(false), reason: z.string() }),
]);
export type StoreResult = z.infer<typeof storeResultSchema>;

function headers({ key }: StorageAccess): HeadersInit {
  return { apikey: key, Authorization: `Bearer ${key}` };
}

export async function storePosition(storage: StorageAccess, position: IncomingPosition): Promise<StoreResult | null> {
  try {
    const response = await fetch(`${storage.url}/rest/v1/rpc/ingest_position`, {
      method: "POST",
      headers: { ...headers(storage), "Content-Type": "application/json" },
      body: JSON.stringify({ p_position: position }),
      cache: "no-store",
      signal: AbortSignal.timeout(5000),
    });
    if (!response.ok) return null;
    const result = storeResultSchema.safeParse(await response.json());
    return result.success ? result.data : null;
  } catch {
    return null;
  }
}

const SNAPSHOT_LIMIT_BYTES = 2_000_000;

export async function readVehiclePosition(
  storage: StorageAccess,
  vehicleId: VehicleId,
): Promise<{ kind: "found"; position: Position | null } | { kind: "unavailable" }> {
  try {
    const response = await fetch(
      `${storage.url}/rest/v1/vehicle_positions?vehicle_id=eq.${vehicleId}&select=*&limit=1`,
      { headers: headers(storage), cache: "no-store", signal: AbortSignal.timeout(5000) },
    );
    if (!response.ok) return { kind: "unavailable" };
    const rows = z
      .array(positionSchema)
      .max(1)
      .safeParse(JSON.parse(await readBoundedText(response.body, SNAPSHOT_LIMIT_BYTES)));
    return rows.success ? { kind: "found", position: rows.data[0] ?? null } : { kind: "unavailable" };
  } catch {
    return { kind: "unavailable" };
  }
}
