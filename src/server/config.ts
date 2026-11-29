import { parseDriverTokens, type DriverTokens } from "./ingestion";

export type StorageAccess = { url: string; key: string };

function storageUrl(): string | null {
  return process.env.NEXT_PUBLIC_SUPABASE_URL?.replace(/\/$/, "") || null;
}

export function ingestionConfig(): { tokens: DriverTokens; storage: StorageAccess } | null {
  const tokens = parseDriverTokens(process.env.DRIVER_TOKENS_JSON);
  const url = storageUrl();
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
  return tokens && url && key ? { tokens, storage: { url, key } } : null;
}

export function routingConfig():
  | { kind: "ready"; tomtomKey: string; storage: StorageAccess }
  | { kind: "missing"; error: "routing_not_configured" | "storage_unavailable" } {
  const tomtomKey = process.env.TOMTOM_API_KEY;
  const url = storageUrl();
  const key = process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY || process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
  if (!tomtomKey) return { kind: "missing", error: "routing_not_configured" };
  if (!url || !key) return { kind: "missing", error: "storage_unavailable" };
  return { kind: "ready", tomtomKey, storage: { url, key } };
}

export function usbPreviewEnabled(): boolean {
  return process.env.NODE_ENV === "development" && process.env.GOGO_USB_PREVIEW === "1";
}
