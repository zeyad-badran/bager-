/**
 * Tests for the dispatcher loop: claim, send, complete or fail, until nothing is due or the time budget is used.
 * Fakes stand in for the database and the push service; the real ones are exercised by the local end-to-end run.
 *
 * Module:   notifications (supabase/functions/_shared)
 * Serves:   FR-12, AT-05, AT-07, AT-11 · blueprint §7.4 · ADR-0004 · slice 06a item 2
 */
import { describe, expect, it } from "vitest";
import {
  runDispatch,
  type AttemptResult,
  type ClaimedDelivery,
  type DispatchRepository,
  type FailureReport,
  type PushSender,
} from "./dispatcher.ts";
import { PUSH_SETTINGS } from "./settings.ts";

function delivery(id: string, overrides: Partial<ClaimedDelivery> = {}): ClaimedDelivery {
  return {
    deliveryId: id,
    attempts: 1,
    orderId: "30000000-0000-4000-8000-000000000003",
    endpoint: `https://fcm.googleapis.com/fcm/send/${id}`,
    p256dh: `B${"k".repeat(86)}`,
    auth: "a".repeat(22),
    locale: "en",
    ticketNumber: "55",
    ...overrides,
  };
}

/** A fake repository that hands out the given batches in order, then nothing. */
function fakeRepository(batches: ClaimedDelivery[][]) {
  const calls = { claims: 0, completed: [] as [string, number][], failed: [] as [string, FailureReport][], purged: [] as number[] };
  const repository: DispatchRepository = {
    async claimBatch(args) {
      expect(args).toEqual({
        limit: PUSH_SETTINGS.batchSize,
        leaseSeconds: PUSH_SETTINGS.leaseMs / 1_000,
        maxAttempts: PUSH_SETTINGS.maxAttempts,
        ttlSeconds: PUSH_SETTINGS.pushTtlMs / 1_000,
      });
      calls.claims += 1;
      return batches.shift() ?? [];
    },
    async complete(id, status) {
      calls.completed.push([id, status]);
      return true;
    },
    async fail(id, report) {
      calls.failed.push([id, report]);
      return report.outcome === "retry" ? "failed" : "dead";
    },
    async purge(olderThanSeconds) {
      calls.purged.push(olderThanSeconds);
      return { subscriptionsDeleted: 0, deliveriesDeleted: 0, subscriptionsDisabled: 0 };
    },
  };
  return { repository, calls };
}

/** A fake push service answering per endpoint. */
function fakeSender(answer: (endpoint: string) => AttemptResult | Error) {
  const sent: string[] = [];
  const sender: PushSender = {
    async send(target) {
      sent.push(target.endpoint);
      const result = answer(target.endpoint);
      if (result instanceof Error) throw result;
      return result;
    },
  };
  return { sender, sent };
}

const base = { settings: PUSH_SETTINGS, now: () => 0, random: () => 0, log: () => {} };

