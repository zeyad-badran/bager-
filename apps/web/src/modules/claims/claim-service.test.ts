/**
 * Tests for the claim service with a fake repository and an injected clock.
 *
 * Module:   claims
 * Serves:   AT-03 (identical failures, minimum response time, input limits, rate limit), AT-04,
 *           FR-08, FR-09, FR-13 · ADR-0006 · slice 03 item 2
 */
import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { describe, it } from "vitest";
import {
  createClaimService,
  type ClaimOrderInput,
  type ClaimOrderResult,
  type ClaimsRepository,
  type Clock,
  type CustomerOrderRecord,
} from "./claim-service";
import { CUSTOMER_SETTINGS } from "./settings";
import { createClaimHasher, createRandomToken, isWellFormedToken } from "./tokens";

const BRANCH_ID = "20000000-0000-4000-8000-000000000001";
const SESSION_ID = "40000000-0000-4000-8000-000000000001";
const DEVICE_ID = createRandomToken();
const IP = "203.0.113.7";
const MIN_MS = CUSTOMER_SETTINGS.minClaimResponseMs;

const ORDER: CustomerOrderRecord = {
  status: "ready",
  version: 3,
  ticketNumber: "42",
  restaurantName: "Alpha Burgers",
  branchName: "Alpha Downtown",
  timeZone: "Asia/Amman",
  locale: "ar",
  readyAt: "2026-12-06T11:32:00.000Z",
  ended: false,
  sessionExpiresAt: "2026-12-06T17:30:00.000Z",
};

/** A clock whose time moves only when the test (or the fake repository) says so. */
function fakeClock() {
  const state = { now: 1_000_000, slept: [] as number[] };
  const clock: Clock = {
    now: () => state.now,
    sleep: async (ms) => {
      state.slept.push(ms);
      state.now += ms;
    },
  };
  return { clock, state };
}

interface FakeOptions {
  claim?: ClaimOrderResult;
  /** Simulated database time for each call, in ms. */
  latencyMs?: number;
  throws?: Error;
  order?: CustomerOrderRecord | null;
}

function setup(options: FakeOptions = {}) {
  const { clock, state } = fakeClock();
  const calls: { method: string; args: unknown[] }[] = [];
  const answer = async <T>(method: string, args: unknown[], value: T): Promise<T> => {
    calls.push({ method, args });
    state.now += options.latencyMs ?? 0;
    if (options.throws) throw options.throws;
    return value;
  };
  const repository: ClaimsRepository = {
    getBranchIdentity: (...args) =>
      answer("getBranchIdentity", args, { restaurantName: "A", branchName: "B", timeZone: "UTC", locale: "en" }),
    claimOrder: (...args) => answer("claimOrder", args, options.claim ?? { outcome: "ok", retryAfterSeconds: null }),
    getCustomerOrder: (...args) => answer("getCustomerOrder", args, options.order === undefined ? ORDER : options.order),
    listCustomerDevices: (...args) =>
      answer("listCustomerDevices", args, [{ sessionId: SESSION_ID, createdAt: "2026-12-06T11:00:00.000Z", isThisDevice: true }]),
    revokeCustomerDevice: (...args) => answer("revokeCustomerDevice", args, true),
    endCustomerSession: (...args) => answer("endCustomerSession", args, true),
  };
  const hasher = createClaimHasher(randomBytes(32));
  const service = createClaimService({ repository, hasher, settings: CUSTOMER_SETTINGS, clock });
  return { service, calls, state, hasher };
}

const claimWith = (overrides: Record<string, unknown> = {}) => ({
  branchId: BRANCH_ID,
  ticketNumber: "42",
  deviceId: DEVICE_ID,
  clientIp: IP,
  currentSessionToken: null,
  ...overrides,
});

