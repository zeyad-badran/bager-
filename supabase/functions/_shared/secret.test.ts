/**
 * Tests for the dispatcher's shared-secret check.
 *
 * Module:   notifications (supabase/functions/_shared)
 * Serves:   FR-12, AT-07 · ADR-0004 (only the trigger and the sweep may start the worker) · slice 06 item 2
 */
import { describe, expect, it } from "vitest";
import { MIN_DISPATCH_SECRET_LENGTH, isDispatchSecretValid } from "./secret.ts";

const expected = "s".repeat(MIN_DISPATCH_SECRET_LENGTH);

describe("FR-12 dispatcher shared secret (constant-time check)", () => {
  it("accepts the exact secret", async () => {
    expect(await isDispatchSecretValid(expected, expected)).toBe(true);
  });

  it.each([
    ["a wrong secret of the same length", "t".repeat(MIN_DISPATCH_SECRET_LENGTH)],
    ["a prefix", expected.slice(0, -1)],
    ["a longer value", `${expected}x`],
    ["an empty header", ""],
    ["a missing header", null],
  ])("refuses %s", async (_label, provided) => {
    expect(await isDispatchSecretValid(provided, expected)).toBe(false);
  });

  it("refuses everything when the configured secret is missing or too short (fail closed)", async () => {
    expect(await isDispatchSecretValid("", "")).toBe(false);
    expect(await isDispatchSecretValid(undefined, undefined)).toBe(false);
    expect(await isDispatchSecretValid("short", "short")).toBe(false);
  });
});
