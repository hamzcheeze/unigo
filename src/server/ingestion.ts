import { createHash, timingSafeEqual } from "node:crypto";
import { z } from "zod";
import type { IncomingPosition, VehicleId } from "../lib/domain";

const tokenSchema = z
  .string()
  .min(32)
  .max(256)
  .regex(/^[A-Za-z0-9_-]+$/);
const driverTokensSchema = z
  .object({
    "SHUTTLE-01": tokenSchema,
    "SHUTTLE-02": tokenSchema,
    "SHUTTLE-03": tokenSchema,
  })
  .refine((value) => new Set(Object.values(value)).size === 3, "Vehicle tokens must differ");
export type DriverTokens = z.infer<typeof driverTokensSchema>;

export function parseDriverTokens(raw: string | undefined): DriverTokens | null {
  if (!raw) return null;
  try {
    return driverTokensSchema.parse(JSON.parse(raw));
  } catch {
    return null;
  }
}

function sameSecret(actual: string, expected: string): boolean {
  const digest = (value: string) => createHash("sha256").update(value).digest();
  return timingSafeEqual(digest(actual), digest(expected));
}

export function authorizeDriver(header: string | null, vehicleId: VehicleId, tokens: DriverTokens): boolean {
  if (!header || !header.startsWith("Bearer ") || header.length > 300) return false;
  return sameSecret(header.slice(7), tokens[vehicleId]);
}

export function vehicleForToken(token: string, tokens: DriverTokens): VehicleId | null {
  let match: VehicleId | null = null;
  for (const [vehicleId, expected] of Object.entries(tokens) as [VehicleId, string][]) {
    if (sameSecret(token, expected)) match = vehicleId;
  }
  return match;
}

const MAX_CAPTURE_AGE_MS = 15_000;
const MAX_CLOCK_SKEW_MS = 5_000;

export function captureRejection(position: IncomingPosition, nowMs = Date.now()): string | null {
  if (position.mock) return "mock_position";
  if (nowMs - position.capturedAtMs > MAX_CAPTURE_AGE_MS) return "stale_position";
  if (position.capturedAtMs - nowMs > MAX_CLOCK_SKEW_MS) return "future_position";
  return null;
}