describe("AT-03 claim answers", () => {
  it("FR-08 a match returns a new well-formed session token", async () => {
    const { service } = setup();
    const answer = await service.claim(claimWith());
    assert.equal(answer.kind, "ok");
    assert.ok(answer.kind === "ok" && isWellFormedToken(answer.sessionToken));
  });

  it("the repository receives hashes and settings, never the raw token, device id or IP", async () => {
    const { service, calls, hasher } = setup();
    const previous = createRandomToken();
    const answer = await service.claim(claimWith({ currentSessionToken: previous }));
    const input = calls[0]?.args[0] as ClaimOrderInput;
    assert.ok(answer.kind === "ok");
    assert.ok(input.tokenHash.equals(hasher.hashSessionToken(answer.sessionToken)));
    assert.ok(input.deviceHash.equals(hasher.hashDeviceId(DEVICE_ID)));
    assert.ok(input.ipHash.equals(hasher.hashIp(IP)));
    assert.ok(input.previousTokenHash?.equals(hasher.hashSessionToken(previous)));
    assert.deepEqual(
      [input.ipLimit, input.deviceLimit, input.branchLimit, input.rateWindowMs, input.sessionTtlMs, input.deviceCap],
      [10, 10, 300, CUSTOMER_SETTINGS.rateLimits.windowMs, CUSTOMER_SETTINGS.sessionTtlMs, 5],
    );
    const serialized = JSON.stringify(input);
    for (const secret of [answer.sessionToken, DEVICE_ID, IP, previous]) assert.equal(serialized.includes(secret), false);
  });

  it("a malformed current session cookie is ignored (no previous session to replace)", async () => {
    const { service, calls } = setup();
    await service.claim(claimWith({ currentSessionToken: "garbage" }));
    assert.equal((calls[0]?.args[0] as ClaimOrderInput).previousTokenHash, null);
  });

  it("every failure is one identical answer, whatever the reason", async () => {
    const answers = await Promise.all([
      setup({ claim: { outcome: "failed", retryAfterSeconds: null } }).service.claim(claimWith()),
      setup().service.claim(claimWith({ branchId: "not-a-uuid" })),
      setup().service.claim(claimWith({ ticketNumber: "" })),
      setup().service.claim(claimWith({ ticketNumber: "   " })),
      setup().service.claim(claimWith({ ticketNumber: "x".repeat(21) })),
      setup().service.claim(claimWith({ ticketNumber: "42'; drop table orders" })),
      setup().service.claim(claimWith({ ticketNumber: 42 })),
      setup().service.claim(claimWith({ branchId: undefined })),
    ]);
    const bodies = new Set(answers.map((a) => JSON.stringify(a)));
    assert.deepEqual([...bodies], [JSON.stringify({ kind: "failed" })]);
  });

  it("input limits are checked before anything else: invalid input never reaches the database", async () => {
    for (const bad of [{ ticketNumber: "x".repeat(21) }, { ticketNumber: "4<2" }, { branchId: "x" }]) {
      const { service, calls } = setup();
      await service.claim(claimWith(bad));
      assert.equal(calls.length, 0, JSON.stringify(bad));
    }
  });

  it("accepts letters, digits, inner spaces and hyphens up to 20 characters, trimmed", async () => {
    const { service, calls } = setup();
    await service.claim(claimWith({ ticketNumber: "  A-12 b  " }));
    await service.claim(claimWith({ ticketNumber: "x".repeat(20) }));
    assert.deepEqual(calls.map((c) => (c.args[0] as ClaimOrderInput).ticketNumber), ["A-12 b", "x".repeat(20)]);
  });

  it("Arabic-Indic digits typed on an Arabic keyboard match the same order (٤٢ -> 42)", async () => {
    const { service, calls } = setup();
    await service.claim(claimWith({ ticketNumber: "٤٢" }));
    await service.claim(claimWith({ ticketNumber: "۴۲" }));
    assert.deepEqual(calls.map((c) => (c.args[0] as ClaimOrderInput).ticketNumber), ["42", "42"]);
  });

  it("a rate-limit refusal carries Retry-After seconds", async () => {
    const { service } = setup({ claim: { outcome: "rate_limited", retryAfterSeconds: 540 } });
    assert.deepEqual(await service.claim(claimWith()), { kind: "rate_limited", retryAfterSeconds: 540 });
  });

  it("AT-04 the device cap is its own answer (shown only after a match, by the database)", async () => {
    const { service } = setup({ claim: { outcome: "device_cap", retryAfterSeconds: null } });
    assert.deepEqual(await service.claim(claimWith()), { kind: "device_cap" });
  });
});

