/**
 * Tests for the customer route handlers: cookies, Origin and content-type checks, no-store,
 * identical refusals, ETag/304, and that no listing endpoint exists.
 *
 * Module:   claims
 * Serves:   FR-08, FR-09, FR-13, AT-03, AT-04 · ADR-0006 (no listing, identical failures, signed
 *           revocable session) · ADR-0007 §1 (ETag/304) · slice 03 item 4
 */
import assert from "node:assert/strict";
import { readdirSync, statSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, it } from "vitest";
import type { ClaimAnswer, ClaimService } from "./claim-service";
import { DEVICE_COOKIE, SESSION_COOKIE, createCustomerRoutes } from "./customer-routes";
import { BRANCH_COOKIE } from "./install-manifest";
import { CUSTOMER_SETTINGS } from "./settings";
import { createRandomToken, isWellFormedToken } from "./tokens";

const ORIGIN = "http://localhost:3000";
const BRANCH_ID = "20000000-0000-4000-8000-000000000001";
const TOKEN = createRandomToken();
const DEVICE = createRandomToken();
const ORDER_BODY = {
  status: "preparing" as const,
  ticketNumber: "42",
  restaurantName: "Alpha Burgers",
  branchName: "Alpha Downtown",
  readyAt: null,
  timeZone: "Asia/Amman",
  locale: "ar",
  ended: false,
  pollAfterMs: CUSTOMER_SETTINGS.pollIntervalMs,
};

interface FakeServiceOptions {
  claim?: ClaimAnswer;
  orderLive?: boolean;
  revoked?: boolean;
  throws?: boolean;
}

function fakeService(options: FakeServiceOptions = {}) {
  const calls: { method: string; args: unknown[] }[] = [];
  const run = async <T>(method: string, args: unknown[], value: T): Promise<T> => {
    calls.push({ method, args });
    if (options.throws) throw new Error("database down");
    return value;
  };
  // Like the real service: a missing or malformed token never resolves.
  const isLive = (token: unknown) => options.orderLive !== false && isWellFormedToken(token);
  const service: ClaimService = {
    getBranchIdentity: (...args) => run("getBranchIdentity", args, null),
    claim: (...args) => run("claim", args, options.claim ?? { kind: "ok", sessionToken: TOKEN }),
    readOrder: (...args) =>
      run("readOrder", args, isLive(args[0]) ? { body: ORDER_BODY, etag: '"2-preparing-0"' } : null),
    listDevices: (...args) =>
      run("listDevices", args, isLive(args[0]) ? [{ id: "s1", createdAt: "t", isThisDevice: true }] : null),
    revokeDevice: (...args) => run("revokeDevice", args, options.revoked ?? true),
    leave: (...args) => run("leave", args, undefined),
  };
  return { service, calls, routes: createCustomerRoutes(() => service) };
}

function post(pathName: string, init: { body?: string; headers?: Record<string, string>; url?: string } = {}) {
  return new Request(init.url ?? `${ORIGIN}${pathName}`, {
    method: "POST",
    headers: { host: "localhost:3000", origin: ORIGIN, "content-type": "application/json", ...init.headers },
    body: init.body ?? "{}",
  });
}

function get(pathName: string, headers: Record<string, string> = {}) {
  return new Request(`${ORIGIN}${pathName}`, { headers: { host: "localhost:3000", ...headers } });
}

const claimBody = JSON.stringify({ branchId: BRANCH_ID, ticketNumber: "42" });
const withCookies = (cookies: Record<string, string>) => ({
  cookie: Object.entries(cookies).map(([k, v]) => `${k}=${v}`).join("; "),
});

/** Status, body and every header, for byte-identical comparisons. */
async function snapshot(response: Response) {
  return { status: response.status, body: await response.text(), headers: [...response.headers.entries()] };
}

function setCookies(response: Response): string[] {
  return response.headers.getSetCookie();
}

