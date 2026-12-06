# Spike report: anonymous customer live updates (evidence for ADR-0001 follow-up and ADR-0006)

- Spec: [`docs/prompts/spike-anonymous-realtime.md`](../prompts/spike-anonymous-realtime.md)
- Code and exact commands: [`spikes/anonymous-realtime/`](../../spikes/anonymous-realtime) ([README](../../spikes/anonymous-realtime/README.md)); throwaway, never imported by product code
- Serves: FR-09, FR-13, AT-03, AT-04, AT-08 · blueprint §6, §7.5, §9 · ADR-0001, ADR-0006
- Date and machine: 2026-12-06, Windows 11, Node 24.18.0, Docker Desktop. Local Supabase from CLI 3.2.0
  (Realtime v2.167.0, PostgREST v14.18, Postgres 17.12). Synthetic data only.
- Local stack: run from a **scratch copy** of `supabase/` with ports moved to 553xx and project id `bager-scratch`, because
  another local Supabase project on this PC holds 54321–54327 (it was not touched). Nothing in `supabase/migrations/` or the
  repo's `supabase/config.toml` changed.
- Status: **evidence only**. No ADR is changed.

## The three options and the shared design

Every option uses the same **customer session token**, matching ADR-0006:
- An HS256 JWT with `role: "anon"` and the claims `sid` (session id), `oid` (order id, used only to name the topic) and `exp`.
- The **session row** decides access, so revoking the row cuts it.
- Every option uses the same change trigger: `spike_realtime.bump()` changes the order and calls `realtime.send()` to the
  private topic `order:<id>`, in **one transaction**.

| | How the phone gets updates | Who talks to Supabase |
|---|---|---|
| **A** | Polls `GET /api/order` every N s with `Authorization: Bearer <token>`. ETag `"v<version>"` gives a 304 when nothing changed | Only the server (service role, through PostgREST) |
| **B** | Holds `GET /api/order/stream` (Server-Sent Events). The server keeps **one** Realtime connection with the service role, joins the topics of orders with open streams, and forwards changes. Each stream re-checks its session every `RECHECK_MS` and ends at `exp` | Only the server |
| **C** | Opens its own WebSocket to Supabase Realtime and joins the **private** topic `order:<id>` with the token. A policy on `realtime.messages` lets an `anon` JWT receive a topic only if its `sid` is an active session of that topic's order | The phone, directly (with the token and the public anon key) |

None of the routes takes an order id: the order comes from the session. There is no endpoint that lists or searches orders.

## Security checks (tests: `security.test.ts`, against the local stack)

Result of the full run: `pnpm exec tsx --test --test-concurrency=1 "spikes/anonymous-realtime/**/*.test.ts"` gives **24 pass, 0 fail, 1 todo**.
That is 10 unit tests plus 15 security tests. The `todo` is the finding in C3 below.

| Check (spec) | A: polling | B: SSE | C: Realtime private Broadcast |
|---|---|---|---|
| Token for X never receives Y | ✅ The route has no order parameter; it always answers X | ✅ The stream for X got only X's changes while Y changed 3 times | ✅ It got only X's changes; joining `order:Y` with X's token is **refused** |
| Expired token stops | ✅ 401. An expired session with a still-valid token also gets 401 | ✅ The open stream closed at `exp` (within 3.5 s of a 2 s token); reconnecting gets 401 | ✅ Realtime closed the joined channel at `exp` (system message "Token has expired 0 seconds ago"); joining again is refused |
| Revoked token stops | ✅ The next poll gets 401 | ✅ The open stream closed within `RECHECK_MS` (2 s in the test); reconnecting gets 401 | ⚠️ **Joining again is refused, but an already-joined channel kept receiving after revocation** (finding C3) |
| No way to learn whether another order exists | ✅ Garbage, unknown session, correct signature with another order's `oid`, wrong key, revoked and expired all return a **byte-identical** 401 | ✅ The same 401 body as A | ✅ Joining another order and joining a random UUID get the **same refusal**: the text names only the requested topic. A forged key is refused too |

## Measurements (`measure.ts`, 20 simulated customers, one-minute run per option)

