/**
 * The dispatcher's database access: the four worker functions, called through PostgREST with the service role.
 * The ONLY file in supabase/functions that reads SUPABASE_SERVICE_ROLE_KEY (rule SERVICE-KEY, check:boundaries).
 *
 * Module:   notifications (dispatch-notifications Edge Function)
 * Serves:   FR-12, AT-05, AT-07 · ADR-0004 · slice 06a item 2
 * Protects: SECURITY: the key comes from the platform-provided environment and is sent only in request headers to
 *           this project's own API; it is never printed, logged or put into an error. Only `rpc` calls to the worker
 *           functions are made (the service role has no table privilege on push data anyway). Plain fetch: no client
 *           library is added (slice 06a: no new dependency except web-push).
 */
import type { ClaimedDelivery, DispatchRepository, FailureReport } from "../_shared/dispatcher.ts";
import type { NotificationLocale } from "../_shared/wording.ts";

/** A database answer that failed or does not have the shape the migration defines. Message holds no data. */
export class DispatchRepositoryError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "DispatchRepositoryError";
  }
}

type Row = Record<string, unknown>;
const LOCALES = new Set<NotificationLocale>(["en", "ar"]);

function text(row: Row, key: string): string {
  const value = row[key];
  if (typeof value !== "string") throw new DispatchRepositoryError(`unexpected ${key}`);
  return value;
}

function integer(row: Row, key: string): number {
  const value = row[key];
  if (typeof value !== "number" || !Number.isInteger(value)) throw new DispatchRepositoryError(`unexpected ${key}`);
  return value;
}

function toDelivery(row: Row): ClaimedDelivery {
  const locale = row.locale as NotificationLocale;
  if (!LOCALES.has(locale)) throw new DispatchRepositoryError("unexpected locale");
  return {
    deliveryId: text(row, "delivery_id"),
    attempts: integer(row, "attempts"),
    orderId: text(row, "order_id"),
    endpoint: text(row, "endpoint"),
    p256dh: text(row, "p256dh"),
    auth: text(row, "auth"),
    locale,
    ticketNumber: text(row, "ticket_number"),
  };
}

/**
 * Build the repository from the function's environment (SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY are provided by
 * the platform, locally by `supabase functions serve`).
 * @throws DispatchRepositoryError when either is missing (fail closed).
 */
export function createSupabaseRepository(env: { get(name: string): string | undefined }): DispatchRepository {
  const url = env.get("SUPABASE_URL");
  const serviceRoleKey = env.get("SUPABASE_SERVICE_ROLE_KEY");
  if (!url || !serviceRoleKey) throw new DispatchRepositoryError("SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY must be set");

  async function rpc(fn: string, args: Record<string, unknown>): Promise<unknown> {
    const response = await fetch(`${url}/rest/v1/rpc/${fn}`, {
      method: "POST",
      headers: { apikey: serviceRoleKey ?? "", authorization: `Bearer ${serviceRoleKey}`, "content-type": "application/json" },
      body: JSON.stringify(args),
    });
    // Only the function name and HTTP status reach the message: never the arguments (endpoints) or the key.
    if (!response.ok) {
      await response.body?.cancel();
      throw new DispatchRepositoryError(`${fn} failed (${response.status})`);
    }
    return response.json();
  }

  return {
    async claimBatch({ limit, leaseSeconds, maxAttempts, ttlSeconds }) {
      const data = await rpc("claim_notification_batch", {
        p_limit: limit,
        p_lease_seconds: leaseSeconds,
        p_max_attempts: maxAttempts,
        p_ttl_seconds: ttlSeconds,
      });
      if (!Array.isArray(data)) throw new DispatchRepositoryError("expected rows");
      return (data as Row[]).map(toDelivery);
    },

    async complete(deliveryId, httpStatus) {
      return (await rpc("complete_notification_delivery", { p_delivery_id: deliveryId, p_http_status: httpStatus })) === true;
    },

    async fail(deliveryId, report: FailureReport) {
      const status = await rpc("fail_notification_delivery", {
        p_delivery_id: deliveryId,
        p_outcome: report.outcome,
        p_http_status: report.httpStatus,
        p_error_code: report.errorCode,
        p_retry_delay_ms: report.retryDelayMs,
        p_max_attempts: report.maxAttempts,
      });
      if (typeof status !== "string") throw new DispatchRepositoryError("unexpected fail result");
      return status;
    },

    async purge(olderThanSeconds) {
      const data = await rpc("purge_push_data", { p_older_than_seconds: olderThanSeconds });
      const row = Array.isArray(data) ? (data[0] as Row | undefined) : undefined;
      if (row === undefined) throw new DispatchRepositoryError("unexpected purge result");
      return {
        subscriptionsDeleted: integer(row, "subscriptions_deleted"),
        deliveriesDeleted: integer(row, "deliveries_deleted"),
        subscriptionsDisabled: integer(row, "subscriptions_disabled"),
      };
    },
  };
}
