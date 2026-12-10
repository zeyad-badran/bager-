/**
 * Tests for POST /api/customer/push/subscribe and /unsubscribe: session cookie, Origin, content type, body limit,
 * strict validation, identical refusals, no-store.
 *
 * Module:   claims
 * Serves:   FR-12, AT-08, AT-11 · ADR-0006 (identical failures) · slice 06a item 3
 */
import { describe, expect, it } from "vitest";
import { SESSION_COOKIE } from "./customer-routes";
import { createPushRoutes } from "./push-routes";
import type { PushService, PushSubscriptionInput } from "./push-service";
import { CUSTOMER_SETTINGS } from "./settings";
import { createRandomToken } from "./tokens";

const ORIGIN = "http://localhost:3000";
const TOKEN = createRandomToken();
const SUBSCRIPTION = {
  endpoint: "https://fcm.googleapis.com/fcm/send/abc",
  expirationTime: null,
  keys: { p256dh: `B${"x".repeat(86)}`, auth: "a".repeat(22) },
};
const VALID_BODY = JSON.stringify({ subscription: SUBSCRIPTION, locale: "en" });

function fakePush(options: { save?: boolean; remove?: boolean; configured?: boolean; throws?: boolean } = {}) {
  const calls: { method: string; args: unknown[] }[] = [];
  const run = async <T>(method: string, args: unknown[], value: T): Promise<T> => {
    calls.push({ method, args });
    if (options.throws) throw new Error("database down");
    return value;
  };
  const service: PushService = {
    isConfigured: () => options.configured ?? true,
    state: (...args) => run("state", args, { configured: false as const, subscribed: false as const }),
    subscribe: (token: string | null, input: PushSubscriptionInput) => run("subscribe", [token, input], options.save ?? true),
    unsubscribe: (...args) => run("unsubscribe", args, options.remove ?? true),
  };
  return { calls, routes: createPushRoutes(() => service, CUSTOMER_SETTINGS) };
}

function post(body: string, headers: Record<string, string> = {}, cookie: string | null = TOKEN) {
  return new Request(`${ORIGIN}/api/customer/push/subscribe`, {
    method: "POST",
    headers: {
      host: "localhost:3000",
      origin: ORIGIN,
      "content-type": "application/json",
      ...(cookie === null ? {} : { cookie: `${SESSION_COOKIE}=${cookie}` }),
      ...headers,
    },
    body,
  });
}

async function snapshot(response: Response) {
  return { status: response.status, body: await response.text(), cacheControl: response.headers.get("cache-control") };
}

