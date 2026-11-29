export function contentSecurityPolicy({
  nonce,
  supabaseUrl,
  development,
}: {
  nonce: string;
  supabaseUrl: string | null;
  development: boolean;
}): string {
  const supabase = supabaseUrl ? new URL(supabaseUrl) : null;
  const realtime = supabase ? `wss://${supabase.host}` : "";
  return [
    "default-src 'self'",
    `script-src 'self' 'nonce-${nonce}' 'strict-dynamic'${development ? " 'unsafe-eval'" : ""}`,
    "style-src 'self' 'unsafe-inline'",
    "img-src 'self' data: blob: https://*.tile.openstreetmap.org",
    "font-src 'self'",
    `connect-src 'self' ${supabase?.origin ?? ""} ${realtime}`.trim(),
    "object-src 'none'",
    "base-uri 'self'",
    "form-action 'self'",
    "frame-ancestors 'none'",
    ...(development ? [] : ["upgrade-insecure-requests"]),
  ].join("; ");
}
