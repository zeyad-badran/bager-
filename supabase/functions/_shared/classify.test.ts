/**
 * Tests for the classification of one push attempt and the retry back-off with jitter.
 *
 * Module:   notifications (supabase/functions/_shared)
 * Serves:   AT-07, FR-12 · blueprint §7.4, §10.3 · ADR-0004 (rules re-implemented from the spike) · slice 06 item 7
 */
import { describe, expect, it } from "vitest";
import { backoffDelayMs, classifyAttempt, parseRetryAfter, retryDelayMs } from "./classify.ts";
import { PUSH_SETTINGS } from "./settings.ts";

const policy = { baseMs: PUSH_SETTINGS.backoffBaseMs, capMs: PUSH_SETTINGS.backoffCapMs };

describe("AT-07 classification of one send attempt", () => {
  it.each([200, 201, 202, 204])("HTTP %i is accepted (never 'delivered')", (status) => {
    expect(classifyAttempt({ kind: "response", status })).toEqual({ outcome: "accepted", httpStatus: status });
  });

  it.each([404, 410])("HTTP %i means the subscription is gone (no retry)", (status) => {
    expect(classifyAttempt({ kind: "response", status })).toEqual({
      outcome: "gone",
      httpStatus: status,
      errorCode: `http_${status}`,
    });
  });

  it.each([429, 500, 502, 503, 504])("HTTP %i is retried", (status) => {
    expect(classifyAttempt({ kind: "response", status })).toMatchObject({ outcome: "retry", httpStatus: status, errorCode: `http_${status}` });
  });

  it("keeps the provider's Retry-After hint on a retry", () => {
    expect(classifyAttempt({ kind: "response", status: 429, retryAfterMs: 30_000 })).toMatchObject({ outcome: "retry", retryAfterMs: 30_000 });
  });

  it.each([400, 401, 403, 413])("HTTP %i is permanent: dead, subscription kept", (status) => {
    expect(classifyAttempt({ kind: "response", status })).toEqual({ outcome: "permanent", httpStatus: status, errorCode: `http_${status}` });
  });

  it.each([301, 302, 307, 308])("a redirect (%i) is permanent: redirects are never followed (SSRF)", (status) => {
    expect(classifyAttempt({ kind: "response", status })).toMatchObject({ outcome: "permanent", httpStatus: status });
  });

  it("a network error or timeout is retried, with no HTTP status", () => {
    expect(classifyAttempt({ kind: "network-error" })).toEqual({ outcome: "retry", httpStatus: null, errorCode: "network" });
    expect(classifyAttempt({ kind: "timeout" })).toEqual({ outcome: "retry", httpStatus: null, errorCode: "timeout" });
  });

  it("an endpoint refused by the send-time allowlist check is rejected", () => {
    expect(classifyAttempt({ kind: "rejected" })).toEqual({ outcome: "rejected", httpStatus: null, errorCode: "endpoint_rejected" });
  });
});

describe("AT-07 Retry-After parsing (RFC 9110 §10.2.3)", () => {
  const now = Date.parse("2026-12-10T12:00:00Z");
  it("reads delay-seconds", () => expect(parseRetryAfter("120", now)).toBe(120_000));
  it("reads an HTTP date", () => expect(parseRetryAfter("Thu, 10 Dec 2026 12:00:30 GMT", now)).toBe(30_000));
  it("a date in the past is zero", () => expect(parseRetryAfter("Thu, 10 Dec 2026 11:00:00 GMT", now)).toBe(0));
  it("missing or unreadable is undefined", () => {
    expect(parseRetryAfter(null, now)).toBeUndefined();
    expect(parseRetryAfter("soon", now)).toBeUndefined();
    expect(parseRetryAfter("-5", now)).toBeUndefined();
  });
});

describe("AT-07 back-off with jitter", () => {
  it("the ceiling doubles per attempt from the base, and the delay lies in [ceiling/2, ceiling)", () => {
    expect(backoffDelayMs(1, policy, () => 0)).toBe(1_000);
    expect(backoffDelayMs(1, policy, () => 0.999_999)).toBeLessThan(2_000);
    expect(backoffDelayMs(2, policy, () => 0)).toBe(2_000);
    expect(backoffDelayMs(3, policy, () => 0)).toBe(4_000);
  });

  it("never exceeds the cap", () => {
    for (let attempt = 1; attempt <= 30; attempt += 1) {
      expect(backoffDelayMs(attempt, policy, () => 0.999_999)).toBeLessThan(PUSH_SETTINGS.backoffCapMs);
    }
    expect(backoffDelayMs(30, policy, () => 0)).toBe(PUSH_SETTINGS.backoffCapMs / 2);
  });

  it("50 events failing at the same moment get spread-out delays (no thundering herd)", () => {
    let seed = 42;
    // A tiny deterministic generator (LCG) stands in for Math.random, so the test is repeatable.
    const random = () => {
      seed = (seed * 1_103_515_245 + 12_345) % 2_147_483_648;
      return seed / 2_147_483_648;
    };
    const delays = Array.from({ length: 50 }, () => Math.round(backoffDelayMs(3, policy, random)));
    expect(new Set(delays).size).toBeGreaterThanOrEqual(45);
    // Attempt 3: ceiling 8 s, so every delay lies in [4 s, 8 s).
    expect(Math.min(...delays)).toBeGreaterThanOrEqual(4_000);
    expect(Math.max(...delays)).toBeLessThan(8_000);
    expect(Math.max(...delays) - Math.min(...delays)).toBeGreaterThan(2_000);
  });

  it("a longer Retry-After wins, a shorter one does not, and nothing exceeds the push TTL", () => {
    expect(retryDelayMs(1, undefined, policy, PUSH_SETTINGS.pushTtlMs, () => 0)).toBe(1_000);
    expect(retryDelayMs(1, 30_000, policy, PUSH_SETTINGS.pushTtlMs, () => 0)).toBe(30_000);
    expect(retryDelayMs(3, 100, policy, PUSH_SETTINGS.pushTtlMs, () => 0)).toBe(4_000);
    expect(retryDelayMs(1, 86_400_000, policy, PUSH_SETTINGS.pushTtlMs, () => 0)).toBe(PUSH_SETTINGS.pushTtlMs);
  });

  it("delays are whole milliseconds (the SQL function takes an integer)", () => {
    expect(Number.isInteger(retryDelayMs(2, undefined, policy, PUSH_SETTINGS.pushTtlMs, () => 0.123_456))).toBe(true);
  });
});
