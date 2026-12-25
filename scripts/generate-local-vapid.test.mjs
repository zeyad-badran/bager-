/**
 * Tests for the local VAPID generator: key shape, contact address, hosted-target refusal and env-file merging.
 *
 * Module:   tooling (repo root)
 * Serves:   FR-12 · slice 06a item 5 · CLAUDE.md hard rule 2 (never a hosted target)
 */
import assert from "node:assert/strict";
import { createECDH } from "node:crypto";
import { readFileSync } from "node:fs";
import { describe, it } from "vitest";
import { LOCAL_SUBJECT, generateVapidKeys, hostedTargets, looksHosted, parseEnv, upsertEnv } from "./generate-local-vapid.mjs";

describe("slice 06a item 5 generate-local-vapid", () => {
  it("makes a valid P-256 pair in the base64url shapes the Push API and the server expect", () => {
    const { publicKey, privateKey } = generateVapidKeys();
    assert.match(publicKey, /^B[A-Za-z0-9_-]{86}$/);
    assert.match(privateKey, /^[A-Za-z0-9_-]{43}$/);
    const ecdh = createECDH("prime256v1");
    ecdh.setPrivateKey(Buffer.from(privateKey, "base64url"));
    assert.equal(ecdh.getPublicKey().toString("base64url"), publicKey); // the two halves belong together
  });

  it("FR-12 uses the contact address Apple accepted; Apple answered 403 to an .invalid one (real iPhone, 2026-12)", () => {
    assert.equal(LOCAL_SUBJECT, "mailto:web-push-spike@example.com");
    const example = readFileSync(new URL("../supabase/functions/.env.example", import.meta.url), "utf8");
    assert.doesNotMatch(example, /\.invalid\b/); // the template must not suggest one either
  });

  it("treats only loopback and local Docker hosts as local; anything else (or garbage) as hosted", () => {
    for (const url of ["http://127.0.0.1:54321", "http://localhost:55321", "http://[::1]:54321", "http://kong:8000", "", undefined]) {
      assert.equal(looksHosted(url), false, String(url));
    }
    for (const url of ["https://abcdefgh.supabase.co", "https://db.example.com", "not a url"]) {
      assert.equal(looksHosted(url), true, url);
    }
  });

  it("names (never prints) the hosted URL it refuses", () => {
    const found = hostedTargets([
      { label: "apps/web/.env.local", values: parseEnv("NEXT_PUBLIC_SUPABASE_URL=https://x.supabase.co\nSUPABASE_URL=http://127.0.0.1:54321") },
    ]);
    assert.deepEqual(found, ["NEXT_PUBLIC_SUPABASE_URL in apps/web/.env.local"]);
  });

  it("updates or adds only the given keys and keeps every other line", () => {
    const before = "# comment\nCLAIM_SERVER_KEY=keep\nVAPID_PUBLIC_KEY=old\n";
    assert.equal(upsertEnv(before, { VAPID_PUBLIC_KEY: "new", VAPID_SUBJECT: "mailto:a@b.invalid" }),
      "# comment\nCLAIM_SERVER_KEY=keep\nVAPID_PUBLIC_KEY=new\nVAPID_SUBJECT=mailto:a@b.invalid\n");
    assert.equal(upsertEnv("", { A: "1" }), "A=1\n");
  });
});
