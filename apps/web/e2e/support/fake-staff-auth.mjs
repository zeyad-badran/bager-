/**
 * Fake Supabase Auth + PostgREST for the staff Playwright smoke tests: password sign-in, user lookup, refresh and
 * sign-out, and the staff tables (profiles, memberships, restaurants, branches, orders) filtered per user the way RLS
 * filters them. No Docker, no database.
 *
 * Module:   e2e support (apps/web/e2e)
 * Serves:   FR-02, FR-03, AT-11, FR-18 · slice 04 Acceptance (Playwright smoke "with a small in-memory fake like slice 03b's")
 *           · FR-11 slice 05 (board reads; POST /__test__/orders lets a test add an order and watch the board poll it in)
 *           · FR-06, FR-10, AT-09 slice 05b (stand-ins for create_manual_order() and transition_order() with the same
 *           checks and SQLSTATEs: 42501, PT422, 23514, PT409; the real functions are proved by supabase/tests)
 *           · FR-01, FR-02, FR-03 slice 07b (setup, branches, staff, password: fake-onboarding.mjs)
 * Protects: TEST ONLY, never imported by product code; the app reaches it because playwright.config.ts points
 *           NEXT_PUBLIC_SUPABASE_URL at it. The real RLS is proved by supabase/tests/fr02_staff_context_rls.sql and
 *           real Auth by the manual test; this fake models only what the pages need.
 *
 * Tokens are unsigned, JWT-shaped strings made at runtime (header.payload.x): the app never verifies them itself,
 * it asks /auth/v1/user, which is this server.
 */
import { randomUUID } from "node:crypto";
import { createServer } from "node:http";
import DATA from "./fake-staff-data.json" with { type: "json" };
import { createOnboardingFake } from "./fake-onboarding.mjs";

/** Restaurant setup, branches, staff and passwords (slice 07b). */
const onboarding = createOnboardingFake(DATA);

const TOKEN_LIFETIME_SECONDS = 3600;
/** access token -> user id; refresh token -> user id. Signed-out tokens are deleted. */
const accessTokens = new Map();
const refreshTokens = new Map();

const b64 = (value) => Buffer.from(JSON.stringify(value)).toString("base64url");

const MINUTE_MS = 60_000;
const ago = (minutes) => (minutes === null ? null : new Date(Date.now() - minutes * MINUTE_MS).toISOString());
/** Order rows with times relative to when this fake started, so "4 min", "Delayed" and "recently closed" are stable. */
const orders = DATA.orders.map(({ createdMinutesAgo, readyMinutesAgo, closedMinutesAgo, ...row }) => ({
  ...row,
  source: "manual",
  created_at: ago(createdMinutesAgo),
  ready_at: ago(readyMinutesAgo),
  closed_at: ago(closedMinutesAgo),
  updated_at: ago(closedMinutesAgo ?? readyMinutesAgo ?? createdMinutesAgo),
}));

function authUser(user) {
  return {
    id: user.id,
    aud: "authenticated",
    role: "authenticated",
    email: user.email,
    email_confirmed_at: "2026-12-01T00:00:00Z",
    app_metadata: { provider: "email", providers: ["email"] },
    user_metadata: {},
    identities: [],
    created_at: "2026-12-01T00:00:00Z",
    updated_at: "2026-12-01T00:00:00Z",
  };
}

function issueSession(user) {
  const now = Math.floor(Date.now() / 1000);
  const payload = { sub: user.id, role: "authenticated", aud: "authenticated", email: user.email, exp: now + TOKEN_LIFETIME_SECONDS, iat: now, session_id: randomUUID() };
  const accessToken = `${b64({ alg: "none", typ: "JWT" })}.${b64(payload)}.x`;
  const refreshToken = randomUUID();
  accessTokens.set(accessToken, user.id);
  refreshTokens.set(refreshToken, user.id);
  return { access_token: accessToken, token_type: "bearer", expires_in: TOKEN_LIFETIME_SECONDS, expires_at: payload.exp, refresh_token: refreshToken, user: authUser(user) };
}

const userById = (id) => DATA.users.find((u) => u.id === id) ?? null;

function bearerUser(request) {
  const token = /^Bearer (.+)$/.exec(request.headers.authorization ?? "")?.[1];
  return token ? userById(accessTokens.get(token)) : null;
}

