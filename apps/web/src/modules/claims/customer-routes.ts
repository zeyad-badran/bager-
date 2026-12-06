/**
 * Customer route handlers (thin): parse the request, check Origin and content type, read cookies,
 * call the claim service, and build JSON answers. Web-standard Request/Response only, so they run
 * under Next.js route files and in unit tests alike.
 *
 * Module:   claims
 * Serves:   FR-08, FR-09, FR-13, AT-03, AT-04 · ADR-0006 (identical failures, no listing, signed
 *           revocable session in a cookie), ADR-0007 §1 (ETag/304) · slice 03 item 4
 * Protects: every answer is `Cache-Control: no-store`; refusals are byte-identical; cookies are
 *           HttpOnly and SameSite=Lax; state-changing routes refuse cross-site requests.
 */
import type { ClaimAnswer, ClaimService } from "./claim-service";
import { clientIpFromHeaders } from "./client-ip";
import { CUSTOMER_SETTINGS, type CustomerSettings } from "./settings";
import { createRandomToken, isWellFormedToken } from "./tokens";

/** The customer's session token (HttpOnly; JavaScript on the page never sees it). */
export const SESSION_COOKIE = "bager_session";
/** A random id used ONLY as a rate-limit key (ADR-0006 "rate-limit by device"). */
export const DEVICE_COOKIE = "bager_device";

/** A claim body is two short fields; anything bigger is not a claim. */
const CLAIM_BODY_MAX_BYTES = 1_024;
const MS_PER_SECOND = 1_000;

type JsonBody = Readonly<Record<string, unknown>>;

/** Answers whose bytes must not differ between refusal reasons. */
const UNAUTHORIZED: JsonBody = { error: "UNAUTHORIZED" };
const CLAIM_FAILED: JsonBody = { error: "CLAIM_FAILED" };

interface CookieOptions {
  readonly maxAgeSeconds: number;
  readonly secure: boolean;
}

/** `Set-Cookie` value with the flags the spec requires (HttpOnly, SameSite=Lax, Path=/, Secure on https). */
function serializeCookie(name: string, value: string, { maxAgeSeconds, secure }: CookieOptions): string {
  const parts = [`${name}=${value}`, "Path=/", `Max-Age=${maxAgeSeconds}`, "HttpOnly", "SameSite=Lax"];
  if (secure) parts.push("Secure");
  return parts.join("; ");
}

function readCookie(request: Request, name: string): string | null {
  for (const part of request.headers.get("cookie")?.split(";") ?? []) {
    const separator = part.indexOf("=");
    if (separator !== -1 && part.slice(0, separator).trim() === name) return part.slice(separator + 1).trim();
  }
  return null;
}

/**
 * Secure cookies on https. Local http (laptop, phones on the LAN) gets no Secure flag, or the browser
 * would drop the cookie. x-forwarded-proto covers a TLS-terminating proxy (ADR-0003, Proposed).
 */
function isSecureRequest(request: Request): boolean {
  return new URL(request.url).protocol === "https:" || request.headers.get("x-forwarded-proto") === "https";
}

/** SECURITY (CSRF): the Origin header must name this host. Browsers always send it on a cross-site POST. */
function isSameOrigin(request: Request): boolean {
  const origin = request.headers.get("origin");
  if (!origin) return false;
  const host = request.headers.get("host") ?? new URL(request.url).host;
  try {
    return new URL(origin).host === host;
  } catch {
    return false;
  }
}

/** SECURITY (CSRF): only JSON; an HTML form cannot send application/json cross-site without a preflight. */
function isJson(request: Request): boolean {
  return request.headers.get("content-type")?.split(";")[0]?.trim().toLowerCase() === "application/json";
}

function json(status: number, body: JsonBody | null, headers: Record<string, string> = {}, cookies: string[] = []): Response {
  const responseHeaders = new Headers({ "cache-control": "no-store", ...headers });
  if (body !== null) responseHeaders.set("content-type", "application/json; charset=utf-8");
  for (const cookie of cookies) responseHeaders.append("set-cookie", cookie);
  return new Response(body === null ? null : JSON.stringify(body), { status, headers: responseHeaders });
}

/** Read `{ branchId, ticketNumber }`; anything else becomes undefined fields (the service then fails it). */
async function readClaimBody(request: Request): Promise<{ branchId: unknown; ticketNumber: unknown }> {
  const empty = { branchId: undefined, ticketNumber: undefined };
  const text = await request.text().catch(() => "");
  if (Buffer.byteLength(text, "utf8") > CLAIM_BODY_MAX_BYTES) return empty;
  try {
    const parsed: unknown = JSON.parse(text);
    if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) return empty;
    const record = parsed as Record<string, unknown>;
    return { branchId: record.branchId, ticketNumber: record.ticketNumber };
  } catch {
    return empty;
  }
}