describe("FR-12 / AT-07 dispatcher loop", () => {
  it("sends each claimed delivery and records the outcome the classifier chose", async () => {
    const { repository, calls } = fakeRepository([[delivery("ok"), delivery("busy"), delivery("gone"), delivery("bad")]]);
    const { sender } = fakeSender((endpoint) => {
      if (endpoint.endsWith("/ok")) return { kind: "response", status: 201 };
      if (endpoint.endsWith("/busy")) return { kind: "response", status: 503, retryAfterMs: 30_000 };
      if (endpoint.endsWith("/gone")) return { kind: "response", status: 410 };
      return { kind: "response", status: 400 };
    });

    const counts = await runDispatch({ ...base, repository, sender, sweep: false });

    expect(calls.completed).toEqual([["ok", 201]]);
    expect(Object.fromEntries(calls.failed)).toEqual({
      busy: { outcome: "retry", httpStatus: 503, errorCode: "http_503", retryDelayMs: 30_000, maxAttempts: 6 },
      gone: { outcome: "gone", httpStatus: 410, errorCode: "http_410", retryDelayMs: null, maxAttempts: 6 },
      bad: { outcome: "permanent", httpStatus: 400, errorCode: "http_400", retryDelayMs: null, maxAttempts: 6 },
    });
    expect(counts).toMatchObject({ batches: 1, claimed: 4, accepted: 1, retrying: 1, dead: 2, errors: 0 });
  });

  it("AT-11 SSRF guard: an endpoint off the allowlist is never called and is rejected", async () => {
    const { repository, calls } = fakeRepository([[delivery("x", { endpoint: "https://169.254.169.254/latest/meta-data" })]]);
    const { sender, sent } = fakeSender(() => ({ kind: "response", status: 201 }));

    await runDispatch({ ...base, repository, sender, sweep: false });

    expect(sent).toEqual([]);
    expect(calls.failed).toEqual([["x", { outcome: "rejected", httpStatus: null, errorCode: "endpoint_rejected", retryDelayMs: null, maxAttempts: 6 }]]);
  });

  it("a sender that throws is treated as a network error and retried with back-off", async () => {
    const { repository, calls } = fakeRepository([[delivery("boom", { attempts: 2 })]]);
    const { sender } = fakeSender(() => new Error("socket hang up"));

    await runDispatch({ ...base, repository, sender, sweep: false });

    expect(calls.failed).toEqual([["boom", { outcome: "retry", httpStatus: null, errorCode: "network", retryDelayMs: 2_000, maxAttempts: 6 }]]);
  });

  it("keeps claiming batches until one comes back empty", async () => {
    const { repository, calls } = fakeRepository([[delivery("a")], [delivery("b")], []]);
    const { sender, sent } = fakeSender(() => ({ kind: "response", status: 201 }));

    const counts = await runDispatch({ ...base, repository, sender, sweep: false });

    expect(sent).toHaveLength(2);
    expect(calls.claims).toBe(3);
    expect(counts.batches).toBe(2);
  });

  it("stops claiming once the time budget is used up", async () => {
    let clock = 0;
    const { repository, calls } = fakeRepository([[delivery("a")], [delivery("b")], [delivery("c")]]);
    const { sender } = fakeSender(() => {
      clock += PUSH_SETTINGS.timeBudgetMs; // each send "takes" the whole budget
      return { kind: "response", status: 201 };
    });

    await runDispatch({ ...base, now: () => clock, repository, sender, sweep: false });

    expect(calls.claims).toBe(1);
  });

  it("one delivery's database error does not stop the others (its lease runs out and it is retried later)", async () => {
    const { repository, calls } = fakeRepository([[delivery("a"), delivery("b")]]);
    repository.complete = async (id, status) => {
      if (id === "a") throw new Error("connection reset");
      calls.completed.push([id, status]);
      return true;
    };
    const { sender } = fakeSender(() => ({ kind: "response", status: 201 }));

    const counts = await runDispatch({ ...base, repository, sender, sweep: false });

    expect(calls.completed).toEqual([["b", 201]]);
    expect(counts).toMatchObject({ accepted: 1, errors: 1 });
  });

  it("the sweep also purges old push data with the purge setting (in seconds); a trigger call does not", async () => {
    const sweep = fakeRepository([]);
    await runDispatch({ ...base, repository: sweep.repository, sender: fakeSender(() => ({ kind: "response", status: 201 })).sender, sweep: true });
    expect(sweep.calls.purged).toEqual([PUSH_SETTINGS.purgeAfterMs / 1_000]);

    const trigger = fakeRepository([]);
    await runDispatch({ ...base, repository: trigger.repository, sender: fakeSender(() => ({ kind: "response", status: 201 })).sender, sweep: false });
    expect(trigger.calls.purged).toEqual([]);
  });

  it("logs counts and codes only: never an endpoint, key, ticket number or payload", async () => {
    const lines: string[] = [];
    const { repository } = fakeRepository([[delivery("secret-endpoint-id", { ticketNumber: "T-777" })]]);
    repository.complete = async () => {
      throw new Error("https://fcm.googleapis.com/fcm/send/secret-endpoint-id");
    };
    const { sender } = fakeSender(() => ({ kind: "response", status: 201 }));

    await runDispatch({ ...base, repository, sender, sweep: true, log: (line) => lines.push(line) });

    const text = lines.join("\n");
    expect(lines.length).toBeGreaterThan(0);
    for (const line of lines) expect(() => JSON.parse(line)).not.toThrow();
    expect(text).not.toMatch(/secret-endpoint-id|https:|T-777|kkkk|aaaa/);
  });
});
