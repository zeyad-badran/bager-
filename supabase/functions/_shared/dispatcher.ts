/**
 * The dispatcher loop: claim a batch, send each delivery, record accepted or failed, repeat until nothing is due or
 * the time budget is used. Pure orchestration over two injected ports (database, push sender).
 *
 * Module:   notifications (supabase/functions/_shared, pure TypeScript: no Deno or npm: imports)
 * Serves:   FR-12, AT-05, AT-07, AT-11 · blueprint §7.4 · ADR-0004 (Accepted) · slice 06a item 2
 * Protects: IDEMPOTENT: every rule that matters for "one event, one send per subscription" lives in the SQL
 *           functions (leases, unique keys), so two overlapping runs (trigger + sweep) are safe. SECURITY: the
 *           endpoint is re-checked against the allowlist before every send; logs carry counts and codes only.
 *           AT-07: one delivery's error never stops the others; an unrecorded delivery is retried when its lease ends.
 */
import { isAllowedPushEndpoint } from "./allowlist.ts";
import { classifyAttempt, retryDelayMs, type AttemptResult, type Classified } from "./classify.ts";
import { buildReadyMessage, type NotificationMessage } from "./message.ts";
import type { PushSettings } from "./settings.ts";
import type { NotificationLocale } from "./wording.ts";

export type { AttemptResult } from "./classify.ts";

const MS_PER_SECOND = 1_000;

/** One leased delivery, as claim_notification_batch() returns it. */
export interface ClaimedDelivery {
  readonly deliveryId: string;
  /** Send attempts including this one (1 = first). */
  readonly attempts: number;
  readonly orderId: string;
  readonly endpoint: string;
  readonly p256dh: string;
  readonly auth: string;
  readonly locale: NotificationLocale;
  readonly ticketNumber: string;
}

/** What fail_notification_delivery() receives. */
export interface FailureReport {
  readonly outcome: "retry" | "gone" | "permanent" | "rejected";
  readonly httpStatus: number | null;
  readonly errorCode: string;
  readonly retryDelayMs: number | null;
  readonly maxAttempts: number;
}

/** The worker's database API (supabase-repository.ts in the Edge Function). Implementations throw on errors. */
export interface DispatchRepository {
  claimBatch(args: { limit: number; leaseSeconds: number; maxAttempts: number; ttlSeconds: number }): Promise<ClaimedDelivery[]>;
  complete(deliveryId: string, httpStatus: number): Promise<boolean>;
  fail(deliveryId: string, report: FailureReport): Promise<string>;
  purge(olderThanSeconds: number): Promise<{ subscriptionsDeleted: number; deliveriesDeleted: number; subscriptionsDisabled: number }>;
}

/** Sends one encrypted push (send-web-push.ts in the Edge Function). May throw; a throw counts as a network error. */
export interface PushSender {
  send(target: { endpoint: string; p256dh: string; auth: string }, message: NotificationMessage): Promise<AttemptResult>;
}

/** Counts reported by one run (and logged). No ids, endpoints or ticket numbers. */
export interface DispatchCounts {
  batches: number;
  claimed: number;
  accepted: number;
  retrying: number;
  dead: number;
  errors: number;
}

/** Everything one run needs. `now` and `random` are injected so tests are deterministic. */
export interface DispatchOptions {
  readonly repository: DispatchRepository;
  readonly sender: PushSender;
  readonly settings: PushSettings;
  /** true for the pg_cron sweep: also purge old push data. */
  readonly sweep: boolean;
  readonly now: () => number;
  readonly random: () => number;
  readonly log: (line: string) => void;
}

/** A log line: event name plus counts or an error class. Never data from a delivery. */
function logLine(log: (line: string) => void, event: string, fields: Record<string, number | string | boolean>): void {
  log(JSON.stringify({ event, ...fields }));
}

function errorClass(error: unknown): string {
  return error instanceof Error ? error.name : "unknown";
}

async function attempt(delivery: ClaimedDelivery, options: DispatchOptions): Promise<Classified> {
  const { settings, sender } = options;
  // SECURITY (SSRF): re-check what the database holds before calling it; never trust the stored value blindly.
  if (!isAllowedPushEndpoint(delivery.endpoint, settings.allowedPushHosts)) return classifyAttempt({ kind: "rejected" });
  const message = await buildReadyMessage(delivery, settings);
  try {
    return classifyAttempt(await sender.send(delivery, message));
  } catch {
    return classifyAttempt({ kind: "network-error" });
  }
}

/** Send one delivery and record the outcome. Returns which counter to bump. */
async function processDelivery(delivery: ClaimedDelivery, options: DispatchOptions): Promise<keyof DispatchCounts> {
  const { repository, settings, random } = options;
  try {
    const result = await attempt(delivery, options);
    if (result.outcome === "accepted") {
      await repository.complete(delivery.deliveryId, result.httpStatus);
      return "accepted";
    }
    const retryDelay =
      result.outcome === "retry"
        ? retryDelayMs(delivery.attempts, result.retryAfterMs, { baseMs: settings.backoffBaseMs, capMs: settings.backoffCapMs }, settings.pushTtlMs, random)
        : null;
    const status = await repository.fail(delivery.deliveryId, {
      outcome: result.outcome,
      httpStatus: result.httpStatus,
      errorCode: result.errorCode,
      retryDelayMs: retryDelay,
      maxAttempts: settings.maxAttempts,
    });
    return status === "failed" ? "retrying" : "dead";
  } catch (error) {
    // AT-07: nothing recorded; the lease runs out and the next run takes the delivery again.
    logLine(options.log, "dispatch_delivery_error", { error: errorClass(error) });
    return "errors";
  }
}

/**
 * One dispatcher run. Claims batches until one is empty or settings.timeBudgetMs has passed; sends the deliveries
 * of a batch concurrently. On the sweep, first purges old push data (blueprint §14.2).
 */
export async function runDispatch(options: DispatchOptions): Promise<DispatchCounts> {
  const { repository, settings, now, log } = options;
  const counts: DispatchCounts = { batches: 0, claimed: 0, accepted: 0, retrying: 0, dead: 0, errors: 0 };
  const startedAt = now();

  if (options.sweep) {
    try {
      const purged = await repository.purge(Math.round(settings.purgeAfterMs / MS_PER_SECOND));
      logLine(log, "dispatch_purge", { ...purged });
    } catch (error) {
      logLine(log, "dispatch_purge_error", { error: errorClass(error) });
    }
  }

  while (now() - startedAt < settings.timeBudgetMs) {
    const batch = await repository.claimBatch({
      limit: settings.batchSize,
      leaseSeconds: Math.round(settings.leaseMs / MS_PER_SECOND),
      maxAttempts: settings.maxAttempts,
      ttlSeconds: Math.round(settings.pushTtlMs / MS_PER_SECOND),
    });
    if (batch.length === 0) break;

    const outcomes = await Promise.all(batch.map((delivery) => processDelivery(delivery, options)));
    const batchCounts = { claimed: batch.length, accepted: 0, retrying: 0, dead: 0, errors: 0 };
    for (const outcome of outcomes) {
      counts[outcome] += 1;
      if (outcome !== "batches" && outcome !== "claimed") batchCounts[outcome] += 1;
    }
    counts.batches += 1;
    counts.claimed += batch.length;
    logLine(log, "dispatch_batch", { sweep: options.sweep, ...batchCounts });
  }
  return counts;
}
