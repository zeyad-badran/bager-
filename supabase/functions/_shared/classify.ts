/**
 * What one push attempt's result means (accepted, retry, gone, permanent, rejected) and when to retry.
 * The ONE place where push-service answers are classified; the SQL function only applies the outcome.
 *
 * Module:   notifications (supabase/functions/_shared, pure TypeScript: no Deno or npm: imports)
 * Serves:   AT-07, FR-12 · blueprint §7.4 ("classify permanent errors separately from retryable errors"; "bounded
 *           exponential backoff with jitter"), §10.3 (no endless retry loop) · ADR-0004 · slice 06a item 2
 * Protects: a dead endpoint (404/410) is never retried; an outage (429/5xx/network) never drops READY; many failures
 *           at once do not all retry at the same instant; "accepted" is never called "delivered".
 */

/** The raw result of one send attempt, as the sender reports it. */
export type AttemptResult =
  | { readonly kind: "response"; readonly status: number; readonly retryAfterMs?: number }
  | { readonly kind: "network-error" }
  | { readonly kind: "timeout" }
  /** The send-time allowlist check refused the endpoint; nothing was sent. */
  | { readonly kind: "rejected" };

/** What the worker records. `accepted` means the push service took it: NOT delivered, NOT seen. */
export type Classified =
  | { readonly outcome: "accepted"; readonly httpStatus: number }
  | {
      readonly outcome: "retry";
      readonly httpStatus: number | null;
      readonly errorCode: string;
      readonly retryAfterMs?: number;
    }
  | { readonly outcome: "gone" | "permanent" | "rejected"; readonly httpStatus: number | null; readonly errorCode: string };

const HTTP_OK_MIN = 200;
const HTTP_OK_MAX = 299;
const HTTP_NOT_FOUND = 404;
const HTTP_GONE = 410;
const HTTP_TOO_MANY_REQUESTS = 429;
const HTTP_SERVER_ERROR_MIN = 500;
const MS_PER_SECOND = 1_000;

/** Classify one attempt (RFC 8030 §8 and the push services' documented answers). */
export function classifyAttempt(result: AttemptResult): Classified {
  switch (result.kind) {
    // A timeout or reset: the message may or may not have arrived. Retrying is safe because the Topic header and
    // the notification tag collapse a duplicate on the phone (AT-05).
    case "network-error":
      return { outcome: "retry", httpStatus: null, errorCode: "network" };
    case "timeout":
      return { outcome: "retry", httpStatus: null, errorCode: "timeout" };
    case "rejected":
      return { outcome: "rejected", httpStatus: null, errorCode: "endpoint_rejected" };
    case "response":
      break;
  }
  const { status } = result;
  const errorCode = `http_${status}`;
  if (status >= HTTP_OK_MIN && status <= HTTP_OK_MAX) return { outcome: "accepted", httpStatus: status };
  if (status === HTTP_NOT_FOUND || status === HTTP_GONE) return { outcome: "gone", httpStatus: status, errorCode };
  if (status === HTTP_TOO_MANY_REQUESTS || status >= HTTP_SERVER_ERROR_MIN) {
    return result.retryAfterMs === undefined
      ? { outcome: "retry", httpStatus: status, errorCode }
      : { outcome: "retry", httpStatus: status, errorCode, retryAfterMs: result.retryAfterMs };
  }
  // Other 4xx (bad VAPID key, payload too large, ...) and redirects (never followed: SSRF): retrying will not help.
  return { outcome: "permanent", httpStatus: status, errorCode };
}

/**
 * Retry-After is delay-seconds or an HTTP date (RFC 9110 §10.2.3). Milliseconds from `now`, or undefined when the
 * header is missing or unreadable.
 */
export function parseRetryAfter(header: string | null | undefined, now: number): number | undefined {
  if (!header) return undefined;
  const trimmed = header.trim();
  if (/^\d+$/.test(trimmed)) return Number(trimmed) * MS_PER_SECOND;
  // A signed or fractional number is not valid delay-seconds; Date.parse would read "-5" as a year.
  if (/^[+-]?\d+(\.\d+)?$/.test(trimmed)) return undefined;
  const date = Date.parse(header);
  return Number.isNaN(date) ? undefined : Math.max(0, date - now);
}

/** Back-off parameters (PUSH_SETTINGS.backoffBaseMs / backoffCapMs). */
export interface BackoffPolicy {
  readonly baseMs: number;
  readonly capMs: number;
}

/**
 * "Equal jitter": after `attempt` failed attempts (1 = the first failed), the ceiling is min(cap, base·2^(attempt-1))
 * and the delay is uniform in [ceiling/2, ceiling). Half fixed so a retry never fires instantly, half random to
 * spread a herd. `random` returns [0, 1) and is injected so tests are deterministic.
 */
export function backoffDelayMs(attempt: number, policy: BackoffPolicy, random: () => number): number {
  const ceiling = Math.min(policy.capMs, policy.baseMs * 2 ** Math.max(0, attempt - 1));
  return ceiling / 2 + random() * (ceiling / 2);
}

/**
 * The delay before the next try: the back-off, or the provider's Retry-After when that is LONGER, never more than
 * the push TTL (a delivery older than the TTL is not sent anyway). Whole milliseconds.
 */
export function retryDelayMs(
  attempt: number,
  retryAfterMs: number | undefined,
  policy: BackoffPolicy,
  ttlMs: number,
  random: () => number,
): number {
  const delay = Math.max(backoffDelayMs(attempt, policy, random), retryAfterMs ?? 0);
  return Math.round(Math.min(delay, ttlMs));
}
