/**
 * Customer settings: the ONE place where the numbers of the customer claim and status page live.
 *
 * Module:   claims
 * Serves:   FR-08, FR-09, FR-13, AT-03, AT-04, AT-08 · ADR-0006 (limits and device cap are settings,
 *           not constants), ADR-0007 §1 (poll interval is a setting the server returns) · slice 03 item 2
 * Protects: no magic numbers elsewhere (docs/code-style.md §3). The database functions receive these
 *           values as parameters, so SQL and TypeScript can never disagree.
 *
 * The values are the slice 03 proposals, NOT owner-approved product decisions: grace period, session TTL
 * and rate limits are to be tuned with pilot data. Per-branch overrides are out of scope
 * (docs/future-plan.md §4).
 */

const SECOND_MS = 1_000;
const MINUTE_MS = 60 * SECOND_MS;
const HOUR_MS = 60 * MINUTE_MS;
const DAY_MS = 24 * HOUR_MS;

/** Customer-facing limits and timings. All durations are in milliseconds. */
export interface CustomerSettings {
  /** How often an open status page polls (ADR-0007 §1). Sent to the page as `pollAfterMs`. */
  readonly pollIntervalMs: number;
  /** Absolute lifetime of a customer session (cookie Max-Age and customer_sessions.expires_at). */
  readonly sessionTtlMs: number;
  /** Most live phones per order (ADR-0006: a setting; blueprint §3.2). */
  readonly deviceCap: number;
  /** How long a closed (COLLECTED/CANCELLED) order stays visible, so the customer sees the end once. */
  readonly graceAfterCloseMs: number;
  /** Sliding-window claim limits (ADR-0006, AT-03). From the claim-token spike; to be tuned with real data. */
  readonly rateLimits: {
    readonly windowMs: number;
    readonly perIp: number;
    readonly perDevice: number;
    readonly perBranch: number;
  };
  /** Every claim answer, success or failure, takes at least this long (AT-03: timing reveals nothing). */
  readonly minClaimResponseMs: number;
  /** Install prompt and notification wording are shown only when true. False until push exists (slice 03 item 5). */
  readonly notificationsEnabled: boolean;
  /** Longest ticket number accepted; matches the orders_ticket_number_length check (migration 20261123100000). */
  readonly ticketNumberMaxLength: number;
  /** Lifetime of the `bager_device` rate-limit cookie: 400 days, the longest Max-Age browsers honour. */
  readonly deviceCookieMaxAgeMs: number;
}

/** The settings in force. Frozen (deeply) so nothing can change them at runtime. */
export const CUSTOMER_SETTINGS: CustomerSettings = Object.freeze({
  pollIntervalMs: 5 * SECOND_MS,
  sessionTtlMs: 6 * HOUR_MS,
  deviceCap: 5,
  graceAfterCloseMs: 10 * MINUTE_MS,
  rateLimits: Object.freeze({
    windowMs: 10 * MINUTE_MS,
    perIp: 10,
    perDevice: 10,
    perBranch: 300,
  }),
  minClaimResponseMs: 300,
  notificationsEnabled: false,
  ticketNumberMaxLength: 20,
  deviceCookieMaxAgeMs: 400 * DAY_MS,
});