describe("AT-03 minimum claim response time (injected clock)", () => {
  const cases: [string, FakeOptions, Record<string, unknown>][] = [
    ["success", {}, {}],
    ["database failure answer", { claim: { outcome: "failed", retryAfterSeconds: null } }, {}],
    ["invalid input (no database call)", {}, { ticketNumber: "" }],
  ];
  for (const [label, options, overrides] of cases) {
    it(`${label}: an instant answer is padded to ${MIN_MS} ms`, async () => {
      const { service, state } = setup(options);
      const started = state.now;
      await service.claim(claimWith(overrides));
      assert.equal(state.now - started, MIN_MS);
    });
  }

  it("a slow database answer is padded only by the remainder", async () => {
    const { service, state } = setup({ latencyMs: 120 });
    await service.claim(claimWith());
    assert.deepEqual(state.slept, [MIN_MS - 120]);
  });

  it("an answer slower than the minimum is not delayed further", async () => {
    const { service, state } = setup({ latencyMs: MIN_MS + 50 });
    await service.claim(claimWith());
    assert.deepEqual(state.slept, []);
  });

  it("a repository error is padded too, then rethrown", async () => {
    const { service, state } = setup({ throws: new Error("database down") });
    const started = state.now;
    await assert.rejects(service.claim(claimWith()), /database down/);
    assert.equal(state.now - started, MIN_MS);
  });
});

describe("FR-13 status read", () => {
  it("returns only the customer's own order fields, the server's poll interval and an ETag", async () => {
    const { service, calls } = setup();
    const view = await service.readOrder(createRandomToken());
    assert.deepEqual(view, {
      body: {
        status: "ready",
        ticketNumber: "42",
        restaurantName: "Alpha Burgers",
        branchName: "Alpha Downtown",
        readyAt: "2026-12-06T11:32:00.000Z",
        timeZone: "Asia/Amman",
        locale: "ar",
        ended: false,
        pollAfterMs: CUSTOMER_SETTINGS.pollIntervalMs,
      },
      etag: '"3-ready-0"',
    });
    assert.equal(calls[0]?.args[1], CUSTOMER_SETTINGS.graceAfterCloseMs);
  });

  it("the ETag changes with status, version and the ended flag", async () => {
    const etag = async (order: CustomerOrderRecord) => (await setup({ order }).service.readOrder(createRandomToken()))?.etag;
    const tags = new Set([
      await etag(ORDER),
      await etag({ ...ORDER, version: 4 }),
      await etag({ ...ORDER, status: "collected", version: 4, ended: true }),
    ]);
    assert.equal(tags.size, 3);
  });

  it("a missing or malformed token is refused without a database call", async () => {
    for (const token of [null, "", "short", "x".repeat(43) + "y"]) {
      const { service, calls } = setup();
      assert.equal(await service.readOrder(token), null);
      assert.equal(calls.length, 0);
    }
  });

  it("a session the database no longer resolves is refused", async () => {
    assert.equal(await setup({ order: null }).service.readOrder(createRandomToken()), null);
  });
});

describe("FR-09 / AT-04 devices", () => {
  it("lists the devices of the caller's own order", async () => {
    const { service } = setup();
    assert.deepEqual(await service.listDevices(createRandomToken()), [
      { id: SESSION_ID, createdAt: "2026-12-06T11:00:00.000Z", isThisDevice: true },
    ]);
  });

  it("an empty list means the caller's own session is gone: refused (null)", async () => {
    const { service } = setup();
    assert.equal(await service.listDevices(null), null);
  });

  it("revoking a non-UUID target is false without a database call", async () => {
    const { service, calls } = setup();
    assert.equal(await service.revokeDevice(createRandomToken(), "../../etc"), false);
    assert.equal(calls.length, 0);
  });

  it("revoking passes the hashed caller token, the target and the grace period", async () => {
    const { service, calls, hasher } = setup();
    const token = createRandomToken();
    assert.equal(await service.revokeDevice(token, SESSION_ID), true);
    const [tokenHash, target, grace] = calls[0]?.args ?? [];
    assert.ok((tokenHash as Buffer).equals(hasher.hashSessionToken(token)));
    assert.deepEqual([target, grace], [SESSION_ID, CUSTOMER_SETTINGS.graceAfterCloseMs]);
  });

  it("leaving with no or a malformed token does nothing", async () => {
    const { service, calls } = setup();
    await service.leave(null);
    await service.leave("bad");
    assert.equal(calls.length, 0);
  });
});

describe("FR-07 branch identity", () => {
  it("a non-UUID branch id gives the same empty answer as an unknown branch, without a database call", async () => {
    const { service, calls } = setup();
    assert.equal(await service.getBranchIdentity("not-a-uuid"), null);
    assert.equal(calls.length, 0);
  });
});
