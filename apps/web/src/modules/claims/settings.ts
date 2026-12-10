/**
 * Customer settings: the ONE place where the numbers of the customer claim and status page live.
 *
 * Module:   claims
 * Serves:   FR-08, FR-09, FR-12, FR-13, AT-03, AT-04, AT-08, AT-11 · ADR-0006 (limits and device cap are settings,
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
  /**
   * Install prompt and notification wording are shown only when true. Stays false: from slice 06 the status page
   * decides from the server answer `push.configured` instead (slice 06b switches the page over).
   */
  readonly notificationsEnabled: boolean;
  /**
   * SECURITY (SSRF): push services a browser subscription may point at (exact host, or one label under "*.").
   * Must equal PUSH_SETTINGS.allowedPushHosts in supabase/functions/_shared/settings.ts and the table check of
   * migration 20261210100000 (supabase/functions/_shared/settings-sync.test.ts).
   */
  readonly pushHostAllowlist: readonly string[];
  /** Largest accepted push subscribe body: an endpoint (at most 2048 characters), two keys and a locale. */
  readonly pushBodyMaxBytes: number;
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
  pushHostAllowlist: Object.freeze([
    "fcm.googleapis.com",
    "updates.push.services.mozilla.com",
    "web.push.apple.com",
    "*.notify.windows.com",
  ]),
  pushBodyMaxBytes: 4_096,
  ticketNumberMaxLength: 20,
  deviceCookieMaxAgeMs: 400 * DAY_MS,
});
