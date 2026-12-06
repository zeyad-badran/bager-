/**
 * The customer server routes for options A and B: `GET /api/order` (polling, ETag/304) and `GET /api/order/stream`
 * (Server-Sent Events). Both take the session token and nothing else: there is no order id in the URL.
 *
 * Module:   spikes/anonymous-realtime (THROWAWAY, never imported by product code)
 * Serves:   FR-09, FR-13, AT-03, AT-04 · ADR-0006 (reads through server routes with a signed, revocable session token;
 *           no endpoint lists or searches orders; unknown, expired and revoked look the same)
 * Protects: every refusal is the same 401 body; the order comes from the session row, never from a client claim; an
 *           open stream ends at token expiry and within RECHECK of revocation.
 */
import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import type { OrderView, SpikeDb } from "./db";
import { verifyJwt } from "./jwt";
import type { OrderHub } from "./order-hub";

export interface CustomerApiOptions {
  db: SpikeDb;
  hub: OrderHub;
  jwtSecret: string;
  /** How often an open stream re-checks its session (revocation latency for option B). */
  recheckMs: number;
  /** SSE comment sent this often so proxies and phones keep the connection open. */
  keepaliveMs?: number;
}

/** Counters for the cost section of the report. */
export interface ApiStats {
  requests: number;
  notModified: number;
  refused: number;
  streamsOpened: number;
  openStreams: number;
  eventsSent: number;
}

const UNAUTHORIZED = JSON.stringify({ error: "unauthorized" });
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const DEFAULT_KEEPALIVE_MS = 15_000;
const MS_PER_SECOND = 1000;
/** Tells EventSource how long to wait before reconnecting after a drop. */
const SSE_RETRY_MS = 3_000;

export function createCustomerApi(options: CustomerApiOptions): { server: Server; stats: ApiStats } {
  const stats: ApiStats = { requests: 0, notModified: 0, refused: 0, streamsOpened: 0, openStreams: 0, eventsSent: 0 };

  /** Token → active session's order, or null. Signature, expiry, session existence and revocation all fold into null. */
  async function authorize(req: IncomingMessage): Promise<{ order: OrderView; sessionId: string; exp: number } | null> {
    const header = req.headers.authorization ?? "";
    const token = header.startsWith("Bearer ") ? header.slice("Bearer ".length) : "";
    const verified = verifyJwt(token, options.jwtSecret);
    if (!verified.ok || typeof verified.claims.sid !== "string" || !UUID.test(verified.claims.sid)) return null;
    const order = await options.db.orderForSession(verified.claims.sid);
    return order ? { order, sessionId: verified.claims.sid, exp: verified.claims.exp } : null;
  }

  function refuse(res: ServerResponse): void {
    stats.refused += 1;
    res.writeHead(401, { "Content-Type": "application/json", "Cache-Control": "no-store" });
    res.end(UNAUTHORIZED);
  }

  async function poll(req: IncomingMessage, res: ServerResponse): Promise<void> {
    const auth = await authorize(req);
    if (!auth) return refuse(res);
    const etag = `"v${auth.order.version}"`;
    if (req.headers["if-none-match"] === etag) {
      stats.notModified += 1;
      res.writeHead(304, { ETag: etag, "Cache-Control": "private, no-cache" });
      return void res.end();
    }
    res.writeHead(200, { "Content-Type": "application/json", ETag: etag, "Cache-Control": "private, no-cache" });
    res.end(JSON.stringify(auth.order));
  }

  async function stream(req: IncomingMessage, res: ServerResponse): Promise<void> {
    const auth = await authorize(req);
    if (!auth) return refuse(res);
    const { order, sessionId } = auth;
    stats.streamsOpened += 1;
    stats.openStreams += 1;
    const send = (view: OrderView) => {
      stats.eventsSent += 1;
      res.write(`event: order\nid: ${view.version}\ndata: ${JSON.stringify(view)}\n\n`);
    };
    let ended = false;
    const timers: ReturnType<typeof setTimeout>[] = [];
    let unsubscribe: () => void = () => undefined;
    const end = (reason: string) => {
      if (ended) return;
      ended = true;
      timers.forEach((t) => clearTimeout(t));
      unsubscribe();
      stats.openStreams -= 1;
      res.end(`event: bye\ndata: ${reason}\n\n`);
    };
    req.on("close", () => end("client gone"));

    res.writeHead(200, { "Content-Type": "text/event-stream", "Cache-Control": "no-store", Connection: "keep-alive" });
    res.write(`retry: ${SSE_RETRY_MS}\n\n`);
    // Subscribe BEFORE sending the current state, so a change in between is not lost (it may arrive twice; versions dedupe).
    unsubscribe = await options.hub.subscribe(order.id, (message) => {
      const version = Number(message.payload.version);
      send({ id: order.id, ticket: order.ticket, status: String(message.payload.status), version });
    });
    if (ended) return unsubscribe();
    send(order);

    // SECURITY: expiry is exact; revocation is noticed at the next re-check.
    timers.push(setTimeout(() => end("expired"), Math.max(0, auth.exp * MS_PER_SECOND - Date.now())));
    const recheck = setInterval(async () => {
      const still = await options.db.orderForSession(sessionId).catch(() => null);
      if (!still) end("revoked");
    }, options.recheckMs);
    const keepalive = setInterval(() => res.write(": keep-alive\n\n"), options.keepaliveMs ?? DEFAULT_KEEPALIVE_MS);
    timers.push(recheck as unknown as ReturnType<typeof setTimeout>, keepalive as unknown as ReturnType<typeof setTimeout>);
  }

  const server = createServer((req, res) => {
    stats.requests += 1;
    const path = new URL(req.url ?? "/", "http://localhost").pathname;
    const handler = req.method === "GET" && path === "/api/order" ? poll : req.method === "GET" && path === "/api/order/stream" ? stream : null;
    if (!handler) {
      res.writeHead(404, { "Content-Type": "application/json" });
      return void res.end(JSON.stringify({ error: "not found" }));
    }
    handler(req, res).catch((error: unknown) => {
      console.error(`customer api: ${error instanceof Error ? error.message : String(error)}`);
      if (!res.headersSent) refuse(res);
      else res.end();
    });
  });
  return { server, stats };
}
