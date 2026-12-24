/**
 * Tests for the order read with its push state (shared by the status route and the first paint of /order).
 *
 * Module:   claims
 * Serves:   FR-13, FR-12, AT-07 (a push problem never hides the order), AT-08 · slice 06b item 6
 */
import { describe, expect, it, vi } from "vitest";
import type { CustomerOrderBody } from "./claim-service";
import { readOrderWithPush } from "./order-with-push";

const BODY: CustomerOrderBody = {
  status: "ready",
  ticketNumber: "42",
  restaurantName: "R",
  branchName: "B",
  readyAt: null,
  timeZone: "Asia/Amman",
  locale: "en",
  ended: false,
  pollAfterMs: 5_000,
};
const claims = { readOrder: async () => ({ body: BODY, etag: '"3-ready-0"' }) };
const PUSH = { configured: true, vapidPublicKey: `B${"v".repeat(86)}`, subscribed: true } as const;

describe("FR-13 the order with its push state", () => {
  it("joins both under one ETag", async () => {
    expect(await readOrderWithPush(claims, { state: async () => PUSH }, "token")).toEqual({
      body: { ...BODY, push: PUSH },
      etag: '"3-ready-0-p11"',
    });
  });

  it("no session: null, without asking for the push state", async () => {
    const state = vi.fn();
    expect(await readOrderWithPush({ readOrder: async () => null }, { state }, null)).toBeNull();
    expect(state).not.toHaveBeenCalled();
  });

  it("AT-07 READY is still returned when the push state cannot be read, and no detail is logged", async () => {
    const log = vi.spyOn(console, "error").mockImplementation(() => undefined);
    const failing = { state: () => Promise.reject(new Error("secret detail")) };
    expect(await readOrderWithPush(claims, failing, "token")).toEqual({
      body: { ...BODY, push: { configured: false, subscribed: false } },
      etag: '"3-ready-0-p00"',
    });
    expect(log.mock.calls.flat().join()).not.toContain("secret detail");
    log.mockRestore();
  });
});
