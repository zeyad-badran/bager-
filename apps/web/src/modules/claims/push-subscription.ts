/**
 * Strict validation of the push subscribe body: the browser's PushSubscription JSON plus the page's locale.
 *
 * Module:   claims
 * Serves:   FR-12, AT-11 (SSRF allowlist) · docs/code-style.md §4 (validate external input at the boundary; hand-written,
 *           like the rest of this module) · slice 06a item 3
 * Protects: SECURITY: only an https endpoint on the push-service allowlist and well-formed keys reach the database.
 *           The allowlist rule is the same as supabase/functions/_shared/allowlist.ts (the dispatcher re-checks before
 *           every send) and the SQL helper private.is_push_endpoint_allowed(). It is written again here because the
 *           web app cannot import from supabase/functions; settings-sync.test.ts there pins the host lists together.
 */

/** Locales a subscription can carry (push_subscriptions_locale_valid). */
export type PushLocale = "en" | "ar";

/** A validated subscription, ready for save_push_subscription(). */
export interface PushSubscriptionInput {
  readonly endpoint: string;
  readonly p256dh: string;
  readonly auth: string;
  readonly locale: PushLocale;
}

/** Matches push_subscriptions_endpoint_length (migration 20261210100000). */
const MAX_ENDPOINT_LENGTH = 2048;
const ENDPOINT_SHAPE = /^https:\/\/([a-z0-9-]+(?:\.[a-z0-9-]+)+)(?:\/\S*)?$/;
const ALL_DIGITS_AND_DOTS = /^[0-9.]+$/;
const WILDCARD_PREFIX = "*.";
/** base64url (no padding) of a 65-byte uncompressed P-256 point: always 'B' + 86 characters (RFC 8291). */
const P256DH_SHAPE = /^B[A-Za-z0-9_-]{86}$/;
/** base64url (no padding) of the 16-byte auth secret (RFC 8291). */
const AUTH_SHAPE = /^[A-Za-z0-9_-]{22}$/;
const LOCALES: readonly PushLocale[] = ["en", "ar"];

function hostMatches(host: string, entry: string): boolean {
  if (!entry.startsWith(WILDCARD_PREFIX)) return host === entry;
  const suffix = entry.slice(1);
  if (!host.endsWith(suffix) || host.length <= suffix.length) return false;
  return !host.slice(0, host.length - suffix.length).includes(".");
}

/** SECURITY (SSRF): https on an allowed push-service host only (exact, or one label under a "*." entry). */
export function isAllowedPushEndpoint(endpoint: unknown, allowedHosts: readonly string[]): boolean {
  if (typeof endpoint !== "string" || endpoint.length > MAX_ENDPOINT_LENGTH) return false;
  const host = ENDPOINT_SHAPE.exec(endpoint)?.[1];
  if (host === undefined || ALL_DIGITS_AND_DOTS.test(host)) return false;
  return allowedHosts.some((entry) => hostMatches(host, entry));
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/**
 * Parse `{ subscription: PushSubscription.toJSON(), locale }`. Returns null for anything else (the route answers 400).
 * `expirationTime` is accepted and ignored: the session's own expiry bounds the subscription anyway.
 */
export function parsePushSubscribeBody(body: unknown, allowedHosts: readonly string[]): PushSubscriptionInput | null {
  if (!isRecord(body) || !isRecord(body.subscription) || !isRecord(body.subscription.keys)) return null;
  const { endpoint } = body.subscription;
  const { p256dh, auth } = body.subscription.keys;
  const locale = LOCALES.find((l) => l === body.locale);
  if (locale === undefined || !isAllowedPushEndpoint(endpoint, allowedHosts)) return null;
  if (typeof p256dh !== "string" || !P256DH_SHAPE.test(p256dh) || typeof auth !== "string" || !AUTH_SHAPE.test(auth)) return null;
  return { endpoint: endpoint as string, p256dh, auth, locale };
}
