import { test } from "node:test";
import assert from "node:assert/strict";
import { contentSecurityPolicy } from "../src/server/content-security-policy";

const directives = (policy: string) => Object.fromEntries(policy.split("; ").map((part) => [part.split(" ")[0], part]));

test("production policy allows only the nonce scripts, Supabase realtime and OSM tiles", () => {
  const policy = directives(
    contentSecurityPolicy({ nonce: "abc", supabaseUrl: "https://project.supabase.co", development: false }),
  );
  assert.equal(policy["script-src"], "script-src 'self' 'nonce-abc' 'strict-dynamic'");
  assert.equal(policy["connect-src"], "connect-src 'self' https://project.supabase.co wss://project.supabase.co");
  assert.equal(policy["img-src"], "img-src 'self' data: blob: https://*.tile.openstreetmap.org");
  assert.equal(policy["frame-ancestors"], "frame-ancestors 'none'");
  assert.equal(policy["upgrade-insecure-requests"], "upgrade-insecure-requests");
});

test("development adds eval for React debugging and works without Supabase", () => {
  const policy = directives(contentSecurityPolicy({ nonce: "n", supabaseUrl: null, development: true }));
  assert.equal(policy["script-src"], "script-src 'self' 'nonce-n' 'strict-dynamic' 'unsafe-eval'");
  assert.equal(policy["connect-src"], "connect-src 'self'");
  assert.equal(policy["upgrade-insecure-requests"], undefined);
});
