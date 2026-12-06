/**
 * Talks to the spike schema of the LOCAL stack through PostgREST (service role), the way a Next.js server route would
 * through supabase-js. No other code in the spike touches the database.
 *
 * Module:   spikes/anonymous-realtime (THROWAWAY, never imported by product code)
 * Serves:   FR-13, AT-03 · code-style §3 (one place for database access)
 * Protects: the service-role key stays on the server side of the harness; customers only ever hold their own token.
 */
import type { LocalEnv } from "./env";

export interface OrderView {
  id: string;
  ticket: string;
  status: string;
  version: number;
}

export interface BumpResult {
  version: number;
  status: string;
  /** Database clock (ms since epoch) at the end of the change, just before commit. */
  db_time_ms: number;
}

const MS_PER_SECOND = 1000;

export class SpikeDb {
  private readonly headers: Record<string, string>;

  constructor(private readonly env: LocalEnv) {
    this.headers = {
      apikey: env.SERVICE_ROLE_KEY,
      Authorization: `Bearer ${env.SERVICE_ROLE_KEY}`,
      "Content-Type": "application/json",
      "Content-Profile": "spike_realtime",
      "Accept-Profile": "spike_realtime",
      Prefer: "return=representation",
    };
  }

  private async call<T>(method: string, path: string, body?: unknown): Promise<T> {
    const response = await fetch(`${this.env.API_URL}/rest/v1/${path}`, {
      method,
      headers: this.headers,
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    });
    if (!response.ok) throw new Error(`PostgREST ${method} ${path}: HTTP ${response.status} ${await response.text()}`);
    const text = await response.text();
    return (text ? JSON.parse(text) : null) as T;
  }

  async createOrder(ticket: string): Promise<OrderView> {
    const [order] = await this.call<OrderView[]>("POST", "orders", { ticket });
    if (!order) throw new Error("order not created");
    return order;
  }

  async createSession(orderId: string, ttlSeconds: number): Promise<{ id: string }> {
    const expires_at = new Date(Date.now() + ttlSeconds * MS_PER_SECOND).toISOString();
    const [session] = await this.call<{ id: string }[]>("POST", "sessions", { order_id: orderId, expires_at });
    if (!session) throw new Error("session not created");
    return session;
  }

  async revokeSession(sessionId: string): Promise<void> {
    await this.call("PATCH", `sessions?id=eq.${encodeURIComponent(sessionId)}`, { revoked_at: new Date().toISOString() });
  }

  /** The fake "order changed" trigger shared by all options (sql/setup.sql `bump`). */
  async bump(orderId: string): Promise<BumpResult> {
    return this.call<BumpResult>("POST", "rpc/bump", { p_order_id: orderId });
  }

  /** The order behind an active (not revoked, not expired) session, or null. */
  async orderForSession(sessionId: string): Promise<OrderView | null> {
    const rows = await this.call<OrderView[]>("POST", "rpc/order_for_session", { p_session_id: sessionId });
    return rows[0] ?? null;
  }
}
