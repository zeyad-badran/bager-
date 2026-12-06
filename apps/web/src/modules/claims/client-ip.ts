/**
 * The caller's IP address, used ONLY as a rate-limit key (hashed before it leaves the process).
 *
 * Module:   claims
 * Serves:   AT-03 (rate limit per IP) · ADR-0006 safeguards · slice 03 item 2
 * Protects: one function decides which header is trusted, so the choice can change in one place.
 *
 * OPEN (ADR-0003, hosting is Proposed): which header a host sets safely depends on the host. This takes
 * the LAST entry of `x-forwarded-for`, the one appended by the proxy nearest to us; the entries before it
 * are whatever the client sent and can be forged. That is right for exactly one trusted proxy that appends
 * (Next.js's own server does this for direct connections). Behind a different chain of proxies, or a host
 * with its own header, change this function when ADR-0003 is decided. If the IP is spoofable anyway, the
 * device and branch limits still apply.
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
