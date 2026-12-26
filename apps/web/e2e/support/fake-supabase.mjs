/**
 * Fake Supabase (PostgREST) for the Playwright smoke tests: answers the customer functions the claims
 * repository calls, from memory, so the customer pages can be driven in a browser without Docker or a database.
 *
 * Module:   e2e support (apps/web/e2e)
 * Serves:   FR-07, FR-08, FR-09, FR-12, FR-13, AT-03, AT-04, AT-08 · slice 03 item 6 (Playwright smoke tests),
 *           slice 06b item 7 (the three push functions of migration 20261210100400)
 * Protects: TEST ONLY. It is never imported by product code; the app reaches it only because playwright.config.ts
 *           points SUPABASE_URL at it. The real rules (rate limits, identical failures, hashing) live in the database
 *           and are covered by `pnpm test:db`; this fake models only what the pages need to show.
 *
 * Contract (mirrors supabase/migrations, slice 03):
 *   POST /rest/v1/rpc/<fn>   JSON arguments in, PostgREST-shaped JSON out.
 *   GET  /health             200 "ok" (Playwright waits for it).
 *   POST /__control/status   {"ticket":"42","status":"ready"}: staff changes an order (test helper).
 *   POST /__control/push     {"ticket":"42"}: the languages of the live push subscriptions of an order (test helper).
 * Data (fake-data.json): one active branch; every other id (inactive, unknown) has no identity, unless a staff test created
 * that branch in the staff fake (its number page then opens; claiming there still fails). On the active branch every
 * ticket of digits is a NEW order, created on first claim, EXCEPT "0" which does not exist. Each test uses its own
 * ticket number, so tests running in parallel never share an order.
 */
import { randomUUID } from "node:crypto";
import { createServer } from "node:http";
// Shared with the specs (they import the JSON, never this file, which starts a server).
import DATA from "./fake-data.json" with { type: "json" };
import STAFF from "./fake-staff-data.json" with { type: "json" };

const ACTIVE_BRANCH_ID = DATA.activeBranchId;
const MISSING_TICKET = DATA.missingTicket;
const TERMINAL = new Set(["collected", "cancelled"]);
const SESSION_TTL_MS = 6 * 60 * 60 * 1000;

/** ticket -> order */
const orders = new Map();
/** token hash (\x... text) -> session */
const sessions = new Map();

function branchIdentity(branchId) {
  if (branchId !== ACTIVE_BRANCH_ID) return [];
  return [{ restaurant_name: DATA.restaurantName, branch_name: DATA.branchName, time_zone: "Asia/Amman", locale: "en" }];
}

/** Any other branch may be one a staff test just created: ask the staff fake (slice 07b: the QR link opens its page). */
async function staffBranchIdentity(branchId) {
  const answer = await fetch(`http://127.0.0.1:${STAFF.port}/__test__/branch-identity/${branchId}`);
  return answer.ok ? answer.json() : [];
}

function liveSession(tokenHash) {
  const session = sessions.get(tokenHash);
  return session && !session.revoked ? session : null;
}

function orderSessions(ticket) {
  return [...sessions.values()].filter((session) => session.ticket === ticket && !session.revoked);
}

