/**
 * Customer push route handlers (thin): POST /api/customer/push/subscribe and /unsubscribe.
 *
 * Module:   claims
 * Serves:   FR-12, FR-09 (push is per phone), AT-08, AT-11 · ADR-0006 (identical failures, cookie session)
 *           · slice 06a item 3
 * Protects: same gates as every state-changing customer route (customer-http.ts): same-origin Origin, JSON only,
 *           no-store. A missing, malformed or dead session, an ended session and a closed or unknown order all answer
 *           the same 401. The body is size-limited and validated strictly before anything reaches the database.
 */
import { SESSION_COOKIE, UNAUTHORIZED, json, readCookie, stateChanging } from "./customer-http";
import type { PushService } from "./push-service";
import { parsePushSubscribeBody } from "./push-subscription";
import type { CustomerSettings } from "./settings";
import { isWellFormedToken } from "./tokens";

/** The two push route handlers. */
export interface PushRoutes {
  subscribe(request: Request): Promise<Response>;
  unsubscribe(request: Request): Promise<Response>;
}

/**
 * The one refusal for every "not yours" case. Unlike the status read, it does NOT clear the session cookie: a closed
 * order still in its grace period refuses a subscription, and its page must keep working.
 */
const refused = () => json(401, UNAUTHORIZED);

/** Read the body up to `maxBytes`; null when it is bigger, or unparsable JSON as `undefined`. */
async function readJson(request: Request, maxBytes: number): Promise<{ tooLarge: boolean; value: unknown }> {
  const text = await request.text().catch(() => "");
  if (Buffer.byteLength(text, "utf8") > maxBytes) return { tooLarge: true, value: undefined };
  try {
    return { tooLarge: false, value: JSON.parse(text) as unknown };
  } catch {
    return { tooLarge: false, value: undefined };
  }
}

/**
 * Build the handlers. `getPushService` is called per request, so missing configuration surfaces on that request
 * (fail closed) instead of breaking the build.
 */
export function createPushRoutes(getPushService: () => PushService, settings: CustomerSettings): PushRoutes {
  return {
    subscribe: stateChanging("push_subscribe", async (request) => {
      const service = getPushService();
      if (!service.isConfigured()) return json(503, { error: "PUSH_NOT_CONFIGURED" });
      const token = readCookie(request, SESSION_COOKIE);
      if (!isWellFormedToken(token)) return refused();
      const body = await readJson(request, settings.pushBodyMaxBytes);
      if (body.tooLarge) return json(413, { error: "PAYLOAD_TOO_LARGE" });
      const input = parsePushSubscribeBody(body.value, settings.pushHostAllowlist);
      if (input === null) return json(400, { error: "INVALID_SUBSCRIPTION" });
      return (await service.subscribe(token, input)) ? json(200, { subscribed: true }) : refused();
    }),

    unsubscribe: stateChanging("push_unsubscribe", async (request) => {
      const token = readCookie(request, SESSION_COOKIE);
      if (!isWellFormedToken(token)) return refused();
      return (await getPushService().unsubscribe(token)) ? json(200, { subscribed: false }) : refused();
    }),
  };
}
