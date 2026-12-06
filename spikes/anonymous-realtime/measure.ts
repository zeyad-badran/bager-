/**
 * Measures the three options with the same fake "order changed" trigger: 20 simulated customers, one-minute run, one
 * change per second (round robin), one customer offline for 15 s in the middle.
 * Run: pnpm exec tsx spikes/anonymous-realtime/measure.ts [A|B|C|all] [--clients 20] [--seconds 60] [--poll-ms 2000]
 *
 * Module:   spikes/anonymous-realtime (THROWAWAY, never imported by product code)
 * Serves:   FR-13, AT-08 · spike scope (p50/p95 commit → receive, requests per minute, reconnect, cost drivers)
 * Method:   commit time = database clock at the end of `bump` (just before commit), moved onto this machine's clock with
 *           the median offset seen across all bump calls (NTP-style midpoint). Delay = first time the client saw that
 *           version − commit time.
 */
import { fetchOrder, openStream } from "./clients";
import { readLocalEnv } from "./env";
import { RealtimeSocket } from "./realtime-client";
import { summarize } from "./stats";
import { sleep, startWorld, type Customer, type World } from "./test-support";

type Option = "A" | "B" | "C";
const args = process.argv.slice(2);
const flag = (name: string, fallback: number) => {
  const index = args.indexOf(`--${name}`);
  return index === -1 ? fallback : Number(args[index + 1]);
};
const CLIENTS = flag("clients", 20);
const SECONDS = flag("seconds", 60);
const POLL_MS = flag("poll-ms", 2_000);
const BUMP_EVERY_MS = 1_000;
const WARMUP_MS = 3_000;
/** Customer 0 drops off the network for this window (seconds from the start of the run). */
const OFFLINE_FROM_S = 20;
const OFFLINE_FOR_S = 15;
const MS_PER_MINUTE = 60_000;

interface Bump {
  orderId: string;
  version: number;
  before: number;
  after: number;
  dbTimeMs: number;
}

/** first time each customer saw each version: orderId → version → ms */
type Seen = Map<string, Map<number, number>>;

function record(seen: Seen, orderId: string, version: number, at: number): void {
  const versions = seen.get(orderId) ?? new Map<number, number>();
  if (!versions.has(version)) versions.set(version, at);
  seen.set(orderId, versions);
}

/** A running customer for one option: start, go offline, come back, stop, and a cost counter. */
interface Driver {
  start(): Promise<void>;
  offline(): void;
  online(): Promise<void>;
  stop(): void;
  units(): number;
}

function pollingDriver(world: World, customer: Customer, seen: Seen): Driver {
  let etag: string | null = null;
  let timer: ReturnType<typeof setTimeout> | null = null;
  let requests = 0;
  // A poll in flight when the phone goes offline must not schedule the next one.
  let active = false;
  const loop = async () => {
    requests += 1;
    const answer = await fetchOrder(world.apiUrl, customer.token, etag).catch(() => null);
    if (answer?.status === 200) {
      etag = answer.etag;
      record(seen, customer.orderId, answer.body.version, Date.now());
    }
    if (active) timer = setTimeout(loop, POLL_MS);
  };
  const halt = () => {
    active = false;
    if (timer) clearTimeout(timer);
  };
  return {
    // Random start so 20 phones do not poll in lock-step.
    start: async () => {
      active = true;
      timer = setTimeout(loop, Math.random() * POLL_MS);
    },
    offline: halt,
    online: async () => {
      active = true;
      void loop();
    },
    stop: halt,
    units: () => requests,
  };
}

function sseDriver(world: World, customer: Customer, seen: Seen): Driver {
  let stream: ReturnType<typeof openStream> | null = null;
  let connects = 0;
  const open = async () => {
    connects += 1;
    stream = openStream(world.apiUrl, customer.token, (e) => record(seen, customer.orderId, e.version, e.receivedAt));
    await stream.connected;
  };
  return { start: open, offline: () => stream?.close(), online: open, stop: () => stream?.close(), units: () => connects };
}

function realtimeDriver(world: World, customer: Customer, seen: Seen): Driver {
  let socket: RealtimeSocket | null = null;
  let frames = 0;
  const open = async () => {
    socket = new RealtimeSocket(world.env.API_URL, world.env.ANON_KEY);
    await socket.connect();
    const joined = await socket.join(`order:${customer.orderId}`, customer.token, (m) =>
      record(seen, customer.orderId, Number(m.payload.version), m.receivedAt),
    );
    if (!joined.ok) throw new Error(`join refused: ${joined.reason ?? ""}`);
  };
  const drop = () => {
    frames += socket?.framesIn ?? 0;
    socket?.close();
  };
  return { start: open, offline: drop, online: open, stop: drop, units: () => frames };
}

const DRIVERS = { A: pollingDriver, B: sseDriver, C: realtimeDriver };

