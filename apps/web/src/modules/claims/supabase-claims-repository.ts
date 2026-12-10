/**
 * Supabase implementation of ClaimsRepository: the ONE place that talks to Postgres for customers.
 *
 * Module:   claims
 * Serves:   FR-07, FR-08, FR-09, FR-12, FR-13, AT-03, AT-04, AT-11 · ADR-0006 (customers never read tables directly)
 *           · slice 03 item 3, slice 06a item 3 (push subscription functions)
 * Protects: SECURITY: this is the only file that creates a Supabase client and the only file that reads
 *           SUPABASE_SERVICE_ROLE_KEY (enforced by scripts/check-module-boundaries.mjs, rule SERVICE-KEY).
 *           It calls only the customer functions (six claim, three push) through `rpc`, never `.from(...)`; the service role
 *           has no table privilege on customer_sessions or claim_attempts anyway (migration 20261206100000/100).
 *
 * Env (server-only, never NEXT_PUBLIC_): SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY. Locally these are the
 * local stack's values from `supabase status`; never a hosted or production key in this repo or chat.
 */
import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import { isOrderStatus } from "../orders";
import type {
  BranchIdentity,
  ClaimOrderInput,
  ClaimOrderResult,
  ClaimsRepository,
  CustomerDeviceRecord,
  CustomerOrderRecord,
} from "./claim-service";
import type { PushRepository } from "./push-service";

/** A database answer that does not have the shape the migration defines (a bug or a schema drift). */
export class ClaimsRepositoryError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "ClaimsRepositoryError";
  }
}

type Row = Record<string, unknown>;
const CLAIM_OUTCOMES = new Set<ClaimOrderResult["outcome"]>(["ok", "failed", "rate_limited", "device_cap"]);

/** PostgREST takes bytea arguments as hex text with a \x prefix. */
const toBytea = (value: Buffer) => `\\x${value.toString("hex")}`;
/** Postgres parses "<n> milliseconds" as an interval. */
const toInterval = (ms: number) => `${ms} milliseconds`;

function text(row: Row, key: string): string {
  const value = row[key];
  if (typeof value !== "string") throw new ClaimsRepositoryError(`unexpected ${key}`);
  return value;
}

function optionalText(row: Row, key: string): string | null {
  return row[key] === null ? null : text(row, key);
}

function rows(data: unknown): Row[] {
  if (!Array.isArray(data)) throw new ClaimsRepositoryError("expected a set of rows");
  return data as Row[];
}

function toOrder(row: Row): CustomerOrderRecord {
  const status = row.status;
  if (!isOrderStatus(status) || typeof row.version !== "number" || typeof row.ended !== "boolean") {
    throw new ClaimsRepositoryError("unexpected customer order row");
  }
  return {
    status,
    version: row.version,
    ticketNumber: text(row, "ticket_number"),
    restaurantName: text(row, "restaurant_name"),
    branchName: text(row, "branch_name"),
    timeZone: text(row, "time_zone"),
    locale: text(row, "locale"),
    readyAt: optionalText(row, "ready_at"),
    ended: row.ended,
    sessionExpiresAt: text(row, "session_expires_at"),
  };
}