**Method:**
- **Load:** one order change per second, round robin over the 20 orders (60 changes per run; 57 per run count towards
  latency, because customer 0's changes are scored separately in the offline test).
- **Commit time:** the database clock at the end of `bump`, mapped onto this machine's clock with the median offset across all
  calls (midpoint method; the measured offset was 7–8 ms).
- **Delay:** the moment the client first saw that version, minus the commit time.
- **Offline test:** customer 0 drops off the network for 15 s in the middle of the run (socket or stream closed abruptly, polling
  paused), its order changes while it is offline, and then it reconnects.
- **Repeats:** B and C were run twice. A was rerun after fixing a bug in the measurement script (a poll in flight kept
  polling after "offline"); only the rerun numbers are shown.

| Option | Run | p50 delay | p95 | max | Missed updates | Requests to our server / min | Open connections | Change made while offline |
|---|---|---|---|---|---|---|---|---|
| A, poll every 2 s | 1 | 958 ms | 1,973 ms | 2,001 ms | 0 | 581 (523 of them 304) | 0 | seen **28 ms** after reconnect (first poll) |
| A, poll every 5 s | 1 | 3,339 ms | 4,684 ms | 4,898 ms | 0 | 236 (173 of them 304) | 0 | seen 13 ms after reconnect |
| B, SSE | 1 | 13 ms | 19 ms | 22 ms | 0 | ~1 (reconnects only); 58 events sent | 20 to us, plus 1 from our server to Realtime | seen 32 ms after reconnect (current state is sent on connect) |
| B, SSE | 2 | 12 ms | 25 ms | 27 ms | 0 | ~1; 58 events sent | 20 + 1 | seen 26 ms after reconnect |
| C, Realtime | 1 | 13 ms | 17 ms | 45 ms | 0 | 0 | 20 directly to Supabase Realtime | **never seen** (no replay), until the next change |
| C, Realtime | 2 | 12 ms | 36 ms | 48 ms | 0 | 0 | 20 to Realtime | **never seen** |

Other numbers:
- The change RPC took 23–24 ms (median).
- In C, each phone received about 6.7 WebSocket frames per minute: changes, the heartbeat replies every 25 s, and the join reply.
- **Warm-up:** the first private join starts Realtime's database replication. In a probe, the first broadcast arrived about
  8 s late. Steady state is shown above, after a warm-up.
- **Slow refusals:** Realtime answered a **refused** join only after about **5 s** each. An accepted join took about 35 ms.

How to read the polling numbers: the delay is spread between 0 and the poll interval. Each order changed every 20 s, which is a
multiple of both intervals, so each customer's poll phase repeats. The 57 samples behave more like 20 independent ones, so
treat A's p50 as roughly half the interval and its p95 as roughly the interval.

## Findings

**A: polling the route**
1. **A1.** The simplest option, and the one that matches ADR-0006 most directly. Every request re-checks signature, expiry and the
   session row, so expiry and revocation take effect at the **next poll**. Missing a change while offline is impossible: the next
   poll returns the current state.
2. **A2.** The delay is the interval. 2 s gives p95 ≈ 2 s; 5 s gives p95 ≈ 4.7 s. The blueprint has a **sub-second target only
   for the staff dashboard** (§6), none for the customer page. Background notification is Web Push's job (§7.5).
3. **A3.** Cost is linear in open pages × 60 / interval. 20 open pages at 2 s gave about **600 requests per minute**, each doing
   one database call (the session lookup plus the order in one RPC). 90 % were 304s, so the bytes are small but the request
   count isn't. Pausing polls while the page is hidden (`visibilitychange`) removes most of it, because a phone in a pocket is
   covered by Web Push.

**B: Server-Sent Events**
1. **B1.** Latency is as good as C: p50 12–13 ms, p95 under 30 ms. The customer still only talks to our route, so ADR-0006 holds,
   and the current state is sent on every (re)connect, so nothing is lost while offline.
2. **B2.** Revocation latency equals the re-check interval, and each open stream costs **one database call per interval**. At
   2 s, that is as many database calls as polling every 2 s. A longer interval (for example 30 s) or a "session revoked" signal
   on the server's Realtime connection would cut it. Expiry is exact (a timer).
3. **B3.** It needs **long-lived connections** on the server: the SSE streams, plus a Realtime connection per server instance.
   That is a hosting question (ADR-0003 is still Proposed). Serverless functions have duration limits, and proxies may buffer
   SSE. Neither was tested here.

**C: Supabase Realtime Broadcast, private topic**
1. **C1.** Fast and our server isn't involved. But the phone talks to Supabase directly, which ADR-0006's "reads go through
   server routes" rules out. **Adopting C would mean changing ADR-0006.**
2. **C2. No replay.** A change that happens while the phone is offline or asleep is lost. The page stays stale until the next
   change, so **C still needs route A** to load the state on (re)join.
3. **C3. Revocation is not enforced on a joined channel.** Realtime checks the `realtime.messages` policy only when a channel is
   joined (and when a client sends a new access token, which a client can choose not to do). A revoked session kept receiving
   until its **token expired**, so for C the revocation delay is the token lifetime.
   - Mitigation: very short tokens (for example 5 minutes) refreshed through a server route that checks the session.
   - That adds a request loop much like A's, only slower.
4. **C4. It needs a schema change** (the spec's stop condition). As you instructed, nothing went into `supabase/migrations/`.
   The spike applied local-only SQL instead. A real version would need a reviewed migration (an RLS/auth change, so an owner gate)
   containing:
   1. A customer-session table, or the claim slice's session table, with `expires_at` and `revoked_at`.
   2. A security-definer helper, like `can_receive(topic)` here, that compares `auth.jwt() ->> 'sid'` with an active session of
      that topic's order.
   3. A policy on `realtime.messages` `for select to anon using (extension = 'broadcast' and <helper>(realtime.topic()))`.
   4. `realtime.send(<status, version>, 'order_changed', 'order:' || id, true)` inside `transition_order()`, so the broadcast is
      in the same transaction as READY. The payload must never include the ticket number.
5. **C5. Token signing.**
   - Realtime accepts only JWTs that the project can verify. The spike signs with the local stack's HS256 JWT secret.
   - Hosted projects are moving to asymmetric signing keys, so minting customer tokens could need the legacy secret or a
     third-party-auth setup. **Check this before choosing C.**
   - The token uses `role: "anon"`, so in PostgREST it grants nothing beyond the public anon key. The spike exposed its own schema
     to the local REST API only for the harness; a product would not.
6. **C6. Slow refusals.** A refused join takes about 5 s, an accepted one about 35 ms. That timing doesn't reveal whether
   **another** order exists (both of those cases are refused). It only shows whether the token itself is valid for the topic,
   which the holder already knows.

**Cost drivers**

| | A | B | C |
|---|---|---|---|
| Our server | 1 request + 1 DB call per open page per interval | 1 long-lived connection per open page; 1 DB call per stream per re-check; events fanned out | Only a token refresh route (if C3 is mitigated) |
| Supabase | PostgREST/DB calls (as in the A column) | 1 Realtime connection per server instance; messages = changes | **1 Realtime connection per open page**; messages = changes × listeners; Realtime quotas (concurrent connections, messages per month) apply per plan. Not checked against current published limits; verify before choosing |
| Hosting needs | Any (fits serverless) | Long-lived processes (ADR-0003/0004) | None beyond A's route for the initial state |

## Recommendation (for Claude chat and the owner; not a decision)

1. **Build the customer page on option A first:** `GET` a server route with the session token and ETag.
   - Poll about every 2 s while the page is **visible**, and pause when hidden.
   - Poll at once on `visibilitychange`, `online` and focus.
   - This is exactly ADR-0006, works on any hosting, can't miss state after sleep, and makes revocation and expiry take effect
     at the next request.
   - It is needed under every option anyway, as the initial load and the recovery path.
2. **Keep B as the upgrade path** if the customer page needs sub-second updates. Its contract and security model are the same
   as A's: same token, same session check, a different transport. It becomes cheap once hosting supports long-lived connections
   (decide in ADR-0003/0004). Use a longer re-check or a revocation signal so that streams don't cost a database call every few seconds.
3. **Don't use C for anonymous customers now.** It would need an ADR-0006 change (direct client connection) and an RLS/auth
   migration. It can't revoke a joined channel except by token expiry, and it still needs A for recovery.
   - C looks like a natural fit for the **staff dashboard**: authenticated users whom RLS already models, with a blueprint
     target under 1 s. That wasn't tested here and would be its own spec.

## Not tested

- **Real mobile networks and real phones:** radio wake-up, NAT timeouts, carrier proxies. Phone sleep was **simulated** as an
  abrupt socket or stream drop, so iOS/Android background behaviour wasn't checked.
- **Scale beyond 20 clients**, several server instances (B needs a Realtime connection per instance), and load on PostgREST and
  Realtime.
- **Hosted Supabase or Vercel:** plan quotas and prices, serverless duration limits, proxy or CDN buffering of SSE, TLS.
- **Browser clients:** `EventSource` with a cookie instead of the `Authorization` header (EventSource can't set headers; a token in
  the URL would leak into logs), and supabase-js instead of the hand-written Realtime client.
- **For C:** token refresh through a server route, and Realtime behaviour under replication lag or a Realtime restart.
- **Clock accuracy:** commit time was estimated from the Docker VM's clock with a midpoint offset (7–8 ms), with an assumed
  error of a few ms. The polling samples are correlated (see Measurements).
- **Rate limits** on the routes (ADR-0006 requires them; they belong in the claim and route slice).
