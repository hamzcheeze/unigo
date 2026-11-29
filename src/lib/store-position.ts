import { z } from "zod";
import type { IncomingPosition } from "./domain";

const resultSchema = z.discriminatedUnion("accepted", [
  z.object({ accepted: z.literal(true), revision: z.number().int().positive() }),
  z.object({ accepted: z.literal(false), reason: z.string() }),
]);
export type StoreResult = z.infer<typeof resultSchema>;

export async function storePosition(url: string, key: string, position: IncomingPosition): Promise<StoreResult | null> {
  try {
    const response = await fetch(`${url.replace(/\/$/, "")}/rest/v1/rpc/ingest_position`, {
      method: "POST",
      headers: { apikey: key, Authorization: `Bearer ${key}`, "Content-Type": "application/json" },
      body: JSON.stringify({ p_position: position }),
      cache: "no-store",
      signal: AbortSignal.timeout(5000),
    });
    if (!response.ok) return null;
    const result = resultSchema.safeParse(await response.json());
    return result.success ? result.data : null;
  } catch {
    return null;
  }
}