/** RLS stand-in: what each table returns to this user (memberships: own rows; that is all the app asks for). */
function visibleRows(table, user) {
  if (!user) return [];
  const own = DATA.memberships.filter((m) => m.user_id === user.id);
  const canSeeBranch = (b) => own.some((m) => m.restaurant_id === b.restaurant_id && (m.branch_id === null || m.branch_id === b.id));
  switch (table) {
    case "profiles":
      return [{ id: user.id, display_name: user.displayName, preferred_locale: user.preferredLocale }];
    case "memberships":
      return own;
    case "restaurants":
      return DATA.restaurants.filter((r) => own.some((m) => m.restaurant_id === r.id));
    case "branches":
      return DATA.branches.filter(canSeeBranch);
    case "orders": // orders_member_select: staff of the order's branch
      return orders.filter((o) => canSeeBranch({ id: o.branch_id, restaurant_id: o.restaurant_id }));
    default:
      return null;
  }
}

/** Apply PostgREST's `eq.`, `in.(…)` and `gte.` filters, `select` and `limit` (enough for the staff repositories). */
function query(rowsIn, params) {
  let rows = rowsIn;
  for (const [key, value] of params) {
    if (key === "select" || key === "limit" || key === "order") continue;
    if (value.startsWith("eq.")) rows = rows.filter((row) => String(row[key]) === value.slice(3));
    if (value.startsWith("in.(")) {
      const allowed = value.slice(4, -1).split(",");
      rows = rows.filter((row) => allowed.includes(String(row[key])));
    }
    if (value.startsWith("gte.")) rows = rows.filter((row) => row[key] !== null && Date.parse(row[key]) >= Date.parse(value.slice(4)));
  }
  const limit = Number(params.get("limit"));
  if (limit > 0) rows = rows.slice(0, limit);
  const columns = (params.get("select") ?? "*").split(",").map((c) => c.trim());
  return columns.includes("*") ? rows : rows.map((row) => Object.fromEntries(columns.map((c) => [c, row[c]])));
}

/** Blueprint §5.1, as private.is_order_transition_allowed (migration 20261123100300). */
const ALLOWED_MOVES = { new: ["preparing", "cancelled"], preparing: ["ready", "cancelled"], ready: ["collected"], collected: [], cancelled: [] };
const ORDER_WRITERS = ["owner", "manager", "cashier", "kitchen"];
/** orders_ticket_number_length: char_length(btrim(ticket_number)) between 1 and 20. */
const TICKET_MAX = 20;

/** private.has_branch_role(...) with the order writers' roles. */
function canWriteBranch(user, branch) {
  return DATA.memberships.some(
    (m) => m.user_id === user?.id && m.restaurant_id === branch.restaurant_id && (m.branch_id === null || m.branch_id === branch.id) && ORDER_WRITERS.includes(m.role),
  );
}

/** The two SECURITY DEFINER functions: same checks in the same order, same SQLSTATEs, one orders row back. */
function callFunction(name, args, user) {
  const fail = (status, code, message) => ({ status, body: { code, message, details: null, hint: null } });
  if (name === "create_manual_order") {
    const branch = DATA.branches.find((b) => b.id === args.p_branch_id);
    if (!branch || !canWriteBranch(user, branch)) return fail(403, "42501", "branch not found or not permitted");
    if (!branch.is_active) return fail(400, "PT422", "branch is inactive");
    const ticket = String(args.p_ticket_number ?? "");
    if (ticket.trim().length < 1 || ticket.trim().length > TICKET_MAX) return fail(400, "23514", "orders_ticket_number_length");
    const now = new Date().toISOString();
    const row = { id: randomUUID(), restaurant_id: branch.restaurant_id, branch_id: branch.id, ticket_number: ticket, status: "new", version: 1, source: "manual", created_at: now, updated_at: now, ready_at: null, closed_at: null };
    orders.push(row);
    return { status: 200, body: row };
  }
  if (name === "transition_order") {
    const order = orders.find((o) => o.id === args.p_order_id);
    const branch = order && DATA.branches.find((b) => b.id === order.branch_id);
    if (!order || !branch || !canWriteBranch(user, branch)) return fail(403, "42501", "order not found or not permitted");
    if (order.version !== args.p_expected_version) return fail(409, "PT409", "order changed since it was read");
    if (!ALLOWED_MOVES[order.status].includes(args.p_to_status)) return fail(400, "PT422", "transition is not allowed");
    const now = new Date().toISOString();
    Object.assign(order, {
      status: args.p_to_status,
      version: order.version + 1,
      updated_at: now,
      ready_at: args.p_to_status === "ready" ? now : order.ready_at,
      closed_at: ["collected", "cancelled"].includes(args.p_to_status) ? now : order.closed_at,
    });
    return { status: 200, body: order };
  }
  if (Object.hasOwn(onboarding.functions, name)) return onboarding.functions[name](args, user);
  return fail(404, "PGRST202", "function not found");
}

