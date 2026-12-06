/**
 * Shared set-up for the spike's integration tests and measurement: the local stack, the customer API on a random port,
 * and synthetic customers (order + session + token).
 *
 * Module:   spikes/anonymous-realtime (THROWAWAY, never imported by product code)
 * Serves:   FR-09, FR-13, AT-03 (synthetic data on a LOCAL stack only)
 */
import type { AddressInfo } from "node:net";
import { SpikeDb } from "./db";
import { readLocalEnv, type LocalEnv } from "./env";
import { mintCustomerToken } from "./jwt";
import { OrderHub } from "./order-hub";
import { createCustomerApi, type ApiStats } from "./server";

/** Option B re-checks open streams this often; short here so the revocation test is quick. A setting, not a decision. */
export const RECHECK_MS = 2_000;
/** Defaults for synthetic customers: long enough to outlive a one-minute run. */
const DEFAULT_TOKEN_TTL_SECONDS = 300;
const DEFAULT_SESSION_TTL_SECONDS = 600;

export interface Customer {
  orderId: string;
  sessionId: string;
  token: string;
}

export interface World {
  env: LocalEnv;
  db: SpikeDb;
  hub: OrderHub;
  apiUrl: string;
  apiStats: ApiStats;
  newCustomer(options?: { tokenTtlSeconds?: number; sessionTtlSeconds?: number }): Promise<Customer>;
  stop(): Promise<void>;
}

export const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

export async function waitFor(condition: () => boolean, timeoutMs: number, stepMs = 25): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  while (!condition()) {
    if (Date.now() > deadline) throw new Error(`condition not met within ${timeoutMs} ms`);
    await sleep(stepMs);
  }
}

export function loadLocalEnv(): LocalEnv | null {
  return readLocalEnv();
}

let ticketCounter = 0;

export async function startWorld(env: LocalEnv, recheckMs = RECHECK_MS): Promise<World> {
  const db = new SpikeDb(env);
  const hub = new OrderHub(env);
  await hub.connect();
  const { server, stats } = createCustomerApi({ db, hub, jwtSecret: env.JWT_SECRET, recheckMs });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const { port } = server.address() as AddressInfo;
  return {
    env,
    db,
    hub,
    apiUrl: `http://127.0.0.1:${port}`,
    apiStats: stats,
    async newCustomer(options = {}) {
      ticketCounter += 1;
      const order = await db.createOrder(`T${ticketCounter}`);
      const session = await db.createSession(order.id, options.sessionTtlSeconds ?? DEFAULT_SESSION_TTL_SECONDS);
      const token = mintCustomerToken(
        { sessionId: session.id, orderId: order.id, ttlSeconds: options.tokenTtlSeconds ?? DEFAULT_TOKEN_TTL_SECONDS },
        env.JWT_SECRET,
      );
      return { orderId: order.id, sessionId: session.id, token };
    },
    async stop() {
      hub.close();
      server.closeAllConnections();
      await new Promise<void>((resolve) => server.close(() => resolve()));
    },
  };
}
