/**
 * Tests for session tokens, the server key and the HMAC hasher.
 *
 * Module:   claims
 * Serves:   FR-08, FR-09, AT-03 · ADR-0006 ("signed, revocable session token", hashes only) · slice 03 item 2
 *
 * Keys here are random per test run; no key value is written in any file.
 */
import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { describe, it } from "vitest";
import {
  ClaimServerKeyError,
  MIN_SERVER_KEY_BYTES,
  createClaimHasher,
  createRandomToken,
  isWellFormedToken,
  readClaimServerKey,
  safeEqual,
} from "./tokens";

const randomKeyText = () => randomBytes(MIN_SERVER_KEY_BYTES).toString("base64url");
const keyBuffer = () => readClaimServerKey({ CLAIM_SERVER_KEY: randomKeyText() });

describe("FR-08 session tokens", () => {
  it("are 256-bit and URL-safe (43 base64url characters)", () => {
    const token = createRandomToken();
    assert.match(token, /^[A-Za-z0-9_-]{43}$/);
    assert.equal(Buffer.from(token, "base64url").length, 32);
  });

  it("do not repeat in 10,000", () => {
    const tokens = new Set(Array.from({ length: 10_000 }, createRandomToken));
    assert.equal(tokens.size, 10_000);
  });

  it("isWellFormedToken accepts only the exact token shape", () => {
    assert.ok(isWellFormedToken(createRandomToken()));
    for (const bad of [undefined, null, 42, "", "short", "a".repeat(44), `${"a".repeat(42)}=`, `${"a".repeat(42)}/`]) {
      assert.equal(isWellFormedToken(bad), false, String(bad));
    }
  });
});

describe("FR-08 server key CLAIM_SERVER_KEY (fails closed)", () => {
  it("throws when the key is missing", () => {
    assert.throws(() => readClaimServerKey({}), ClaimServerKeyError);
  });

  it("throws when the key is shorter than 32 bytes", () => {
    assert.throws(() => readClaimServerKey({ CLAIM_SERVER_KEY: "x".repeat(MIN_SERVER_KEY_BYTES - 1) }), ClaimServerKeyError);
  });

  it("the error message never contains the key value", () => {
    const short = "k".repeat(10);
    assert.throws(() => readClaimServerKey({ CLAIM_SERVER_KEY: short }), (error: Error) => !error.message.includes(short));
  });

  it("accepts a key of at least 32 bytes", () => {
    assert.ok(keyBuffer().length >= MIN_SERVER_KEY_BYTES);
  });

  it("the hasher refuses a short key too (no weak HMAC by accident)", () => {
    assert.throws(() => createClaimHasher(Buffer.alloc(MIN_SERVER_KEY_BYTES - 1)), ClaimServerKeyError);
  });
});

describe("FR-08 HMAC hasher (key passed in)", () => {
  it("gives 32-byte hashes, stable for the same key and input", () => {
    const hasher = createClaimHasher(keyBuffer());
    const token = createRandomToken();
    assert.equal(hasher.hashSessionToken(token).length, 32);
    assert.ok(hasher.hashSessionToken(token).equals(hasher.hashSessionToken(token)));
  });

  it("depends on the key: another key gives another hash", () => {
    const token = createRandomToken();
    const a = createClaimHasher(keyBuffer()).hashSessionToken(token);
    const b = createClaimHasher(keyBuffer()).hashSessionToken(token);
    assert.equal(a.equals(b), false);
  });

  it("separates kinds: the same text hashed as token, device and IP gives three different hashes", () => {
    const hasher = createClaimHasher(keyBuffer());
    const hashes = [hasher.hashSessionToken("same"), hasher.hashDeviceId("same"), hasher.hashIp("same")];
    assert.equal(new Set(hashes.map((h) => h.toString("hex"))).size, 3);
  });

  it("never returns the input (it is not an encoding)", () => {
    const hasher = createClaimHasher(keyBuffer());
    assert.equal(hasher.hashIp("203.0.113.7").toString("utf8").includes("203.0.113.7"), false);
  });
});

describe("constant-time comparison", () => {
  it("equal values compare true, different values false", () => {
    assert.equal(safeEqual("abc", "abc"), true);
    assert.equal(safeEqual("abc", "abd"), false);
    assert.equal(safeEqual(Buffer.from([1, 2]), Buffer.from([1, 2])), true);
  });

  it("different lengths compare false without throwing", () => {
    assert.equal(safeEqual("abc", "abcd"), false);
    assert.equal(safeEqual(Buffer.alloc(0), Buffer.alloc(32)), false);
  });
});