function readJson(request) {
  return new Promise((resolve) => {
    let body = "";
    request.on("data", (chunk) => (body += chunk));
    request.on("end", () => {
      try {
        resolve(body === "" ? {} : JSON.parse(body));
      } catch {
        resolve({});
      }
    });
  });
}

function send(response, status, value) {
  response.writeHead(status, { "content-type": "application/json" });
  response.end(value === undefined ? "" : JSON.stringify(value));
}

const INVALID = { code: "invalid_credentials", error_code: "invalid_credentials", msg: "Invalid login credentials" };

const server = createServer(async (request, response) => {
  const url = new URL(request.url ?? "/", "http://fake");
  const path = url.pathname;
  if (request.method === "GET" && path === "/health") return send(response, 200, "ok");

  if (request.method === "POST" && path === "/auth/v1/token") {
    const body = await readJson(request);
    if (url.searchParams.get("grant_type") === "password") {
      const user = DATA.users.find((u) => u.email === body.email);
      // Unknown email and wrong password give the SAME answer, like Supabase Auth.
      if (!user || body.password !== onboarding.passwordOf(user)) return send(response, 400, INVALID);
      return send(response, 200, issueSession(user));
    }
    if (url.searchParams.get("grant_type") === "refresh_token") {
      const user = userById(refreshTokens.get(body.refresh_token));
      if (!user) return send(response, 400, { code: "refresh_token_not_found", error_code: "refresh_token_not_found", msg: "Invalid Refresh Token" });
      refreshTokens.delete(body.refresh_token);
      return send(response, 200, issueSession(user));
    }
    return send(response, 400, { code: "unsupported_grant_type", msg: "unsupported" });
  }

  if (request.method === "GET" && path === "/auth/v1/user") {
    const user = bearerUser(request);
    return user ? send(response, 200, authUser(user)) : send(response, 403, { code: "session_not_found", error_code: "session_not_found", msg: "Session not found" });
  }

  if (request.method === "PUT" && path === "/auth/v1/user") {
    const user = bearerUser(request);
    if (!user) return send(response, 403, { code: "session_not_found", error_code: "session_not_found", msg: "Session not found" });
    const refusal = onboarding.changePassword(user, (await readJson(request)).password);
    return refusal ? send(response, refusal.status, refusal.body) : send(response, 200, authUser(user));
  }

  if (request.method === "POST" && path === "/auth/v1/logout") {
    const token = /^Bearer (.+)$/.exec(request.headers.authorization ?? "")?.[1];
    if (token) accessTokens.delete(token);
    return send(response, 204);
  }

  // TEST ONLY: add an order the way create_manual_order() would, so the board's polling can be watched picking it up.
  if (request.method === "POST" && path === "/__test__/orders") {
    const body = await readJson(request);
    const branch = DATA.branches.find((b) => b.id === body.branch_id);
    if (!branch || typeof body.ticket_number !== "string") return send(response, 400, { msg: "bad test order" });
    const now = new Date().toISOString();
    const row = { id: randomUUID(), restaurant_id: branch.restaurant_id, branch_id: branch.id, ticket_number: body.ticket_number, status: "new", version: 1, source: "manual", created_at: now, updated_at: now, ready_at: null, closed_at: null };
    orders.push(row);
    return send(response, 201, row);
  }

  // TEST ONLY: undo every onboarding change; and the names the customer fake needs for a branch made in a test.
  if (request.method === "POST" && path === "/__test__/reset-onboarding") {
    onboarding.reset();
    return send(response, 200, "ok");
  }
  const identityOf = /^\/__test__\/branch-identity\/([0-9a-f-]+)$/.exec(path)?.[1];
  if (request.method === "GET" && identityOf) return send(response, 200, onboarding.branchIdentity(identityOf));

  const fn = /^\/rest\/v1\/rpc\/([a-z_]+)$/.exec(path)?.[1];
  if (request.method === "POST" && fn) {
    const result = callFunction(fn, await readJson(request), bearerUser(request));
    return send(response, result.status, result.body);
  }

  const table = /^\/rest\/v1\/([a-z_]+)$/.exec(path)?.[1];
  if (request.method === "GET" && table) {
    const rows = visibleRows(table, bearerUser(request));
    if (rows === null) return send(response, 404, { code: "PGRST205", message: "not found" });
    return send(response, 200, query(rows, url.searchParams));
  }
  if (["POST", "PATCH", "DELETE"].includes(request.method) && table) {
    const result = onboarding.writeTable(request.method, table, await readJson(request), url.searchParams, bearerUser(request));
    return send(response, result.status, result.body);
  }
  send(response, 404, { code: "not_found", msg: "not found" });
});

server.listen(DATA.port, "127.0.0.1", () => console.log(`fake staff auth listening on ${DATA.port}`));
