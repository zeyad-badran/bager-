/**
 * Fake Supabase Auth + PostgREST for the staff Playwright smoke tests: password sign-in, user lookup, refresh and
 * sign-out, and the four staff tables filtered per user the way RLS filters them. No Docker, no database.
 *
 * Module:   e2e support (apps/web/e2e)
 * Serves:   FR-02, FR-03, AT-11, FR-18 · slice 04 Acceptance (Playwright smoke "with a small in-memory fake like slice 03b's")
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

const TOKEN_LIFETIME_SECONDS = 3600;
/** access token -> user id; refresh token -> user id. Signed-out tokens are deleted. */
const accessTokens = new Map();
const refreshTokens = new Map();

const b64 = (value) => Buffer.from(JSON.stringify(value)).toString("base64url");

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
    default:
      return null;
  }
}

/** Apply PostgREST's `col=eq.value` filters, `select` and `limit` (enough for staff-repository.ts). */
function query(rowsIn, params) {
  let rows = rowsIn;
  for (const [key, value] of params) {
    if (key === "select" || key === "limit") continue;
    if (value.startsWith("eq.")) rows = rows.filter((row) => String(row[key]) === value.slice(3));
  }
  const limit = Number(params.get("limit"));
  if (limit > 0) rows = rows.slice(0, limit);
  const columns = (params.get("select") ?? "*").split(",").map((c) => c.trim());
  return columns.includes("*") ? rows : rows.map((row) => Object.fromEntries(columns.map((c) => [c, row[c]])));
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
      if (!user || body.password !== DATA.password) return send(response, 400, INVALID);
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

  if (request.method === "POST" && path === "/auth/v1/logout") {
    const token = /^Bearer (.+)$/.exec(request.headers.authorization ?? "")?.[1];
    if (token) accessTokens.delete(token);
    return send(response, 204);
  }

  const table = /^\/rest\/v1\/([a-z_]+)$/.exec(path)?.[1];
  if (request.method === "GET" && table) {
    const rows = visibleRows(table, bearerUser(request));
    if (rows === null) return send(response, 404, { code: "PGRST205", message: "not found" });
    return send(response, 200, query(rows, url.searchParams));
  }
  send(response, 404, { code: "not_found", msg: "not found" });
});

server.listen(DATA.port, "127.0.0.1", () => console.log(`fake staff auth listening on ${DATA.port}`));