describe("FR-08 POST /api/customer/claim", () => {
  it("a successful claim sets an HttpOnly, SameSite=Lax session cookie with Max-Age = session TTL", async () => {
    const { routes } = fakeService();
    const response = await routes.claim(post("/api/customer/claim", { body: claimBody, headers: withCookies({ [DEVICE_COOKIE]: DEVICE }) }));
    assert.equal(response.status, 200);
    assert.deepEqual(await response.json(), { ok: true });
    const [session] = setCookies(response);
    assert.equal(
      session,
      `${SESSION_COOKIE}=${TOKEN}; Path=/; Max-Age=${CUSTOMER_SETTINGS.sessionTtlMs / 1000}; HttpOnly; SameSite=Lax`,
    );
  });

  it("ADR-0007 §6 a successful claim remembers the branch for the Home Screen app, only while push is configured", async () => {
    const push = (isConfigured: boolean) => ({
      isConfigured: () => isConfigured,
      state: async () => ({ configured: false, subscribed: false }) as const,
    });
    const branchCookie = async (options: FakeServiceOptions, isConfigured: boolean) => {
      const routes = createCustomerRoutes(() => fakeService(options).service, CUSTOMER_SETTINGS, () => push(isConfigured));
      const response = await routes.claim(post("/api/customer/claim", { body: claimBody }));
      return setCookies(response).find((cookie) => cookie.startsWith(`${BRANCH_COOKIE}=`));
    };
    assert.equal(
      await branchCookie({}, true),
      `${BRANCH_COOKIE}=${BRANCH_ID}; Path=/; Max-Age=${CUSTOMER_SETTINGS.sessionTtlMs / 1000}; HttpOnly; SameSite=Lax`,
    );
    assert.equal(await branchCookie({}, false), undefined);
    // AT-03: a refused claim sets nothing that depends on the branch.
    assert.equal(await branchCookie({ claim: { kind: "failed" } }, true), undefined);
  });

  it("cookies are Secure on https (and not on local http, checked above)", async () => {
    const { routes } = fakeService();
    const response = await routes.claim(
      post("/api/customer/claim", {
        body: claimBody,
        url: "https://pager.example/api/customer/claim",
        headers: { host: "pager.example", origin: "https://pager.example" },
      }),
    );
    assert.ok(setCookies(response).every((cookie) => cookie.endsWith("; Secure")));
  });

  it("a browser without a device cookie gets a random, long-lived, HttpOnly one (rate-limit key only)", async () => {
    const { routes, calls } = fakeService();
    const response = await routes.claim(post("/api/customer/claim", { body: claimBody }));
    const device = setCookies(response).find((cookie) => cookie.startsWith(`${DEVICE_COOKIE}=`));
    assert.match(device ?? "", new RegExp(`^${DEVICE_COOKIE}=[A-Za-z0-9_-]{43}; Path=/; Max-Age=34560000; HttpOnly; SameSite=Lax$`));
    const request = calls[0]?.args[0] as { deviceId: string };
    assert.ok(device?.startsWith(`${DEVICE_COOKIE}=${request.deviceId};`));
  });

  it("an existing device cookie is reused and not set again", async () => {
    const { routes, calls } = fakeService();
    const response = await routes.claim(post("/api/customer/claim", { body: claimBody, headers: withCookies({ [DEVICE_COOKIE]: DEVICE }) }));
    assert.equal((calls[0]?.args[0] as { deviceId: string }).deviceId, DEVICE);
    assert.equal(setCookies(response).some((cookie) => cookie.startsWith(`${DEVICE_COOKIE}=`)), false);
  });

  it("passes the current session cookie (to replace it) and the caller's IP to the service", async () => {
    const { routes, calls } = fakeService();
    await routes.claim(
      post("/api/customer/claim", {
        body: claimBody,
        headers: { ...withCookies({ [SESSION_COOKIE]: TOKEN, [DEVICE_COOKIE]: DEVICE }), "x-forwarded-for": "203.0.113.5" },
      }),
    );
    assert.deepEqual(calls[0]?.args[0], {
      branchId: BRANCH_ID,
      ticketNumber: "42",
      deviceId: DEVICE,
      clientIp: "203.0.113.5",
      currentSessionToken: TOKEN,
    });
  });

  it("AT-03 every failed claim is byte-identical (status, body and headers)", async () => {
    const answers = [];
    for (const body of [claimBody, JSON.stringify({ branchId: "x", ticketNumber: "" }), "not json", "{}"]) {
      const { routes } = fakeService({ claim: { kind: "failed" } });
      answers.push(await snapshot(await routes.claim(post("/api/customer/claim", { body, headers: withCookies({ [DEVICE_COOKIE]: DEVICE }) }))));
    }
    assert.equal(answers[0]?.status, 400);
    assert.equal(answers[0]?.body, '{"error":"CLAIM_FAILED"}');
    for (const answer of answers) assert.deepEqual(answer, answers[0]);
  });

  it("malformed or oversized bodies reach the service as an invalid claim (so they are padded like any failure)", async () => {
    for (const body of ["not json", "[]", JSON.stringify({ ticketNumber: "x".repeat(5_000) })]) {
      const { routes, calls } = fakeService({ claim: { kind: "failed" } });
      await routes.claim(post("/api/customer/claim", { body }));
      const request = calls[0]?.args[0] as { branchId: unknown; ticketNumber: unknown };
      assert.equal(calls[0]?.method, "claim");
      assert.deepEqual([request.branchId, request.ticketNumber], [undefined, undefined]);
    }
  });

  it("AT-03 a rate-limit refusal is HTTP 429 with Retry-After", async () => {
    const { routes } = fakeService({ claim: { kind: "rate_limited", retryAfterSeconds: 540 } });
    const response = await routes.claim(post("/api/customer/claim", { body: claimBody }));
    assert.equal(response.status, 429);
    assert.equal(response.headers.get("retry-after"), "540");
    assert.deepEqual(await response.json(), { error: "RATE_LIMITED" });
  });

  it("AT-04 the device cap is HTTP 409 DEVICE_LIMIT and sets no session", async () => {
    const { routes } = fakeService({ claim: { kind: "device_cap" } });
    const response = await routes.claim(post("/api/customer/claim", { body: claimBody, headers: withCookies({ [DEVICE_COOKIE]: DEVICE }) }));
    assert.equal(response.status, 409);
    assert.deepEqual(await response.json(), { error: "DEVICE_LIMIT" });
    assert.deepEqual(setCookies(response), []);
  });
});