describe("FR-12 POST /api/customer/push/subscribe", () => {
  it("subscribes a phone with a valid body and a session cookie", async () => {
    const { routes, calls } = fakePush();
    const response = await routes.subscribe(post(VALID_BODY));
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ subscribed: true });
    expect(response.headers.get("cache-control")).toBe("no-store");
    expect(calls).toEqual([
      { method: "subscribe", args: [TOKEN, { endpoint: SUBSCRIPTION.endpoint, p256dh: SUBSCRIPTION.keys.p256dh, auth: SUBSCRIPTION.keys.auth, locale: "en" }] },
    ]);
  });

  it("AT-11 every 'not yours' case answers the same 401: no cookie, malformed cookie, ended session, closed or unknown order", async () => {
    const noCookie = await snapshot(await fakePush().routes.subscribe(post(VALID_BODY, {}, null)));
    const badCookie = await snapshot(await fakePush().routes.subscribe(post(VALID_BODY, {}, "bad")));
    const refused = await snapshot(await fakePush({ save: false }).routes.subscribe(post(VALID_BODY)));
    expect(noCookie.status).toBe(401);
    expect(badCookie).toEqual(noCookie);
    expect(refused).toEqual(noCookie);
    expect(noCookie.body).toBe(JSON.stringify({ error: "UNAUTHORIZED" }));
  });

  it("a push refusal never clears the session cookie (the order page owns that, and the grace period must survive)", async () => {
    const refused = await fakePush({ save: false }).routes.subscribe(post(VALID_BODY));
    const unknown = await fakePush({ remove: false }).routes.unsubscribe(post("{}"));
    expect(refused.status).toBe(401);
    expect(unknown.status).toBe(401);
    expect(refused.headers.get("set-cookie")).toBeNull();
    expect(unknown.headers.get("set-cookie")).toBeNull();
  });

  it("refuses a cross-site or missing Origin (403) and a non-JSON body (415) without calling the service", async () => {
    const { routes, calls } = fakePush();
    expect((await routes.subscribe(post(VALID_BODY, { origin: "https://evil.example" }))).status).toBe(403);
    expect((await routes.subscribe(post(VALID_BODY, { origin: "" }))).status).toBe(403);
    expect((await routes.subscribe(post(VALID_BODY, { "content-type": "text/plain" }))).status).toBe(415);
    expect(calls).toEqual([]);
  });

  it.each([
    ["an off-allowlist endpoint", JSON.stringify({ subscription: { ...SUBSCRIPTION, endpoint: "https://evil.test/x" }, locale: "en" })],
    ["a short key", JSON.stringify({ subscription: { ...SUBSCRIPTION, keys: { p256dh: "B1", auth: "a" } }, locale: "en" })],
    ["an unknown locale", JSON.stringify({ subscription: SUBSCRIPTION, locale: "xx" })],
    ["broken JSON", "{"],
  ])("refuses %s with 400 and does not call the service", async (_label, body) => {
    const { routes, calls } = fakePush();
    const response = await routes.subscribe(post(body));
    expect(response.status).toBe(400);
    expect(await response.json()).toEqual({ error: "INVALID_SUBSCRIPTION" });
    expect(calls).toEqual([]);
  });

  it("refuses a body over the size limit (413) without reading it into the service", async () => {
    const { routes, calls } = fakePush();
    const big = JSON.stringify({ subscription: SUBSCRIPTION, locale: "en", pad: "x".repeat(CUSTOMER_SETTINGS.pushBodyMaxBytes) });
    expect((await routes.subscribe(post(big))).status).toBe(413);
    expect(calls).toEqual([]);
  });

  it("answers 503 when push is not configured on this server", async () => {
    const { routes, calls } = fakePush({ configured: false });
    const response = await routes.subscribe(post(VALID_BODY));
    expect(response.status).toBe(503);
    expect(await response.json()).toEqual({ error: "PUSH_NOT_CONFIGURED" });
    expect(calls).toEqual([]);
  });

  it("a database error answers a no-store 503 with no detail", async () => {
    const response = await fakePush({ throws: true }).routes.subscribe(post(VALID_BODY));
    expect(await snapshot(response)).toEqual({ status: 503, body: JSON.stringify({ error: "UNAVAILABLE" }), cacheControl: "no-store" });
  });
});

describe("FR-12 / AT-08 POST /api/customer/push/unsubscribe", () => {
  it("turns notifications off for this phone", async () => {
    const { routes, calls } = fakePush();
    const response = await routes.unsubscribe(post("{}"));
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ subscribed: false });
    expect(calls).toEqual([{ method: "unsubscribe", args: [TOKEN] }]);
  });

  it("an unknown session and a missing cookie get the same 401", async () => {
    const missing = await snapshot(await fakePush().routes.unsubscribe(post("{}", {}, null)));
    const unknown = await snapshot(await fakePush({ remove: false }).routes.unsubscribe(post("{}")));
    expect(missing.status).toBe(401);
    expect(unknown).toEqual(missing);
  });

  it("checks Origin and content type like every state-changing customer route", async () => {
    const { routes, calls } = fakePush();
    expect((await routes.unsubscribe(post("{}", { origin: "https://evil.example" }))).status).toBe(403);
    expect((await routes.unsubscribe(post("{}", { "content-type": "text/plain" }))).status).toBe(415);
    expect(calls).toEqual([]);
  });
});