/** Log an unexpected failure with the route name and error class only: never a token or request data. */
function logFailure(route: string, error: unknown): void {
  console.error(JSON.stringify({ event: "customer_route_failed", route, error: error instanceof Error ? error.name : "unknown" }));
}

/** The five customer route handlers. */
export interface CustomerRoutes {
  claim(request: Request): Promise<Response>;
  order(request: Request): Promise<Response>;
  devices(request: Request): Promise<Response>;
  revokeDevice(request: Request, sessionId: string): Promise<Response>;
  leave(request: Request): Promise<Response>;
}

/**
 * Build the handlers. `getService` is called per request, so a missing server key or database
 * setting surfaces as a 503 on that request (fail closed) instead of breaking the build.
 */
export function createCustomerRoutes(
  getService: () => ClaimService,
  settings: CustomerSettings = CUSTOMER_SETTINGS,
): CustomerRoutes {
  const sessionCookieMaxAge = settings.sessionTtlMs / MS_PER_SECOND;
  const clearSession = (request: Request) =>
    serializeCookie(SESSION_COOKIE, "", { maxAgeSeconds: 0, secure: isSecureRequest(request) });
  const unauthorized = (request: Request) => json(401, UNAUTHORIZED, {}, [clearSession(request)]);

  /** Wrap a handler: no-store 503 on any unexpected error. */
  const guarded =
    (route: string, handler: (request: Request) => Promise<Response>) =>
    async (request: Request): Promise<Response> => {
      try {
        return await handler(request);
      } catch (error) {
        logFailure(route, error);
        return json(503, { error: "UNAVAILABLE" });
      }
    };

  /** Origin + content-type gate for state-changing routes. */
  const stateChanging =
    (route: string, handler: (request: Request) => Promise<Response>) => (request: Request) => {
      if (!isSameOrigin(request)) return Promise.resolve(json(403, { error: "FORBIDDEN" }));
      if (!isJson(request)) return Promise.resolve(json(415, { error: "UNSUPPORTED_MEDIA_TYPE" }));
      return guarded(route, handler)(request);
    };

  function claimResponse(request: Request, answer: ClaimAnswer, newDeviceCookie: string | null): Response {
    const secure = isSecureRequest(request);
    const cookies = newDeviceCookie === null ? [] : [newDeviceCookie];
    switch (answer.kind) {
      case "ok":
        cookies.unshift(serializeCookie(SESSION_COOKIE, answer.sessionToken, { maxAgeSeconds: sessionCookieMaxAge, secure }));
        return json(200, { ok: true }, {}, cookies);
      case "rate_limited":
        return json(429, { error: "RATE_LIMITED" }, { "retry-after": String(answer.retryAfterSeconds) }, cookies);
      case "device_cap":
        return json(409, { error: "DEVICE_LIMIT" }, {}, cookies);
      default:
        return json(400, CLAIM_FAILED, {}, cookies);
    }
  }

  return {
    claim: stateChanging("claim", async (request) => {
      const existingDevice = readCookie(request, DEVICE_COOKIE);
      const deviceId = isWellFormedToken(existingDevice) ? existingDevice : createRandomToken();
      const newDeviceCookie =
        deviceId === existingDevice
          ? null
          : serializeCookie(DEVICE_COOKIE, deviceId, {
              maxAgeSeconds: settings.deviceCookieMaxAgeMs / MS_PER_SECOND,
              secure: isSecureRequest(request),
            });
      const body = await readClaimBody(request);
      const answer = await getService().claim({
        branchId: body.branchId,
        ticketNumber: body.ticketNumber,
        deviceId,
        clientIp: clientIpFromHeaders(request.headers),
        currentSessionToken: readCookie(request, SESSION_COOKIE),
      });
      return claimResponse(request, answer, newDeviceCookie);
    }),

    order: guarded("order", async (request) => {
      const result = await getService().readOrder(readCookie(request, SESSION_COOKIE));
      if (result === null) return unauthorized(request);
      if (request.headers.get("if-none-match") === result.etag) return json(304, null, { etag: result.etag });
      return json(200, { ...result.body }, { etag: result.etag });
    }),

    devices: guarded("devices", async (request) => {
      const devices = await getService().listDevices(readCookie(request, SESSION_COOKIE));
      return devices === null ? unauthorized(request) : json(200, { devices });
    }),

    revokeDevice: (request, sessionId) =>
      stateChanging("revoke", async () => {
        const revoked = await getService().revokeDevice(readCookie(request, SESSION_COOKIE), sessionId);
        return revoked ? json(200, { revoked: true }) : json(404, { error: "NOT_FOUND" });
      })(request),

    leave: stateChanging("leave", async (request) => {
      await getService().leave(readCookie(request, SESSION_COOKIE));
      return json(200, { ok: true }, {}, [clearSession(request)]);
    }),
  };
}