describe("state-changing routes: Origin and content-type checks", () => {
  const routesUnderTest = (routes: ReturnType<typeof createCustomerRoutes>) =>
    [
      ["claim", (r: Request) => routes.claim(r)],
      ["revoke", (r: Request) => routes.revokeDevice(r, "40000000-0000-4000-8000-000000000001")],
      ["leave", (r: Request) => routes.leave(r)],
    ] as const;

  it("refuse a missing Origin (403) without calling the service", async () => {
    const { routes, calls } = fakeService();
    for (const [name, handler] of routesUnderTest(routes)) {
      const response = await handler(post("/x", { headers: { origin: "" } }));
      assert.equal(response.status, 403, name);
    }
    assert.equal(calls.length, 0);
  });

  it("refuse a cross-site Origin (403)", async () => {
    const { routes, calls } = fakeService();
    for (const [name, handler] of routesUnderTest(routes)) {
      const response = await handler(post("/x", { headers: { origin: "https://evil.example" } }));
      assert.equal(response.status, 403, name);
      assert.deepEqual(await response.json(), { error: "FORBIDDEN" });
    }
    assert.equal(calls.length, 0);
  });

  it("refuse a non-JSON content type (415), which a plain HTML form could send cross-site", async () => {
    const { routes, calls } = fakeService();
    for (const [name, handler] of routesUnderTest(routes)) {
      for (const type of ["text/plain", "application/x-www-form-urlencoded", "multipart/form-data"]) {
        const response = await handler(post("/x", { headers: { "content-type": type } }));
        assert.equal(response.status, 415, `${name} ${type}`);
      }
    }
    assert.equal(calls.length, 0);
  });

  it("accept application/json with a charset", async () => {
    const { routes } = fakeService();
    const response = await routes.claim(post("/api/customer/claim", { body: claimBody, headers: { "content-type": "application/json; charset=utf-8" } }));
    assert.equal(response.status, 200);
  });
});

describe("FR-13 GET /api/customer/order", () => {
  it("returns only the customer's own order, with an ETag", async () => {
    const { routes } = fakeService();
    const response = await routes.order(get("/api/customer/order", withCookies({ [SESSION_COOKIE]: TOKEN })));
    assert.equal(response.status, 200);
    assert.equal(response.headers.get("etag"), '"2-preparing-0-p00"');
    assert.deepEqual(await response.json(), { ...ORDER_BODY, push: { configured: false, subscribed: false } });
  });

  it("answers 304 with no body when If-None-Match matches", async () => {
    const { routes } = fakeService();
    const response = await routes.order(
      get("/api/customer/order", { ...withCookies({ [SESSION_COOKIE]: TOKEN }), "if-none-match": '"2-preparing-0-p00"' }),
    );
    assert.equal(response.status, 304);
    assert.equal(await response.text(), "");
    assert.equal(response.headers.get("etag"), '"2-preparing-0-p00"');
  });

  it("refusals are byte-identical: no cookie, malformed cookie, revoked or expired session", async () => {
    const answers = [
      await snapshot(await fakeService().routes.order(get("/api/customer/order"))),
      await snapshot(await fakeService().routes.order(get("/api/customer/order", withCookies({ [SESSION_COOKIE]: "bad" })))),
      await snapshot(
        await fakeService({ orderLive: false }).routes.order(get("/api/customer/order", withCookies({ [SESSION_COOKIE]: TOKEN }))),
      ),
    ];
    assert.equal(answers[0]?.status, 401);
    assert.equal(answers[0]?.body, '{"error":"UNAUTHORIZED"}');
    for (const answer of answers) assert.deepEqual(answer, answers[0]);
  });

  it("a refusal clears the session cookie", async () => {
    const response = await fakeService({ orderLive: false }).routes.order(get("/api/customer/order", withCookies({ [SESSION_COOKIE]: TOKEN })));
    assert.deepEqual(setCookies(response), [`${SESSION_COOKIE}=; Path=/; Max-Age=0; HttpOnly; SameSite=Lax`]);
  });
});

