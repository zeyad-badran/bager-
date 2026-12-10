/**
 * Sends one encrypted Web Push message. The ONLY file that imports the web-push package.
 *
 * Module:   notifications (dispatch-notifications Edge Function)
 * Serves:   FR-12, AT-07 · RFC 8030 / 8291 / 8292 · ADR-0004 (web-push 3.6.7 via npm: specifier, proven in the local
 *           Edge runtime in slice 06a item 0) · slice 06a item 2
 * Protects: the library does VAPID signing and aes128gcm encryption (never hand-written). The HTTP call is ours:
 *           redirects are never followed (SSRF; a 3xx is classified permanent), each request has a timeout, and the
 *           response body is discarded unread. The private key, endpoint and payload never reach a log or an error.
 */
import webpush from "npm:web-push@3.6.7";
import { parseRetryAfter, type AttemptResult } from "../_shared/classify.ts";
import type { PushSender } from "../_shared/dispatcher.ts";

/** VAPID identity of this server (RFC 8292). From the function's secrets; never logged. */
export interface VapidKeys {
  readonly subject: string;
  readonly publicKey: string;
  readonly privateKey: string;
}

/** A sender that encrypts with web-push and posts with fetch. */
export function createWebPushSender(vapid: VapidKeys, timeoutMs: number): PushSender {
  return {
    async send(target, message): Promise<AttemptResult> {
      const request = webpush.generateRequestDetails(
        { endpoint: target.endpoint, keys: { p256dh: target.p256dh, auth: target.auth } },
        message.payload,
        {
          vapidDetails: vapid,
          TTL: message.ttlSeconds,
          urgency: message.urgency,
          topic: message.topic,
          contentEncoding: "aes128gcm",
        },
      );
      try {
        const response = await fetch(request.endpoint, {
          method: request.method,
          headers: request.headers,
          body: request.body,
          redirect: "manual",
          signal: AbortSignal.timeout(timeoutMs),
        });
        await response.body?.cancel();
        const retryAfterMs = parseRetryAfter(response.headers.get("retry-after"), Date.now());
        return retryAfterMs === undefined
          ? { kind: "response", status: response.status }
          : { kind: "response", status: response.status, retryAfterMs };
      } catch (error) {
        return error instanceof Error && error.name === "TimeoutError" ? { kind: "timeout" } : { kind: "network-error" };
      }
    },
  };
}