/** Build the repository around a client (tests or other wiring can pass their own). */
export function createClaimsRepository(client: SupabaseClient): ClaimsRepository & PushRepository {
  /** Call one customer function; any database or transport error is thrown, never turned into "not found". */
  async function call(fn: string, args: Record<string, unknown>): Promise<unknown> {
    const { data, error } = await client.rpc(fn, args);
    // Only the code reaches the message: never the arguments (they hold hashes) or the key.
    if (error) throw new ClaimsRepositoryError(`${fn} failed (${error.code ?? "no code"})`);
    return data;
  }

  return {
    async getBranchIdentity(branchId): Promise<BranchIdentity | null> {
      const [row] = rows(await call("get_branch_identity", { p_branch_id: branchId }));
      if (row === undefined) return null;
      return {
        restaurantName: text(row, "restaurant_name"),
        branchName: text(row, "branch_name"),
        timeZone: text(row, "time_zone"),
        locale: text(row, "locale"),
      };
    },

    async claimOrder(input: ClaimOrderInput): Promise<ClaimOrderResult> {
      const [row] = rows(
        await call("claim_order", {
          p_branch_id: input.branchId,
          p_ticket_number: input.ticketNumber,
          p_token_hash: toBytea(input.tokenHash),
          p_device_hash: toBytea(input.deviceHash),
          p_ip_hash: toBytea(input.ipHash),
          p_ip_limit: input.ipLimit,
          p_device_limit: input.deviceLimit,
          p_branch_limit: input.branchLimit,
          p_rate_window: toInterval(input.rateWindowMs),
          p_session_ttl: toInterval(input.sessionTtlMs),
          p_device_cap: input.deviceCap,
          p_previous_token_hash: input.previousTokenHash === null ? null : toBytea(input.previousTokenHash),
        }),
      );
      const outcome = row?.outcome as ClaimOrderResult["outcome"];
      const retry = row?.retry_after_seconds;
      if (!CLAIM_OUTCOMES.has(outcome) || (retry !== null && typeof retry !== "number")) {
        throw new ClaimsRepositoryError("unexpected claim_order row");
      }
      return { outcome, retryAfterSeconds: retry };
    },

    async getCustomerOrder(tokenHash, graceAfterCloseMs): Promise<CustomerOrderRecord | null> {
      const [row] = rows(
        await call("get_customer_order", { p_token_hash: toBytea(tokenHash), p_grace_after_close: toInterval(graceAfterCloseMs) }),
      );
      return row === undefined ? null : toOrder(row);
    },

    async listCustomerDevices(tokenHash, graceAfterCloseMs): Promise<CustomerDeviceRecord[]> {
      const data = await call("list_customer_devices", {
        p_token_hash: toBytea(tokenHash),
        p_grace_after_close: toInterval(graceAfterCloseMs),
      });
      return rows(data).map((row) => {
        if (typeof row.is_this_device !== "boolean") throw new ClaimsRepositoryError("unexpected device row");
        return { sessionId: text(row, "session_id"), createdAt: text(row, "created_at"), isThisDevice: row.is_this_device };
      });
    },

    async revokeCustomerDevice(tokenHash, targetSessionId, graceAfterCloseMs): Promise<boolean> {
      const data = await call("revoke_customer_device", {
        p_token_hash: toBytea(tokenHash),
        p_target_session_id: targetSessionId,
        p_grace_after_close: toInterval(graceAfterCloseMs),
      });
      return data === true;
    },

    async endCustomerSession(tokenHash): Promise<boolean> {
      return (await call("end_customer_session", { p_token_hash: toBytea(tokenHash) })) === true;
    },

    // ---- Push (slice 06a, migration 20261210100400). The endpoint and keys go only to the database. ----
    async savePushSubscription(tokenHash, input, allowedHosts): Promise<boolean> {
      const data = await call("save_push_subscription", {
        p_token_hash: toBytea(tokenHash),
        p_endpoint: input.endpoint,
        p_p256dh: input.p256dh,
        p_auth: input.auth,
        p_locale: input.locale,
        p_allowed_hosts: [...allowedHosts],
      });
      return data === true;
    },

    async removePushSubscription(tokenHash): Promise<boolean> {
      return (await call("remove_push_subscription", { p_token_hash: toBytea(tokenHash) })) === true;
    },

    async hasPushSubscription(tokenHash): Promise<boolean> {
      return (await call("has_push_subscription", { p_token_hash: toBytea(tokenHash) })) === true;
    },
  };
}

/**
 * Build the repository from server-only environment variables.
 * @throws ClaimsRepositoryError when SUPABASE_URL or SUPABASE_SERVICE_ROLE_KEY is missing (fail closed).
 */
export function createSupabaseClaimsRepository(
  env: Readonly<Record<string, string | undefined>>,
): ClaimsRepository & PushRepository {
  const url = env.SUPABASE_URL;
  const serviceRoleKey = env.SUPABASE_SERVICE_ROLE_KEY;
  if (!url || !serviceRoleKey) throw new ClaimsRepositoryError("SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY must be set");
  const client = createClient(url, serviceRoleKey, {
    // A server-side service client: no user session to keep or refresh.
    auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
  });
  return createClaimsRepository(client);
}
