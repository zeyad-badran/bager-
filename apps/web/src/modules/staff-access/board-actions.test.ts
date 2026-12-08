/**
 * Tests for the board's write side: POST orders (add a manual order, duplicate check) and POST transition (move an
 * order), the service that calls create_manual_order() / transition_order() and maps their errors, and the thin
 * handlers with their session, Origin and content-type checks.
 *
 * Module:   staff-access
 * Serves:   FR-06 (manual order entry), FR-10 (transitions), AT-05, AT-06 (each database error code maps to the right
 *           answer), AT-09 (a stale version answers CONFLICT with the latest order, never a retry), AT-11 (route
 *           layer: a branch or order you may not access answers exactly like an unknown one) · slice 05 items 1 and 2,
 *           Acceptance
 *
 * The context, the order reader and the order repository are fakes. The fake repository throws the SQLSTATEs that
 * slice 02's functions raise (migration 20261123100300, 20261124100100); supabase/tests prove the functions.
 */
import assert from "node:assert/strict";
import { describe, it } from "vitest";
import { OrderRepositoryError, createOrderService, type Order, type OrderRepository } from "../orders";
import { createBoardActionRoutes } from "./board-action-routes";
import { createBoardActions } from "./board-actions";
import type { StaffOrdersReader } from "./board-service";
import type { BoardOrder } from "./board-view";
import type { StaffContext } from "./staff-context";
import { STAFF_UNAUTHORIZED_BODY } from "./staff-route-rule";

const ALPHA = "10000000-0000-4000-8000-000000000001";
const DOWNTOWN = "20000000-0000-4000-8000-000000000001";
const AIRPORT = "20000000-0000-4000-8000-000000000002";
const BETA_MALL = "20000000-0000-4000-8000-000000000011";
const ORDER_ID = "30000000-0000-4000-8000-000000000001";
const BETA_ORDER_ID = "30000000-0000-4000-8000-000000000011";
const ORIGIN = "http://localhost";

const CASHIER: StaffContext = {
  user: { id: "00000000-0000-4000-8000-000000000003", email: "alpha.cashier@example.test" },
  displayName: "Alpha Cashier",
  preferredLocale: null,
  memberships: [{ restaurantId: ALPHA, branchId: DOWNTOWN, role: "cashier", restaurantName: "Alpha Burgers" }],
  branches: [
    { id: DOWNTOWN, name: "Alpha Downtown", isActive: true, timeZone: "Asia/Amman", restaurantId: ALPHA, restaurantName: "Alpha Burgers", roles: ["cashier"] },
  ],
};

const board = (ticketNumber: string, status: BoardOrder["status"], id = ORDER_ID, version = 1): BoardOrder => ({
  id,
  ticketNumber,
  status,
  version,
  source: "manual",
  createdAt: "2026-12-09T10:00:00.000Z",
  updatedAt: "2026-12-09T10:00:00.000Z",
  readyAt: null,
});

const full = (order: BoardOrder): Order => ({ ...order, source: "manual", restaurantId: ALPHA, branchId: DOWNTOWN, closedAt: null });

interface Setup {
  context?: StaffContext | null;
  open?: BoardOrder[];
  /** Orders findBoardOrder can see in DOWNTOWN (RLS-filtered). */
  visible?: BoardOrder[];
  /** SQLSTATE the database function raises, if any. */
  failWith?: string;
}

