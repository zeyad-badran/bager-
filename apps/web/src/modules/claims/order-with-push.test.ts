/**
 * Tests for the order read with its push state and phones (shared by the status route and the first paint of /order).
 *
 * Module:   claims
 * Serves:   FR-13, FR-12, AT-07 (a push problem never hides the order), AT-08, FR-09 (a phone that joins changes the answer) · slice 06b item 6
 */
import { describe, expect, it, vi } from "vitest";
import type { CustomerDeviceView, CustomerOrderBody } from "./claim-service";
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
const THIS_PHONE: CustomerDeviceView = { id: "s1", createdAt: "2026-12-26T10:00:00Z", isThisDevice: true };
const OTHER_PHONE: CustomerDeviceView = { id: "s2", createdAt: "2026-12-26T10:01:00Z", isThisDevice: false };
const claimsWith = (listDevices: () => Promise<CustomerDeviceView[] | null>) => ({
  readOrder: async () => ({ body: BODY, etag: '"3-ready-0"' }),
  listDevices,
});
const claims = claimsWith(async () => [THIS_PHONE]);
const PUSH = { configured: true, vapidPublicKey: `B${"v".repeat(86)}`, subscribed: true } as const;

describe("FR-13 the order with its push state", () => {
  it("joins all parts under one ETag", async () => {
    const answer = await readOrderWithPush(claims, { state: async () => PUSH }, "token");
    expect(answer?.body).toEqual({ ...BODY, push: PUSH, devices: [THIS_PHONE] });
    expect(answer?.etag).toMatch(/^"3-ready-0-p11-d[A-Za-z0-9_-]+"$/);
  });

  it("FR-09 the ETag changes when a phone joins, leaves or is replaced, and only then", async () => {
    const etag = async (devices: CustomerDeviceView[]) =>
      (await readOrderWithPush(claimsWith(async () => devices), { state: async () => PUSH }, "token"))?.etag;
    const alone = await etag([THIS_PHONE]);
    const both = await etag([THIS_PHONE, OTHER_PHONE]);
    expect(await etag([THIS_PHONE])).toBe(alone);
    expect(both).not.toBe(alone);
    expect(await etag([THIS_PHONE, { ...OTHER_PHONE, id: "s3" }])).not.toBe(both);
  });

  it("FR-09 READY is still returned when the phones cannot be read", async () => {
    const log = vi.spyOn(console, "error").mockImplementation(() => undefined);
    const failing = claimsWith(() => Promise.reject(new Error("secret detail")));
    const answer = await readOrderWithPush(failing, { state: async () => PUSH }, "token");
    expect(answer?.body).toEqual({ ...BODY, push: PUSH, devices: null });
    expect(log.mock.calls.flat().join()).not.toContain("secret detail");
    log.mockRestore();
  });

  it("no session: null, without asking for anything else", async () => {
    const state = vi.fn();
    expect(await readOrderWithPush({ readOrder: async () => null, listDevices: state }, { state }, null)).toBeNull();
    expect(state).not.toHaveBeenCalled();
  });

  it("AT-07 READY is still returned when the push state cannot be read, and no detail is logged", async () => {
    const log = vi.spyOn(console, "error").mockImplementation(() => undefined);
    const failing = { state: () => Promise.reject(new Error("secret detail")) };
    const answer = await readOrderWithPush(claims, failing, "token");
    expect(answer?.body).toEqual({ ...BODY, push: { configured: false, subscribed: false }, devices: [THIS_PHONE] });
    expect(answer?.etag).toContain("-p00-");
    expect(log.mock.calls.flat().join()).not.toContain("secret detail");
    log.mockRestore();
  });
});
