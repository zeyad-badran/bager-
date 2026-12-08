/**
 * Tests for GET /api/staff/branches/[branchId]/orders: the board read service and its thin HTTP handler.
 *
 * Module:   staff-access
 * Serves:   FR-11 (board reads), AT-11 (route layer: a branch you may not access answers exactly like an unknown one;
 *           401 with a fixed body without a session), ADR-0007 (ETag / 304, no-store) · slice 05 items 1, 2 and 4,
 *           Acceptance ("route handlers (401, no-store, ETag/304, AT-11: another tenant's branch answers like an
 *           unknown one)")
 *
 * The context and the order reader are fakes standing in for rows Postgres RLS already filtered
 * (supabase/tests prove the policies). These tests check the module's own rules on top.
 */
import assert from "node:assert/strict";
import { describe, it } from "vitest";
import { createBoardRoutes } from "./board-routes";
import { createBoardService, type StaffOrdersReader } from "./board-service";
import { STAFF_BOARD_SETTINGS } from "./board-settings";
import type { BoardOrder } from "./board-view";
import type { StaffContext } from "./staff-context";
import { STAFF_UNAUTHORIZED_BODY } from "./staff-route-rule";

const ALPHA = "10000000-0000-4000-8000-000000000001";
const DOWNTOWN = "20000000-0000-4000-8000-000000000001";
const AIRPORT = "20000000-0000-4000-8000-000000000002";
const BETA_MALL = "20000000-0000-4000-8000-000000000011";
const UNKNOWN = "20000000-0000-4000-8000-0000000000ff";
const NOW = new Date("2026-12-08T10:30:00.000Z");

const CASHIER: StaffContext = {
  user: { id: "00000000-0000-4000-8000-000000000003", email: "alpha.cashier@example.test" },
  displayName: "Alpha Cashier",
  preferredLocale: null,
  memberships: [{ restaurantId: ALPHA, branchId: DOWNTOWN, role: "cashier", restaurantName: "Alpha Burgers" }],
  branches: [
    {
      id: DOWNTOWN,
      name: "Alpha Downtown",
      isActive: true,
      timeZone: "Asia/Amman",
      restaurantId: ALPHA,
      restaurantName: "Alpha Burgers",
      roles: ["cashier"],
    },
  ],
};

const ORDER_42: BoardOrder = {
  id: "30000000-0000-4000-8000-000000000001",
  ticketNumber: "42",
  status: "new",
  version: 1,
  source: "manual",
  createdAt: "2026-12-08T10:25:00.000Z",
  updatedAt: "2026-12-08T10:25:00.000Z",
  readyAt: null,
};

interface Setup {
  context?: StaffContext | null;
  orders?: BoardOrder[];
  failContext?: boolean;
  failReader?: boolean;
}

function setup({ context = CASHIER, orders = [ORDER_42], failContext = false, failReader = false }: Setup = {}) {
  const calls: { branchId: string; closedSince: string }[] = [];
  const reader: StaffOrdersReader = {
    async listBoardOrders(branchId, closedSince) {
      calls.push({ branchId, closedSince });
      if (failReader) throw new Error("database down");
      return orders;
    },
    async listOpenOrders() {
      return orders;
    },
    async findBoardOrder() {
      return null;
    },
  };
  const service = createBoardService({
    getContext: async () => {
      if (failContext) throw new Error("auth down");
      return context;
    },
    getOrders: async () => reader,
    settings: STAFF_BOARD_SETTINGS,
    clock: () => NOW,
  });
  const routes = createBoardRoutes(() => service);
  const get = (branchId: string, headers: Record<string, string> = {}) =>
    routes.orders(new Request(`http://localhost/api/staff/branches/${branchId}/orders`, { headers }), branchId);
  return { service, get, calls };
}

