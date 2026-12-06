/**
 * Security checks for the three live-update options against a LOCAL Supabase stack (spec "Security checks per option
 * (as tests)"): a token for order X never receives order Y; an expired or revoked token stops receiving; no way to learn
 * whether another order exists. Skipped, with a message, when spikes/anonymous-realtime/.env.local is missing.
 *
 * Module:   spikes/anonymous-realtime (THROWAWAY)
 * Serves:   FR-09, FR-13, AT-03, AT-04 · ADR-0006 safeguards (no enumeration, signed + revocable session, no listing)
 */
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { after, before, describe, it } from "node:test";
import { fetchOrder, openStream } from "./clients";
import { mintCustomerToken } from "./jwt";
import { RealtimeSocket, type BroadcastMessage } from "./realtime-client";
import { RECHECK_MS, loadLocalEnv, sleep, startWorld, waitFor, type World } from "./test-support";

const env = loadLocalEnv();
const skip = env ? false : "local stack not configured: see spikes/anonymous-realtime/README.md";
/** Realtime answers a refused join only after a few seconds (measured), so these tests need room. */
const SLOW = { timeout: 60_000 };

let world: World;
before(async () => {
  if (env) world = await startWorld(env);
});
after(async () => {
  if (env) await world.stop();
});

describe("AT-03 option A: polling a server route", { skip }, () => {
  it("a token reads its own order only; the route has no order parameter to change", async () => {
    const x = await world.newCustomer();
    await world.newCustomer();
    const response = await fetchOrder(world.apiUrl, x.token);
    assert.equal(response.status, 200);
    assert.equal(response.body.id, x.orderId);
  });

  it("ETag: unchanged order answers 304; after a change 200 with the new version", async () => {
    const x = await world.newCustomer();
    const first = await fetchOrder(world.apiUrl, x.token);
    assert.equal((await fetchOrder(world.apiUrl, x.token, first.etag)).status, 304);
    await world.db.bump(x.orderId);
    const changed = await fetchOrder(world.apiUrl, x.token, first.etag);
    assert.equal(changed.status, 200);
    assert.equal(changed.body.version, first.body.version + 1);
  });

  it("revoked session: the next poll is refused", async () => {
    const x = await world.newCustomer();
    assert.equal((await fetchOrder(world.apiUrl, x.token)).status, 200);
    await world.db.revokeSession(x.sessionId);
    assert.equal((await fetchOrder(world.apiUrl, x.token)).status, 401);
  });

  it("expired token, and expired session with a still-valid token: both refused", async () => {
    const shortToken = await world.newCustomer({ tokenTtlSeconds: 1 });
    const shortSession = await world.newCustomer({ sessionTtlSeconds: 1 });
    await sleep(1_500);
    assert.equal((await fetchOrder(world.apiUrl, shortToken.token)).status, 401);
    assert.equal((await fetchOrder(world.apiUrl, shortSession.token)).status, 401);
  });

  it("no existence oracle: forged, unknown, revoked and expired answers are byte-identical", async () => {
    const revoked = await world.newCustomer();
    await world.db.revokeSession(revoked.sessionId);
    const expired = await world.newCustomer({ sessionTtlSeconds: 1 });
    const someoneElse = await world.newCustomer();
    await sleep(1_200);
    const tokens = [
      "garbage",
      mintCustomerToken({ sessionId: randomUUID(), orderId: randomUUID(), ttlSeconds: 60 }, world.env.JWT_SECRET),
      // Correctly signed but with another order id in `oid`: the server trusts the session, not the claim.
      mintCustomerToken({ sessionId: randomUUID(), orderId: someoneElse.orderId, ttlSeconds: 60 }, world.env.JWT_SECRET),
      mintCustomerToken({ sessionId: someoneElse.sessionId, orderId: someoneElse.orderId, ttlSeconds: 60 }, "wrong-key-wrong-key-wrong-key-123"),
      revoked.token,
      expired.token,
    ];
    const answers = await Promise.all(tokens.map((t) => fetchOrder(world.apiUrl, t)));
    for (const answer of answers) assert.deepEqual({ status: answer.status, raw: answer.raw }, { status: 401, raw: answers[0]?.raw });
  });
});