function setup({ context = CASHIER, open = [board("42", "new")], visible = [board("42", "new")], failWith }: Setup = {}) {
  const calls: string[] = [];
  const reader: StaffOrdersReader = {
    async listBoardOrders() {
      return open;
    },
    async listOpenOrders(branchId) {
      calls.push(`open:${branchId}`);
      return open;
    },
    async findBoardOrder(branchId, orderId) {
      calls.push(`find:${branchId}:${orderId}`);
      return branchId === DOWNTOWN ? (visible.find((o) => o.id === orderId) ?? null) : null;
    },
  };
  const repository: OrderRepository = {
    async createManualOrder(branchId, ticketNumber) {
      calls.push(`create:${branchId}:${ticketNumber}`);
      if (failWith) throw new OrderRepositoryError(failWith, "database said no");
      return full(board(ticketNumber, "new", "30000000-0000-4000-8000-0000000000aa"));
    },
    async transitionOrder(orderId, expectedVersion, toStatus) {
      calls.push(`transition:${orderId}:${expectedVersion}:${toStatus}`);
      if (failWith) throw new OrderRepositoryError(failWith, "database said no");
      return full({ ...board("42", toStatus), version: expectedVersion + 1 });
    },
  };
  const actions = createBoardActions({
    getContext: async () => context,
    getOrders: async () => reader,
    getOrderService: async () => createOrderService(repository),
  });
  const routes = createBoardActionRoutes(() => actions);
  const post = (url: string, body: unknown, headers: Record<string, string> = {}) =>
    new Request(`${ORIGIN}${url}`, {
      method: "POST",
      headers: { origin: ORIGIN, host: "localhost", "content-type": "application/json", ...headers },
      body: typeof body === "string" ? body : JSON.stringify(body),
    });
  const add = (body: unknown, branchId = DOWNTOWN, headers: Record<string, string> = {}) =>
    routes.addOrder(post(`/api/staff/branches/${branchId}/orders`, body, headers), branchId);
  const move = (body: unknown, orderId = ORDER_ID, branchId = DOWNTOWN, headers: Record<string, string> = {}) =>
    routes.transition(post(`/api/staff/branches/${branchId}/orders/${orderId}/transition`, body, headers), branchId, orderId);
  return { add, move, calls };
}

describe("FR-06 POST orders: add a manual order", () => {
  it("creates the order through create_manual_order() and answers 201 with the board's fields only", async () => {
    const { add, calls } = setup();
    const response = await add({ ticketNumber: " 55 " });
    assert.equal(response.status, 201);
    assert.equal(response.headers.get("cache-control"), "no-store");
    const body = await response.json();
    assert.deepEqual(Object.keys(body.order).sort(), ["createdAt", "id", "readyAt", "source", "status", "ticketNumber", "updatedAt", "version"]);
    assert.equal(body.order.ticketNumber, "55");
    assert.deepEqual(calls, [`open:${DOWNTOWN}`, `create:${DOWNTOWN}:55`]);
  });

  it("refuses an open duplicate (other case, extra spaces) without confirmDuplicate, and creates it with the flag", async () => {
    const open = [board("A12", "new")];
    const refused = setup({ open });
    const response = await refused.add({ ticketNumber: "  a12 " });
    assert.equal(response.status, 409);
    assert.deepEqual(await response.json(), { error: "DUPLICATE_OPEN_TICKET" });
    assert.ok(!refused.calls.some((c) => c.startsWith("create:")), "nothing was written");

    const confirmed = setup({ open });
    assert.equal((await confirmed.add({ ticketNumber: "a12", confirmDuplicate: true })).status, 201);
  });

  it("a number whose earlier order is closed is not a duplicate (the reader returns open orders only)", async () => {
    const { add } = setup({ open: [] });
    assert.equal((await add({ ticketNumber: "7" })).status, 201);
  });

  it("AT-06 maps each database error: 23514 and 22023 bad ticket, PT422 inactive branch, 42501 not allowed", async () => {
    const expected: [string, number, string][] = [
      ["23514", 422, "INVALID_TICKET"],
      ["22023", 422, "INVALID_TICKET"],
      ["PT422", 422, "BRANCH_INACTIVE"],
      ["42501", 403, "NOT_ALLOWED"],
    ];
    for (const [code, status, error] of expected) {
      const response = await setup({ failWith: code }).add({ ticketNumber: "55" });
      assert.equal(response.status, status, code);
      assert.deepEqual(await response.json(), { error }, code);
    }
  });

  it("a blank ticket number is refused before the database (INVALID_TICKET)", async () => {
    const { add, calls } = setup();
    const response = await add({ ticketNumber: "   " });
    assert.equal(response.status, 422);
    assert.deepEqual(await response.json(), { error: "INVALID_TICKET" });
    assert.ok(!calls.some((c) => c.startsWith("create:")));
  });

  it("an unexpected database error answers 503 with no detail", async () => {
    const response = await setup({ failWith: "XX000" }).add({ ticketNumber: "55" });
    assert.equal(response.status, 503);
    assert.equal(await response.text(), '{"error":"UNAVAILABLE"}');
  });
});