describe("FR-11 GET board orders", () => {
  it("answers 200 with the orders, the server's poll interval, an ETag and no-store", async () => {
    const { get, calls } = setup();
    const response = await get(DOWNTOWN);
    assert.equal(response.status, 200);
    assert.equal(response.headers.get("cache-control"), "no-store");
    assert.match(response.headers.get("etag") ?? "", /^"[0-9a-f]{32}"$/);
    assert.deepEqual(await response.json(), { orders: [ORDER_42], pollAfterMs: 3_000 });
    assert.deepEqual(calls, [{ branchId: DOWNTOWN, closedSince: "2026-12-08T10:00:00.000Z" }], "closed orders from the last 30 minutes");
  });

  it("answers 304 with no body when If-None-Match matches, and 200 again once something changed", async () => {
    const first = await setup().get(DOWNTOWN);
    const etag = first.headers.get("etag") ?? "";
    const same = await setup().get(DOWNTOWN, { "if-none-match": etag });
    assert.equal(same.status, 304);
    assert.equal(same.headers.get("cache-control"), "no-store");
    assert.equal(await same.text(), "");

    const changed = await setup({ orders: [{ ...ORDER_42, status: "preparing", version: 2 }] }).get(DOWNTOWN, { "if-none-match": etag });
    assert.equal(changed.status, 200);
    assert.notEqual(changed.headers.get("etag"), etag);
  });

  it("the ETag does not depend on the order the database returned the rows in", async () => {
    const other: BoardOrder = { ...ORDER_42, id: "30000000-0000-4000-8000-000000000003", ticketNumber: "7", createdAt: "2026-12-08T10:20:00.000Z" };
    const a = await setup({ orders: [ORDER_42, other] }).get(DOWNTOWN);
    const b = await setup({ orders: [other, ORDER_42] }).get(DOWNTOWN);
    assert.equal(a.headers.get("etag"), b.headers.get("etag"));
  });
});

describe("AT-11 board route: no session, other branches, unknown branches", () => {
  it("answers 401 with the fixed body and no-store without a session, and reads nothing", async () => {
    const { get, calls } = setup({ context: null });
    const response = await get(DOWNTOWN);
    assert.equal(response.status, 401);
    assert.equal(response.headers.get("cache-control"), "no-store");
    assert.equal(await response.text(), STAFF_UNAUTHORIZED_BODY);
    assert.deepEqual(calls, []);
  });

  it("another tenant's branch, a sibling branch outside the cashier's scope, an unknown id and a non-UUID answer byte-for-byte alike", async () => {
    const { get, calls } = setup();
    const answers = await Promise.all([BETA_MALL, AIRPORT, UNKNOWN, "not-a-uuid"].map((id) => get(id)));
    const bodies = await Promise.all(answers.map((r) => r.text()));
    assert.deepEqual(answers.map((r) => r.status), [404, 404, 404, 404]);
    assert.equal(new Set(bodies).size, 1);
    assert.equal(bodies[0], '{"error":"NOT_FOUND"}');
    assert.ok(answers.every((r) => r.headers.get("cache-control") === "no-store" && r.headers.get("etag") === null));
    assert.deepEqual(calls, [], "the orders of a branch the person may not open are never even queried");
  });

  it("answers 503 (no detail) when the session or the orders cannot be read, never an empty board", async () => {
    for (const options of [{ failContext: true }, { failReader: true }]) {
      const response = await setup(options).get(DOWNTOWN);
      assert.equal(response.status, 503);
      assert.equal(response.headers.get("cache-control"), "no-store");
      assert.equal(await response.text(), '{"error":"UNAVAILABLE"}');
    }
  });
});

describe("FR-11 board read service (used by the page for the first render)", () => {
  it("returns the branch, the body and the same ETag the route sends", async () => {
    const { service, get } = setup();
    const read = await service.read(DOWNTOWN);
    assert.equal(read.kind, "ok");
    if (read.kind !== "ok") return;
    assert.equal(read.branch.name, "Alpha Downtown");
    assert.equal(read.etag, (await get(DOWNTOWN)).headers.get("etag"));
  });
});
