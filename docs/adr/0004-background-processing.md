# ADR-0004: Background processing and the outbox worker

- Status: **Accepted** by the product owner on 2026-12-10 (blueprint §3.2, §7.4, §19: "evaluate one approach; do not adopt several")
- Date: 2026-11-20
- Decided by: product owner, from the hosting and worker research of 2026-12-10 and the web-push spike harness
- Blueprint refs: §7.4, FR-12, AT-05, AT-07, risk "Worker processes event twice"

## Context
READY must be committed in the database together with an outbox event in one transaction. A worker
then dispatches Web Push (and later other channels) with retries, backoff, dead-lettering and
idempotency. Request handlers must not send push inline. Serverless web functions are a poor home for
a long-running worker.

## Options considered
1. **Supabase Queues + scheduled/edge functions** — keeps one platform; limits to be checked.
2. **Trigger.dev or Inngest** — managed durable jobs; another vendor and cost.
3. **Dedicated worker process** (`apps/worker`) polling the outbox table — most control, one more
   thing to host and monitor.

## Decision
**Supabase-native dispatcher.** The worker lives next to the database that holds the outbox:

1. **Trigger.** A trigger on `outbox_events` (after insert) calls a Supabase **Edge Function** through `pg_net` the moment READY is
   committed. The call is asynchronous and can never block or fail the READY transaction (AT-07).
2. **Sweep.** `pg_cron` calls the same function every few seconds (a setting). It picks up retries, missed triggers and
   events whose worker died (a lease that ran out). The function is idempotent, so a trigger call and a sweep may overlap.
3. **Fan-out per subscription.** One READY event becomes one **delivery** per live push subscription of that order, each with its
   own attempts, back-off, status and last provider answer. One phone failing never blocks another.
4. **Rules from the spike harness** (`docs/spikes/web-push.md`, re-implemented in product code, never imported from `spikes/`):
   lease with `FOR UPDATE SKIP LOCKED`, retry with back-off and jitter (honouring `Retry-After`), `404`/`410` disable the
   subscription, other permanent errors dead-letter without retry, same Topic and tag so a duplicate collapses on the phone.
5. **No inline sends.** Route handlers and `transition_order()` never call a push service.
6. **Web Push library:** `web-push` 3.6.7 (pinned) imported with an `npm:` specifier in the Edge Function. Whether it runs in the Edge
   runtime is **not yet proven**; slice 06a begins with that proof. If it fails, stop and decide again (fallback: the same
   claim/complete functions called from a protected Next.js route; ADR-0003 would then matter).

Rejected for now: Trigger.dev / Inngest (another vendor, and cost at volume unknown), a dedicated `apps/worker` process (one more
thing to host and watch), Vercel Cron (see evidence).

## Evidence (research, 2026-12-10)
- **Vercel Hobby** is limited to non-commercial personal use, and its cron runs at most once every 15 minutes (older docs say once a day). Pro
  allows per-minute schedules and costs about $20 per user per month. Hobby is therefore unsuitable for a commercial READY alert.
- **Supabase** already holds the outbox. Database webhooks are triggers over `pg_net`; `pg_cron` supports schedules of 1 to 59 seconds;
  the Free plan includes 500,000 Edge Function invocations a month. **Free projects are paused after a week of low activity and
  have no backups or point-in-time recovery**; Pro ($25 a month) removes the pause. Free is acceptable for development and staging only.
- **Cloudflare Workers Free** allows 100,000 requests a day and 10 ms of CPU per request; the Next.js adapter is pre-1.0. Not chosen.
- Commercial-use terms of other free hosts were **not verified**. That belongs to ADR-0003.

## Consequences
- AT-05 (READY commits once with one event) is already enforced by `unique (order_id, event_type)`. The new delivery table adds
  `unique (outbox_event_id, subscription_id)` so a subscription is never sent the same READY twice by design (AT-07: at-least-once at the provider, one notification on the phone).
- Everything is testable locally: SQL functions with concurrent workers, the pure logic with unit tests, the function against a fake provider.
- Secrets (VAPID private key, the shared secret the trigger sends to the function) live in the platform's secret store and Vault, never in
  the repo. Claude Code never sees them (CLAUDE.md hard rule 2).
- **A real pilot needs a Supabase project that never pauses (Pro, about $25 a month).** That is a paid service and needs the owner's explicit approval at pilot time. Until then: development and staging on Free.
- The web host stays open (ADR-0003). This decision does not depend on it, as long as the customer page and routes are reachable over HTTPS.
- If volume ever outgrows one Edge Function (500,000 invocations a month on Free), the same claim/complete functions can be driven by another worker.

## Not decided here
Cost at real volume, how long a push service takes to report a dead endpoint, and delivery or "seen" tracking (not observable; never claimed).

## History
- 2026-11-20: opened. 2026-12-06: update, per-subscription fan-out and run frequency identified as the open points.
- 2026-12-10: accepted as above.
