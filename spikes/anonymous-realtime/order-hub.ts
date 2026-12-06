/**
 * Server-side change feed for option B: one Realtime connection with the service-role key, joined to the private topic
 * of each order that has at least one open SSE stream, fanning changes out to those streams.
 *
 * Module:   spikes/anonymous-realtime (THROWAWAY, never imported by product code)
 * Serves:   FR-13 (option B) · ADR-0006 (customers never connect to Supabase themselves in option B)
 * Protects: the service-role key never leaves the server process; customers only see what the route forwards.
 */
import type { LocalEnv } from "./env";
import { RealtimeSocket, type BroadcastMessage } from "./realtime-client";

type Listener = (message: BroadcastMessage) => void;

export class OrderHub {
  private readonly socket: RealtimeSocket;
  private readonly listeners = new Map<string, Set<Listener>>();
  private readonly joins = new Map<string, Promise<void>>();

  constructor(private readonly env: LocalEnv) {
    this.socket = new RealtimeSocket(env.API_URL, env.ANON_KEY);
  }

  connect(): Promise<void> {
    return this.socket.connect();
  }

  /** Starts forwarding changes of `orderId` to `listener`; resolves once the server is listening. Returns unsubscribe. */
  async subscribe(orderId: string, listener: Listener): Promise<() => void> {
    const set = this.listeners.get(orderId) ?? new Set<Listener>();
    set.add(listener);
    this.listeners.set(orderId, set);
    if (!this.joins.has(orderId)) this.joins.set(orderId, this.join(orderId));
    await this.joins.get(orderId);
    return () => this.unsubscribe(orderId, listener);
  }

  private async join(orderId: string): Promise<void> {
    // SECURITY: the service role bypasses RLS, so this join passes the realtime.messages policy for any order.
    const result = await this.socket.join(`order:${orderId}`, this.env.SERVICE_ROLE_KEY, (message) => {
      for (const listener of this.listeners.get(orderId) ?? []) listener(message);
    });
    if (!result.ok) throw new Error(`server could not join order topic: ${result.reason ?? "refused"}`);
  }

  private unsubscribe(orderId: string, listener: Listener): void {
    const set = this.listeners.get(orderId);
    set?.delete(listener);
    if (set && set.size === 0) {
      this.listeners.delete(orderId);
      this.joins.delete(orderId);
      this.socket.leave(`order:${orderId}`);
    }
  }

  close(): void {
    this.socket.close();
  }
}
