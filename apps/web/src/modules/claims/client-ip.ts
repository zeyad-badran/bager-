/**
 * The caller's IP address, used ONLY as a rate-limit key (hashed before it leaves the process).
 *
 * Module:   claims
 * Serves:   AT-03 (rate limit per IP) · ADR-0006 safeguards · slice 03 item 2
 * Protects: one function decides which header is trusted, so the choice can change in one place.
 *
 * OPEN (ADR-0003, hosting is Proposed): which header a host sets safely depends on the host. This takes
 * the LAST entry of `x-forwarded-for`, the one appended by the proxy nearest to us; the entries before it
 * are whatever the client sent and can be forged. That is right behind exactly one trusted proxy that sets
 * or appends the header (Vercel, nginx `proxy_add_x_forwarded_for` and similar).
 *
 * KNOWN LIMIT (measured 2026-12-07, owner decision: keep, document, defer to ADR-0003): a bare `next start`
 * does NOT append the socket address; it passes the client's own header through. Exposed to the internet
 * without a proxy, a client can therefore choose its per-IP key (and drop the device cookie). The branch
 * limit (300 per 10 minutes) is then the hard backstop. Change this function when ADR-0003 names the
 * trusted header.
 */
import { isIP } from "node:net";

/** One shared key for callers whose IP cannot be read: they share one IP allowance. */
export const UNKNOWN_CLIENT_IP = "unknown";

/** The caller's IP from request headers, or UNKNOWN_CLIENT_IP. */
export function clientIpFromHeaders(headers: Headers): string {
  const entries = headers.get("x-forwarded-for")?.split(",") ?? [];
  const nearest = entries.at(-1)?.trim() ?? "";
  return isIP(nearest) === 0 ? UNKNOWN_CLIENT_IP : nearest.toLowerCase();
}