describe("FR-09 devices and leave", () => {
  it("GET /devices lists the caller's own order's phones", async () => {
    const response = await fakeService().routes.devices(get("/api/customer/devices", withCookies({ [SESSION_COOKIE]: TOKEN })));
    assert.deepEqual(await response.json(), { devices: [{ id: "s1", createdAt: "t", isThisDevice: true }] });
  });

  it("GET /devices refuses like /order when the session is gone", async () => {
    const response = await fakeService({ orderLive: false }).routes.devices(get("/api/customer/devices"));
    assert.equal(response.status, 401);
    assert.equal(await response.text(), '{"error":"UNAUTHORIZED"}');
  });

  it("POST /devices/:id/revoke: 200 when removed, 404 (one answer) otherwise", async () => {
    const ok = await fakeService({ revoked: true }).routes.revokeDevice(post("/r", { headers: withCookies({ [SESSION_COOKIE]: TOKEN }) }), "id");
    const refused = await fakeService({ revoked: false }).routes.revokeDevice(post("/r", { headers: withCookies({ [SESSION_COOKIE]: TOKEN }) }), "id");
    assert.deepEqual([ok.status, await ok.json()], [200, { revoked: true }]);
    assert.deepEqual([refused.status, await refused.json()], [404, { error: "NOT_FOUND" }]);
  });

  it("POST /leave ends the session and clears the cookie, also without a session", async () => {
    for (const headers of [withCookies({ [SESSION_COOKIE]: TOKEN }), {}]) {
      const response = await fakeService().routes.leave(post("/api/customer/leave", { headers }));
      assert.equal(response.status, 200);
      assert.deepEqual(setCookies(response), [`${SESSION_COOKIE}=; Path=/; Max-Age=0; HttpOnly; SameSite=Lax`]);
    }
  });
});

describe("every answer is Cache-Control: no-store", () => {
  it("success, refusal, 304, 403, 415, 429 and 503", async () => {
    const responses = [
      await fakeService().routes.claim(post("/c", { body: claimBody })),
      await fakeService({ claim: { kind: "rate_limited", retryAfterSeconds: 1 } }).routes.claim(post("/c", { body: claimBody })),
      await fakeService().routes.order(get("/o")),
      await fakeService().routes.order(get("/o", { ...withCookies({ [SESSION_COOKIE]: TOKEN }), "if-none-match": '"2-preparing-0-p00"' })),
      await fakeService().routes.leave(post("/l", { headers: { origin: "https://evil.example" } })),
      await fakeService().routes.leave(post("/l", { headers: { "content-type": "text/plain" } })),
      await fakeService({ throws: true }).routes.devices(get("/d", withCookies({ [SESSION_COOKIE]: TOKEN }))),
    ];
    for (const response of responses) assert.equal(response.headers.get("cache-control"), "no-store", String(response.status));
  });

  it("a database failure is a generic 503 that leaks no detail", async () => {
    const response = await fakeService({ throws: true }).routes.order(get("/o", withCookies({ [SESSION_COOKIE]: TOKEN })));
    assert.equal(response.status, 503);
    assert.equal(await response.text(), '{"error":"UNAVAILABLE"}');
  });
});

describe("ADR-0006 no endpoint lists, searches or counts orders", () => {
  const customerApi = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../app/api/customer");

  function routeFiles(dir: string): string[] {
    return readdirSync(dir).flatMap((name) => {
      const full = path.join(dir, name);
      if (statSync(full).isDirectory()) return routeFiles(full);
      return name === "route.ts" ? [path.relative(customerApi, full).split(path.sep).join("/")] : [];
    });
  }

  // Slice 06a adds the two push routes. Neither lists, searches or counts orders: both act on the caller's own session only.
  it("the customer API has exactly the routes of the specs (five from slice 03, two push routes from slice 06a)", () => {
    assert.deepEqual(routeFiles(customerApi).sort(), [
      "claim/route.ts",
      "devices/[sessionId]/revoke/route.ts",
      "devices/route.ts",
      "leave/route.ts",
      "order/route.ts",
      "push/subscribe/route.ts",
      "push/unsubscribe/route.ts",
    ]);
  });
});
