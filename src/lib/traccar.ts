import { createHash, timingSafeEqual } from "node:crypto";
import type { IncomingPosition, VehicleId } from "./domain";
import type { DriverTokens } from "./ingestion";

const KNOTS_TO_MPS = 1852 / 3600;
const BANGKOK_OFFSET_MS = 7 * 3_600_000;

type TraccarFields = {
  deviceId: string | null;
  latitude: number | null;
  longitude: number | null;
  timestamp: unknown;
  speedMetersPerSecond: number | null;
  bearingDegrees: number | null;
  accuracyMeters: number | null;
  valid: boolean;
  mock: boolean;
};

export function vehicleForToken(token: string, tokens: DriverTokens): VehicleId | null {
  const actual = createHash("sha256").update(token).digest();
  let match: VehicleId | null = null;
  for (const [vehicleId, expected] of Object.entries(tokens) as [VehicleId, string][]) {
    if (timingSafeEqual(actual, createHash("sha256").update(expected).digest())) match = vehicleId;
  }
  return match;
}

function number(value: unknown): number | null {
  if (typeof value === "number") return Number.isFinite(value) ? value : null;
  if (typeof value !== "string" || value.trim() === "") return null;
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : null;
}
function flag(value: unknown): boolean {
  return value === true || value === "true" || value === "1";
}
function record(value: unknown): Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value) ? (value as Record<string, unknown>) : {};
}

export function fieldsFromParams(params: URLSearchParams): TraccarFields {
  const [locationLatitude, locationLongitude] = (params.get("location") ?? "").split(",");
  const knots = number(params.get("speed"));
  const valid = params.get("valid");
  return {
    deviceId: params.get("id") ?? params.get("deviceid"),
    latitude: number(params.get("lat") ?? locationLatitude),
    longitude: number(params.get("lon") ?? locationLongitude),
    timestamp: params.get("timestamp"),
    speedMetersPerSecond: knots === null ? null : knots * KNOTS_TO_MPS,
    bearingDegrees: number(params.get("bearing") ?? params.get("heading")),
    accuracyMeters: number(params.get("accuracy")),
    valid: valid === null || flag(valid),
    mock: flag(params.get("mock")),
  };
}

export function fieldsFromJson(body: unknown): TraccarFields {
  const root = record(body);
  const location = record(root.location);
  const coords = record(location.coords);
  return {
    deviceId: typeof root.device_id === "string" ? root.device_id : null,
    latitude: number(coords.latitude),
    longitude: number(coords.longitude),
    timestamp: location.timestamp,
    speedMetersPerSecond: number(coords.speed),
    bearingDegrees: number(coords.heading),
    accuracyMeters: number(coords.accuracy),
    valid: true,
    mock: flag(location.mock),
  };
}

export function parseTimestamp(value: unknown): number | null {
  if (typeof value === "number")
    return Number.isFinite(value) && value > 0 ? Math.round(value < 2 ** 31 ? value * 1000 : value) : null;
  if (typeof value !== "string" || value.trim() === "") return null;
  const text = value.trim();
  if (/^\d+(\.\d+)?$/.test(text)) return parseTimestamp(Number(text));
  if (!/^\d{4}-\d{2}-\d{2}[T ]\d{2}:\d{2}/.test(text)) return null;
  const iso = text.includes("T") ? text : text.replace(" ", "T");
  const zoned = /(Z|[+-]\d{2}:?\d{2})$/i.test(iso) ? iso : `${iso}Z`;
  const parsed = Date.parse(zoned);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : null;
}

export function traccarSessionId(vehicleId: VehicleId, capturedAtMs: number): string {
  const day = new Date(capturedAtMs + BANGKOK_OFFSET_MS).toISOString().slice(0, 10);
  const hex = createHash("sha256").update(`traccar:${vehicleId}:${day}`).digest("hex");
  const variant = (8 | (parseInt(hex[16], 16) & 3)).toString(16);
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-8${hex.slice(13, 16)}-${variant}${hex.slice(17, 20)}-${hex.slice(20, 32)}`;
}

export function toIncomingPosition(
  fields: TraccarFields,
  vehicleId: VehicleId,
): { position: IncomingPosition } | { error: string } {
  if (fields.deviceId?.trim() !== vehicleId) return { error: "device_mismatch" };
  if (!fields.valid) return { error: "invalid_fix" };
  const capturedAtMs = parseTimestamp(fields.timestamp);
  if (capturedAtMs === null) return { error: "missing_timestamp" };
  if (fields.latitude === null || fields.longitude === null) return { error: "missing_coordinates" };
  const speed = fields.speedMetersPerSecond;
  const bearing = fields.bearingDegrees;
  const accuracy = fields.accuracyMeters;
  return {
    position: {
      vehicleId,
      sessionId: traccarSessionId(vehicleId, capturedAtMs),
      sequence: capturedAtMs,
      latitude: fields.latitude,
      longitude: fields.longitude,
      capturedAtMs,
      elapsedRealtimeNanos: 0,
      provider: "gps",
      accuracyMeters: accuracy !== null && accuracy >= 0 ? accuracy : null,
      speedMetersPerSecond: speed !== null && speed >= 0 && speed <= 200 ? speed : null,
      bearingDegrees: bearing !== null && bearing >= 0 ? bearing % 360 : null,
      mock: fields.mock,
    },
  };
}
