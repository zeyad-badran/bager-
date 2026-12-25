/**
 * Customer route handlers (thin): parse the request, check Origin and content type, read cookies,
 * call the claim service, and build JSON answers. Web-standard Request/Response only, so they run
 * under Next.js route files and in unit tests alike.
 *
 * Module:   claims
 * Serves:   FR-08, FR-09, FR-12, FR-13, AT-03, AT-04 · ADR-0006 (identical failures, no listing, signed
 *           revocable session in a cookie), ADR-0007 §1 (ETag/304) · slice 03 item 4, slice 06a item 3 (push state),
 *           slice 06b item 6 (branch cookie: manifest link and way back to the number page)
 * Protects: every answer is `Cache-Control: no-store`; refusals are byte-identical; cookies are
 *           HttpOnly and SameSite=Lax; state-changing routes refuse cross-site requests.
 */
import type { ClaimAnswer, ClaimService } from "./claim-service";
import { clientIpFromHeaders } from "./client-ip";
import {
  SESSION_COOKIE,
  clearSessionCookie,
  guarded,
  isSecureRequest,
  json,
  readCookie,
  serializeCookie,
  stateChanging,
  unauthorized,
  type JsonBody,
} from "./customer-http";
import { BRANCH_COOKIE, branchEntryPath } from "./install-manifest";
import { readOrderWithPush } from "./order-with-push";
import type { PushService, PushState } from "./push-service";
import { CUSTOMER_SETTINGS, type CustomerSettings } from "./settings";
import { createRandomToken, isWellFormedToken } from "./tokens";

export { SESSION_COOKIE } from "./customer-http";

/** A random id used ONLY as a rate-limit key (ADR-0006 "rate-limit by device"). */
export const DEVICE_COOKIE = "bager_device";

/** A claim body is two short fields; anything bigger is not a claim. */
const CLAIM_BODY_MAX_BYTES = 1_024;
const MS_PER_SECOND = 1_000;

/** The parts of the push service these routes use. */
type RoutePushService = Pick<PushService, "state">;

/** Used when no push service is wired in (tests of the claim routes). */
const PUSH_OFF: RoutePushService = {
  state: async (): Promise<PushState> => ({ configured: false, subscribed: false }),
};

/** Answers whose bytes must not differ between refusal reasons. */
const CLAIM_FAILED: JsonBody = { error: "CLAIM_FAILED" };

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
  getPushService: () => RoutePushService = () => PUSH_OFF,
): CustomerRoutes {
  const sessionCookieMaxAge = settings.sessionTtlMs / MS_PER_SECOND;

  /** FR-13, ADR-0007 §6: remember the branch, so /order can lead back to its number page and link its manifest. */
  function branchCookies(request: Request, branchId: unknown): string[] {
    if (typeof branchId !== "string" || branchEntryPath(branchId) === null) return [];
    const maxAgeSeconds = settings.deviceCookieMaxAgeMs / MS_PER_SECOND; // longer than the session: see settings.ts
    return [serializeCookie(BRANCH_COOKIE, branchId, { maxAgeSeconds, secure: isSecureRequest(request) })];
  }

  function claimResponse(request: Request, answer: ClaimAnswer, newDeviceCookie: string | null, branchId: unknown): Response {
    const secure = isSecureRequest(request);
    const cookies = newDeviceCookie === null ? [] : [newDeviceCookie];
    switch (answer.kind) {
      case "ok":
        cookies.unshift(serializeCookie(SESSION_COOKIE, answer.sessionToken, { maxAgeSeconds: sessionCookieMaxAge, secure }));
        cookies.push(...branchCookies(request, branchId));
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
      return claimResponse(request, answer, newDeviceCookie, body.branchId);
    }),

    order: guarded("order", async (request) => {
      const token = readCookie(request, SESSION_COOKIE);
      // FR-12: the body also says whether this server sends notifications and which phones follow (FR-09).
      const result = await readOrderWithPush(getService(), getPushService(), token);
      if (result === null) return unauthorized(request);
      const { body, etag } = result;
      if (request.headers.get("if-none-match") === etag) return json(304, null, { etag });
      return json(200, { ...body }, { etag });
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
      return json(200, { ok: true }, {}, [clearSessionCookie(request)]);
    }),
  };
}
