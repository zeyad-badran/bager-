/**
 * Notification worker settings: the ONE place where the dispatcher's numbers live.
 *
 * Module:   notifications (supabase/functions/_shared, pure TypeScript: no Deno or npm: imports)
 * Serves:   FR-12, AT-05, AT-07 · ADR-0004 (Accepted) · slice 06a item 2 (settings)
 * Protects: no magic numbers elsewhere (docs/code-style.md §3). The SQL worker functions receive these values
 *           as parameters, so SQL and TypeScript never disagree. Two values also exist in SQL because SQL needs
 *           them as constants: the host allowlist (table check, migration 20261210100000), the sweep interval
 *           (pg_cron job, migrations 20261210100600 and 20261210100700) and the idle sweep interval (default of
 *           private.notification_sweep_state, migration 20261210100700); settings-sync.test.ts fails if they drift.
 *
 * The values are the slice 06 proposals, NOT owner-approved product decisions; tune them with pilot data.
 */

const SECOND_MS = 1_000;
const MINUTE_MS = 60 * SECOND_MS;
const HOUR_MS = 60 * MINUTE_MS;

/** Push urgency values defined by RFC 8030 §5.3. */
export type PushUrgency = "very-low" | "low" | "normal" | "high";

/** Settings of the dispatcher. Durations in milliseconds unless the name says seconds. */
export interface PushSettings {
  /** Deliveries leased per claim_notification_batch() call. */
  readonly batchSize: number;
  /** How long a worker holds a leased delivery before another worker may take it over (it died). */
  readonly leaseMs: number;
  /** Send attempts (not retries) before a delivery is dead. */
  readonly maxAttempts: number;
  /** Retry back-off: ceiling of the first delay; it doubles per attempt up to backoffCapMs. */
  readonly backoffBaseMs: number;
  readonly backoffCapMs: number;
  /** Push message TTL (RFC 8030 §5.2). A delivery older than this is not sent at all: the page shows READY anyway. */
  readonly pushTtlMs: number;
  /** READY is time-critical (RFC 8030 §5.3). */
  readonly urgency: PushUrgency;
  /** One dispatcher call stops claiming new batches after this long (Edge Function wall-clock budget). */
  readonly timeBudgetMs: number;
  /** Timeout of one HTTP request to a push service. */
  readonly sendTimeoutMs: number;
  /** pg_cron sweep interval. Must equal the schedule in migrations 20261210100600 and 20261210100700. */
  readonly sweepIntervalSeconds: number;
  /**
   * With no work due, the sweep still calls the dispatcher after this long since its last call, so the purge runs
   * on a quiet system. Must equal the default idle_call_interval in migration 20261210100700 (the owner can tune
   * the live value in that table without a migration).
   */
  readonly idleSweepIntervalSeconds: number;
  /** Push data of orders closed longer ago than this is deleted (blueprint §14.2). */
  readonly purgeAfterMs: number;
  /**
   * SECURITY (SSRF): the only push services the dispatcher will call. Exact host, or "*." + suffix for exactly
   * one extra label. No IP literals, ports or credentials are ever accepted. Must equal the list in migration
   * 20261210100000 and CUSTOMER_SETTINGS.pushHostAllowlist in apps/web (settings-sync.test.ts).
   */
  readonly allowedPushHosts: readonly string[];
}

/** The settings in force. Frozen so nothing can change them at runtime. */
export const PUSH_SETTINGS: PushSettings = Object.freeze({
  batchSize: 20,
  leaseMs: 60 * SECOND_MS,
  maxAttempts: 6,
  backoffBaseMs: 2 * SECOND_MS,
  backoffCapMs: 5 * MINUTE_MS,
  pushTtlMs: 10 * MINUTE_MS,
  urgency: "high",
  timeBudgetMs: 20 * SECOND_MS,
  sendTimeoutMs: 10 * SECOND_MS,
  sweepIntervalSeconds: 10,
  idleSweepIntervalSeconds: 60 * 60,
  purgeAfterMs: 24 * HOUR_MS,
  allowedPushHosts: Object.freeze([
    "fcm.googleapis.com",
    "updates.push.services.mozilla.com",
    "web.push.apple.com",
    "*.notify.windows.com",
  ]),
});
