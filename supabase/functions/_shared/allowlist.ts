/**
 * Push-endpoint allowlist: the SSRF guard checked before every send (and by the customer routes before saving).
 *
 * Module:   notifications (supabase/functions/_shared, pure TypeScript: no Deno or npm: imports)
 * Serves:   FR-12, AT-11 · ADR-0004 · slice 06a item 2 (SSRF guard)
 * Protects: SECURITY: the dispatcher sends an HTTP request to a URL a browser gave us. Only https URLs on a known
 *           push service are ever called: exact host, or exactly one label under a "*." entry. No IP literal,
 *           port, credentials, upper case, trailing dot or whitespace. Same rule as the SQL helper
 *           private.is_push_endpoint_allowed() (migration 20261210100000).
 */

/** RFC 8030 endpoints are short; matches the push_subscriptions_endpoint_length check. */
export const MAX_ENDPOINT_LENGTH = 2048;

/** https://, then a lower-case dotted host with no port or user info, then an optional path without whitespace. */
const ENDPOINT_SHAPE = /^https:\/\/([a-z0-9-]+(?:\.[a-z0-9-]+)+)(?:\/\S*)?$/;
const ALL_DIGITS_AND_DOTS = /^[0-9.]+$/;
const WILDCARD_PREFIX = "*.";

/** true when `host` is `entry` exactly, or one label under a "*.<suffix>" entry. */
function hostMatches(host: string, entry: string): boolean {
  if (!entry.startsWith(WILDCARD_PREFIX)) return host === entry;
  const suffix = entry.slice(1); // ".notify.windows.com"
  if (!host.endsWith(suffix) || host.length <= suffix.length) return false;
  return !host.slice(0, host.length - suffix.length).includes(".");
}

/**
 * Is this a push endpoint we may call?
 * @param endpoint  untrusted value (from a browser or from the database)
 * @param allowedHosts  the allowlist setting (PUSH_SETTINGS.allowedPushHosts)
 */
export function isAllowedPushEndpoint(endpoint: unknown, allowedHosts: readonly string[]): boolean {
  if (typeof endpoint !== "string" || endpoint.length > MAX_ENDPOINT_LENGTH) return false;
  const host = ENDPOINT_SHAPE.exec(endpoint)?.[1];
  if (host === undefined || ALL_DIGITS_AND_DOTS.test(host)) return false;
  return allowedHosts.some((entry) => hostMatches(host, entry));
}