describe("FR-10 / AT-09 POST transition: move an order", () => {
  it("calls transition_order() with the version the card showed and answers 200 with the new state", async () => {
    const { move, calls } = setup();
    const response = await move({ expectedVersion: 1, toStatus: "preparing" });
    assert.equal(response.status, 200);
    const body = await response.json();
    assert.equal(body.order.status, "preparing");
    assert.equal(body.order.version, 2);
    assert.deepEqual(calls, [`find:${DOWNTOWN}:${ORDER_ID}`, `transition:${ORDER_ID}:1:preparing`]);
  });

  it("AT-09 a stale version answers 409 CONFLICT with the latest order, and the database is called once (no retry)", async () => {
    const latest = board("42", "preparing", ORDER_ID, 2);
    const { move, calls } = setup({ failWith: "PT409", visible: [latest] });
    const response = await move({ expectedVersion: 1, toStatus: "preparing" });
    assert.equal(response.status, 409);
    assert.deepEqual(await response.json(), { error: "CONFLICT", order: latest });
    assert.equal(calls.filter((c) => c.startsWith("transition:")).length, 1);
  });

  it("PT422 answers 422 INVALID_TRANSITION with the latest order; 42501 answers 403 NOT_ALLOWED", async () => {
    const latest = board("42", "collected", ORDER_ID, 4);
    const illegal = await setup({ failWith: "PT422", visible: [latest] }).move({ expectedVersion: 4, toStatus: "cancelled" });
    assert.equal(illegal.status, 422);
    assert.deepEqual(await illegal.json(), { error: "INVALID_TRANSITION", order: latest });

    const denied = await setup({ failWith: "42501" }).move({ expectedVersion: 1, toStatus: "preparing" });
    assert.equal(denied.status, 403);
    assert.deepEqual(await denied.json(), { error: "NOT_ALLOWED" });
  });

  it("rejects a body that is not a version and a status (400), before the database", async () => {
    for (const body of [{ expectedVersion: "1", toStatus: "ready" }, { expectedVersion: 1 }, { expectedVersion: 0, toStatus: "ready" }, { expectedVersion: 1, toStatus: "eaten" }, "not json", []]) {
      const { move, calls } = setup();
      const response = await move(body);
      assert.equal(response.status, 400, JSON.stringify(body));
      assert.deepEqual(await response.json(), { error: "INVALID_INPUT" });
      assert.ok(!calls.some((c) => c.startsWith("transition:")));
    }
  });
});

describe("AT-11 write routes: session, Origin, content type, other branches and orders", () => {
  it("answers 401 with the fixed body without a session, and writes nothing", async () => {
    const { add, move, calls } = setup({ context: null });
    for (const response of [await add({ ticketNumber: "55" }), await move({ expectedVersion: 1, toStatus: "preparing" })]) {
      assert.equal(response.status, 401);
      assert.equal(await response.text(), STAFF_UNAUTHORIZED_BODY);
    }
    assert.deepEqual(calls, []);
  });

  it("refuses a cross-site or missing Origin (403) and a non-JSON body (415) before anything else", async () => {
    const { add, move, calls } = setup();
    assert.equal((await add({ ticketNumber: "55" }, DOWNTOWN, { origin: "https://evil.example" })).status, 403);
    assert.equal((await move({ expectedVersion: 1, toStatus: "ready" }, ORDER_ID, DOWNTOWN, { origin: "" })).status, 403);
    assert.equal((await add({ ticketNumber: "55" }, DOWNTOWN, { "content-type": "text/plain" })).status, 415);
    assert.equal((await move({ expectedVersion: 1, toStatus: "ready" }, ORDER_ID, DOWNTOWN, { "content-type": "application/x-www-form-urlencoded" })).status, 415);
    assert.deepEqual(calls, []);
  });

  it("another tenant's branch, a sibling branch out of scope and an unknown order answer exactly like an unknown branch", async () => {
    const { add, move, calls } = setup();
    const answers = [
      await add({ ticketNumber: "55" }, BETA_MALL),
      await add({ ticketNumber: "55" }, AIRPORT),
      await move({ expectedVersion: 1, toStatus: "preparing" }, ORDER_ID, BETA_MALL),
      await move({ expectedVersion: 1, toStatus: "preparing" }, BETA_ORDER_ID, DOWNTOWN),
      await move({ expectedVersion: 1, toStatus: "preparing" }, "not-a-uuid", DOWNTOWN),
    ];
    assert.deepEqual(answers.map((r) => r.status), [404, 404, 404, 404, 404]);
    const bodies = await Promise.all(answers.map((r) => r.text()));
    assert.ok(bodies.every((b) => b === '{"error":"NOT_FOUND"}'));
    assert.ok(!calls.some((c) => c.startsWith("create:") || c.startsWith("transition:")), "nothing reached a database function");
  });
});