const functions = {
  get_branch_identity: ({ p_branch_id }) => (p_branch_id === ACTIVE_BRANCH_ID ? branchIdentity(p_branch_id) : staffBranchIdentity(p_branch_id)),

  claim_order: ({ p_branch_id, p_ticket_number, p_token_hash, p_device_hash, p_device_cap, p_previous_token_hash }) => {
    const ticket = String(p_ticket_number ?? "").trim();
    if (p_branch_id !== ACTIVE_BRANCH_ID || !/^\d+$/.test(ticket) || ticket === MISSING_TICKET) {
      return [{ outcome: "failed", retry_after_seconds: null }];
    }
    if (!orders.has(ticket)) orders.set(ticket, { status: "new", version: 1, readyAt: null });
    if (p_previous_token_hash) sessions.delete(p_previous_token_hash);
    const others = orderSessions(ticket).filter((session) => session.deviceHash !== p_device_hash);
    if (others.length >= p_device_cap) return [{ outcome: "device_cap", retry_after_seconds: null }];
    sessions.set(p_token_hash, {
      id: randomUUID(),
      ticket,
      deviceHash: p_device_hash,
      createdAt: new Date().toISOString(),
      revoked: false,
    });
    return [{ outcome: "ok", retry_after_seconds: null }];
  },

  get_customer_order: ({ p_token_hash }) => {
    const session = liveSession(p_token_hash);
    if (!session) return [];
    const order = orders.get(session.ticket);
    const [identity] = branchIdentity(ACTIVE_BRANCH_ID);
    return [
      {
        status: order.status,
        version: order.version,
        ticket_number: session.ticket,
        restaurant_name: identity.restaurant_name,
        branch_name: identity.branch_name,
        time_zone: identity.time_zone,
        locale: identity.locale,
        ready_at: order.readyAt,
        ended: TERMINAL.has(order.status),
        session_expires_at: new Date(Date.parse(session.createdAt) + SESSION_TTL_MS).toISOString(),
      },
    ];
  },

  list_customer_devices: ({ p_token_hash }) => {
    const session = liveSession(p_token_hash);
    if (!session) return [];
    return orderSessions(session.ticket).map((other) => ({
      session_id: other.id,
      created_at: other.createdAt,
      is_this_device: other === session,
    }));
  },

  revoke_customer_device: ({ p_token_hash, p_target_session_id }) => {
    const session = liveSession(p_token_hash);
    if (!session) return false;
    const target = orderSessions(session.ticket).find((other) => other.id === p_target_session_id && other !== session);
    if (!target) return false;
    target.revoked = true;
    return true;
  },

  end_customer_session: ({ p_token_hash }) => {
    const session = liveSession(p_token_hash);
    if (!session) return false;
    session.revoked = true;
    return true;
  },

  save_push_subscription: ({ p_token_hash, p_locale }) => {
    const session = liveSession(p_token_hash);
    if (!session || TERMINAL.has(orders.get(session.ticket).status)) return false;
    session.pushLocale = p_locale;
    return true;
  },

  remove_push_subscription: ({ p_token_hash }) => {
    const session = sessions.get(p_token_hash);
    if (!session) return false;
    session.pushLocale = null;
    return true;
  },

  has_push_subscription: ({ p_token_hash }) => Boolean(liveSession(p_token_hash)?.pushLocale),
};

/** Live phones only, like the database: ending a session disables its subscription. */
function pushLocales({ ticket }) {
  return orderSessions(String(ticket)).flatMap((session) => session.pushLocale ?? []);
}

function setStatus({ ticket, status }) {
  const order = orders.get(String(ticket));
  if (!order) return false;
  order.status = status;
  order.version += 1;
  if (status === "ready") order.readyAt = new Date().toISOString();
  return true;
}

function readJson(request) {
  return new Promise((resolve, reject) => {
    let body = "";
    request.on("data", (chunk) => (body += chunk));
    request.on("end", () => {
      try {
        resolve(body === "" ? {} : JSON.parse(body));
      } catch (error) {
        reject(error);
      }
    });
  });
}

function send(response, status, value) {
  response.writeHead(status, { "content-type": "application/json" });
  response.end(JSON.stringify(value));
}

const server = createServer(async (request, response) => {
  const url = new URL(request.url ?? "/", "http://fake");
  if (request.method === "GET" && url.pathname === "/health") return send(response, 200, "ok");
  try {
    if (request.method === "POST" && url.pathname === "/__control/status") {
      return send(response, setStatus(await readJson(request)) ? 200 : 404, null);
    }
    if (request.method === "POST" && url.pathname === "/__control/push") {
      return send(response, 200, pushLocales(await readJson(request)));
    }
    const match = /^\/rest\/v1\/rpc\/([a-z_]+)$/.exec(url.pathname);
    if (request.method === "POST" && match && functions[match[1]]) {
      return send(response, 200, await functions[match[1]](await readJson(request)));
    }
    send(response, 404, { code: "PGRST202", message: "not found" });
  } catch {
    send(response, 400, { code: "22P02", message: "bad request" });
  }
});

server.listen(DATA.port, "127.0.0.1", () => {
  console.log(`fake supabase listening on ${DATA.port}`);
});