describe("AT-03 option B: Server-Sent Events from a server route", { skip }, () => {
  it("a stream for order X receives X's changes and never Y's", async () => {
    const x = await world.newCustomer();
    const y = await world.newCustomer();
    const seen: string[] = [];
    const stream = openStream(world.apiUrl, x.token, (event) => seen.push(event.id));
    assert.equal(await stream.connected, 200);
    for (let i = 0; i < 3; i += 1) await world.db.bump(y.orderId);
    await world.db.bump(x.orderId);
    await waitFor(() => seen.length >= 2, 5_000); // initial state + one change
    await sleep(500);
    stream.close();
    assert.deepEqual(new Set(seen), new Set([x.orderId]));
  });

  it("revoked session: the open stream is closed within the recheck interval, and reconnecting is refused", SLOW, async () => {
    const x = await world.newCustomer();
    const stream = openStream(world.apiUrl, x.token, () => undefined);
    assert.equal(await stream.connected, 200);
    const revokedAt = Date.now();
    await world.db.revokeSession(x.sessionId);
    const reason = await stream.closed;
    assert.ok(Date.now() - revokedAt <= RECHECK_MS + 1_500, `closed after ${Date.now() - revokedAt} ms (${reason})`);
    assert.equal(await openStream(world.apiUrl, x.token, () => undefined).connected, 401);
  });

  it("expired token: the open stream is closed at exp, and reconnecting is refused", SLOW, async () => {
    const x = await world.newCustomer({ tokenTtlSeconds: 2 });
    const opened = Date.now();
    const stream = openStream(world.apiUrl, x.token, () => undefined);
    assert.equal(await stream.connected, 200);
    await stream.closed;
    assert.ok(Date.now() - opened <= 3_500, `closed after ${Date.now() - opened} ms`);
    assert.equal(await openStream(world.apiUrl, x.token, () => undefined).connected, 401);
  });

  it("no existence oracle: an invalid token gets the same 401 body as option A", async () => {
    const polled = await fetchOrder(world.apiUrl, "garbage");
    const streamed = openStream(world.apiUrl, "garbage", () => undefined);
    assert.equal(await streamed.connected, 401);
    assert.equal(await streamed.refusalBody, polled.raw);
  });
});

describe("AT-03 option C: Supabase Realtime Broadcast, private per-order topic", { skip }, () => {
  async function joined(token: string, orderId: string, messages: BroadcastMessage[] = []) {
    const socket = new RealtimeSocket(world.env.API_URL, world.env.ANON_KEY);
    await socket.connect();
    const result = await socket.join(`order:${orderId}`, token, (m) => messages.push(m));
    return { socket, result, messages };
  }

  it("a token for X joins order:X and receives X's changes, never Y's", SLOW, async () => {
    const x = await world.newCustomer();
    const y = await world.newCustomer();
    const { socket, result, messages } = await joined(x.token, x.orderId);
    assert.ok(result.ok, result.reason);
    for (let i = 0; i < 3; i += 1) await world.db.bump(y.orderId);
    await world.db.bump(x.orderId);
    await waitFor(() => messages.length >= 1, 10_000);
    await sleep(1_000);
    socket.close();
    assert.ok(messages.every((m) => m.topic === `order:${x.orderId}`), JSON.stringify(messages));
  });

  it("joining another order's topic is refused, with the same answer as a topic that does not exist", SLOW, async () => {
    const x = await world.newCustomer();
    const y = await world.newCustomer();
    const socket = new RealtimeSocket(world.env.API_URL, world.env.ANON_KEY);
    await socket.connect();
    const missingId = randomUUID();
    const [other, missing] = await Promise.all([
      socket.join(`order:${y.orderId}`, x.token, () => undefined),
      socket.join(`order:${missingId}`, x.token, () => undefined),
    ]);
    socket.close();
    assert.equal(other.ok, false);
    assert.equal(missing.ok, false);
    // The refusal names the requested topic and nothing else: identical once the id is masked.
    assert.equal(other.reason?.replace(y.orderId, "<id>"), missing.reason?.replace(missingId, "<id>"));
  });

  it("a token signed with another key is refused", SLOW, async () => {
    const x = await world.newCustomer();
    const forged = mintCustomerToken({ sessionId: x.sessionId, orderId: x.orderId, ttlSeconds: 60 }, "wrong-key-wrong-key-wrong-key-123");
    const { socket, result } = await joined(forged, x.orderId);
    socket.close();
    assert.equal(result.ok, false);
  });

  it("expired token: the joined channel is closed by Realtime at exp, and joining again is refused", SLOW, async () => {
    const x = await world.newCustomer({ tokenTtlSeconds: 3 });
    const opened = Date.now();
    const { socket, result } = await joined(x.token, x.orderId);
    assert.ok(result.ok, result.reason);
    await socket.channelClosed(`order:${x.orderId}`);
    assert.ok(Date.now() - opened <= 5_000, `closed after ${Date.now() - opened} ms`);
    const again = await socket.join(`order:${x.orderId}`, x.token, () => undefined);
    socket.close();
    assert.equal(again.ok, false);
  });

  it("revoked session: joining (or re-joining) is refused", SLOW, async () => {
    const x = await world.newCustomer();
    await world.db.revokeSession(x.sessionId);
    const { socket, result } = await joined(x.token, x.orderId);
    socket.close();
    assert.equal(result.ok, false);
  });

  it(
    "revoked session: an ALREADY-JOINED channel stops receiving",
    { ...SLOW, todo: "FINDING: Realtime checks the policy only at join; a joined channel keeps receiving until its token expires (see report)" },
    async () => {
      const x = await world.newCustomer();
      const { socket, result, messages } = await joined(x.token, x.orderId);
      assert.ok(result.ok, result.reason);
      await world.db.revokeSession(x.sessionId);
      await sleep(1_000);
      await world.db.bump(x.orderId);
      await sleep(3_000);
      socket.close();
      assert.equal(messages.length, 0, `received ${messages.length} message(s) after revocation`);
    },
  );
});