async function run(option: Option) {
  const env = readLocalEnv();
  if (!env) throw new Error("missing spikes/anonymous-realtime/.env.local (see README)");
  const world = await startWorld(env);
  const customers = await Promise.all(Array.from({ length: CLIENTS }, () => world.newCustomer()));
  const seen: Seen = new Map();
  const drivers = customers.map((c) => DRIVERS[option](world, c, seen));
  await Promise.all(drivers.map((d) => d.start()));
  // Warm-up: the first private join starts Realtime's database replication, which takes seconds once.
  for (const c of customers) await world.db.bump(c.orderId);
  await sleep(WARMUP_MS);
  const before = { ...world.apiStats };

  const bumps: Bump[] = [];
  const offlineCustomer = customers[0] as Customer;
  let offlineRecovered: number | null = null;
  const startedAt = Date.now();
  for (let tick = 0; Date.now() - startedAt < SECONDS * 1000; tick += 1) {
    const elapsed = (Date.now() - startedAt) / 1000;
    if (tick === OFFLINE_FROM_S) drivers[0]?.offline();
    if (tick === OFFLINE_FROM_S + 2) await doBump(world, offlineCustomer.orderId, bumps); // a change while offline
    if (tick === OFFLINE_FROM_S + OFFLINE_FOR_S) {
      const back = Date.now();
      await drivers[0]?.online();
      offlineRecovered = back;
    }
    const target = customers[tick % customers.length] as Customer;
    if (!(target === offlineCustomer && elapsed >= OFFLINE_FROM_S && elapsed < OFFLINE_FROM_S + OFFLINE_FOR_S)) {
      await doBump(world, target.orderId, bumps);
    }
    await sleep(Math.max(0, startedAt + (tick + 1) * BUMP_EVERY_MS - Date.now()));
  }
  await sleep(Math.max(POLL_MS, 2_000)); // let the last changes arrive
  const durationMin = (Date.now() - startedAt) / MS_PER_MINUTE;
  drivers.forEach((d) => d.stop());
  const units = drivers.reduce((sum, d) => sum + d.units(), 0);
  await world.stop();
  return report(option, bumps, seen, offlineCustomer.orderId, offlineRecovered, units, durationMin, world, before);
}

async function doBump(world: World, orderId: string, bumps: Bump[]) {
  const before = Date.now();
  const result = await world.db.bump(orderId);
  bumps.push({ orderId, version: result.version, before, after: Date.now(), dbTimeMs: result.db_time_ms });
}

function report(
  option: Option, bumps: Bump[], seen: Seen, offlineOrder: string, offlineBack: number | null,
  units: number, durationMin: number, world: World, before: World["apiStats"],
) {
  const offsets = bumps.map((b) => b.dbTimeMs - (b.before + b.after) / 2).sort((a, b) => a - b);
  const offset = offsets[Math.floor(offsets.length / 2)] ?? 0;
  const delays: number[] = [];
  let missed = 0;
  for (const bump of bumps.filter((b) => b.orderId !== offlineOrder)) {
    const versions = seen.get(bump.orderId);
    const firstSeen = Math.min(...[...(versions?.entries() ?? [])].filter(([v]) => v >= bump.version).map(([, at]) => at));
    if (!Number.isFinite(firstSeen)) missed += 1;
    else delays.push(Math.round(firstSeen - (bump.dbTimeMs - offset)));
  }
  const offlineBumps = bumps.filter((b) => b.orderId === offlineOrder);
  const offlineLatest = offlineBumps.filter((b) => offlineBack === null || b.after < offlineBack).at(-1);
  const offlineSeen = offlineLatest ? seen.get(offlineOrder)?.get(offlineLatest.version) : undefined;
  const stats = world.apiStats;
  return {
    option,
    clients: CLIENTS,
    seconds: SECONDS,
    pollMs: option === "A" ? POLL_MS : null,
    changes: bumps.length,
    delayMs: summarize(delays),
    missedUpdates: missed,
    rpcMedianMs: summarize(bumps.map((b) => b.after - b.before)).p50,
    clockOffsetMs: Math.round(offset),
    offline: {
      changeWhileOfflineVersion: offlineLatest?.version ?? null,
      recoveredAfterReconnectMs: offlineSeen !== undefined && offlineBack !== null ? Math.round(offlineSeen - offlineBack) : null,
    },
    cost: {
      unitsPerMinute: Math.round(units / durationMin),
      unit: option === "A" ? "HTTP polls" : option === "B" ? "stream connects" : "WebSocket frames received",
      serverRequestsPerMinute: Math.round((stats.requests - before.requests) / durationMin),
      notModifiedPerMinute: Math.round((stats.notModified - before.notModified) / durationMin),
      sseEventsPerMinute: Math.round((stats.eventsSent - before.eventsSent) / durationMin),
      openConnections: option === "A" ? 0 : CLIENTS,
    },
  };
}

const which = (args[0] ?? "all").toUpperCase();
const options: Option[] = which === "ALL" ? ["A", "B", "C"] : [which as Option];
async function main() {
  for (const option of options) console.log(JSON.stringify(await run(option)));
}
main().catch((error: unknown) => {
  console.error(error);
  process.exit(1);
});
