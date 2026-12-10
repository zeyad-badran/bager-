# Slice 06 — Notification worker and customer Web Push (READY alert)

Status: ready (ADR-0004 and ADR-0007 Accepted; ADR-0003 stays Proposed and is not needed)
Covers: FR-12, FR-09 (push is per phone), FR-13 (page keeps working), AT-05 (one event, one send), AT-07, AT-08, AT-11 (tenant isolation of subscriptions), FR-18 (notification wording in English and Arabic), FR-14 (audit, ids only)
Phase: 7 — Notification engine

Cut in **two PRs**, in this order. Do not start 06b before 06a is merged.
- **06a** — database (subscriptions, deliveries, worker functions), the dispatcher Edge Function, the customer subscribe routes. No screens.
- **06b** — customer page: permission button, iPhone install card, service worker, states, real-phone test.

## Goal
When staff mark an order READY, every phone that chose to follow it by notification gets one notification within a few seconds, even
when the page is closed (Android) or installed to the Home Screen (iPhone). If the push service is down or slow, READY stays
committed and visible, and the send is retried safely (AT-07). If the customer says no, nothing changes except a clear message
(AT-08). The page and the polling from slice 03 remain the source of truth; push is only an extra alert.

## Read first
`CLAUDE.md`, `docs/code-style.md`, `docs/workflow.md`, blueprint §5.1, §7.4, §10, §14.2, FR-12, AT-05, AT-07, AT-08,
**ADR-0004** (this slice implements it), **ADR-0007** (wording, iPhone rules, push findings), **ADR-0006** (sessions are per phone),
`docs/spikes/web-push.md` and `docs/spikes/web-push-matrix.md` (the harness rules; **read the spike code, never import it**),
migrations `20261123100100_create_outbox_events.sql`, `20261206100000_create_customer_sessions.sql`, `20261206100200_create_customer_claim_functions.sql`,
the `claims` module (`settings.ts`, `customer-routes.ts`, `components/InstallPrompt.tsx`, `install-prompt.ts`, `OrderStatus.tsx`), and `scripts/check-module-boundaries.mjs`.

## Fixed decisions (do not reopen)
- **Where the worker runs:** a Supabase Edge Function `dispatch-notifications`, started by (1) a trigger on `outbox_events` through `pg_net` and (2) a `pg_cron` sweep every few seconds. Never from a route handler, never inline in `transition_order()`.
- **One event, one delivery per subscription.** `unique (outbox_event_id, subscription_id)`.
- **Honest states only.** A delivery is `queued → accepted by the push service (HTTP 2xx) → failed / dead`. Never write or show "delivered" or "seen": Web Push cannot prove either (spike: an unsubscribed browser still got HTTP 201).
- **Wording:** "notification". Never "ring", "buzz", "vibrate", "alarm" (ADR-0007 §4). iPhone only from the Home Screen app.
- **No spike code in product code.** Re-implement the rules (lease, back-off, classification) with their own tests.
- **Secrets never in the repo or in anything you see.** The VAPID private key and the dispatcher shared secret exist only in the platform's secret store and Vault (see "Secrets"). Locally, generate a throwaway pair into a git-ignored file.

## Scope — 06a (database, dispatcher, subscribe routes)

### 0. Proof first (before anything else in 06a; report the result in the PR)
In a scratch Edge Function (committed only if it becomes the real one), show that `import webpush from "npm:web-push@3.6.7"` **runs in the local Edge runtime** (`supabase functions serve`) and sends an encrypted push to a **local fake push endpoint** (a tiny local HTTP server you write; allowed only in this proof and in tests, see item 6). The fake must check: `Authorization: vapid ...` present and verifiable with the public key, `Content-Encoding: aes128gcm`, `TTL`, `Topic`, `Urgency`, body non-empty and under 4096 bytes.
**If the library does not run in the Edge runtime, stop and ask** (the fallback is documented in ADR-0004; do not hand-write Web Push encryption).

### 1. Migrations (new files only; forward-only; comments on every object; verify locally with both `DB_MODE=plain` and `DB_MODE=supabase`)
Use timestamps after `20261206100200`. Cut into small files:
1. **`push_subscriptions`** — one row per phone (per customer session), at most one live subscription per session. Columns: id; restaurant_id, branch_id, order_id, session_id (composite FKs to the order **and** to `customer_sessions`, so a subscription can never point at another tenant, branch or order, AT-11); `endpoint` (text), `p256dh`, `auth` (text); `locale` (`en` or `ar`); `created_at`; `disabled_at`, `disabled_reason` (`expired`, `gone`, `revoked`, `customer`, `order_closed`, `rejected`); `last_accepted_at`. Checks: endpoint is `https`, at most 2048 characters, **host on an allowlist of push services** (see item 5); key lengths; the disabled pair consistent like `customer_sessions_revoked_pair`. RLS on, **no policy, no grant to anon or authenticated**: customers and staff never read endpoints or keys. Audit: insert and disable are audited by id only (never endpoint, keys or ticket number).
2. **`notification_deliveries`** — one row per (event, subscription): outbox_event_id, subscription_id, status (`queued`, `sending`, `accepted`, `failed`, `dead`), attempts, `next_attempt_at`, `lease_until`, `last_http_status`, `last_error_code` (a short code, never a message body or URL), `accepted_at`, timestamps; `unique (outbox_event_id, subscription_id)`. Same RLS rule.
3. **Extend `outbox_events`** (new migration, never edit the old one): allow the statuses `fanned_out` and `done` besides `pending`; add `processed_at`. The existing `unique (order_id, event_type)` and `attempts` stay.
4. **Worker functions** (SECURITY DEFINER, `set search_path`, `execute` granted to `service_role` only, revoked from public/anon/authenticated):
   - `claim_notification_batch(p_limit, p_lease_seconds, p_max_attempts, p_ttl_seconds)`: in one transaction, (a) fans out pending events: inserts one `queued` delivery for each live (not disabled, session not revoked or expired, order still open) subscription of the event's order, `on conflict do nothing`, then marks the event `fanned_out`; (b) selects due deliveries (`queued`/`failed` with `next_attempt_at <= now()`, or `sending` whose lease expired) with `FOR UPDATE SKIP LOCKED`, sets `sending` and the lease, increments attempts, and returns what the sender needs (endpoint, keys, locale, ticket number, ids). Two workers running at once never get the same delivery.
   - `complete_notification_delivery(id, http_status)` → `accepted`; also `done` on the event when all its deliveries are final.
   - `fail_notification_delivery(id, http_status, error_code, retry_after_seconds, base_ms, cap_ms, max_attempts)`: classify in SQL or in the function, one place only: `404`/`410` → disable the subscription (`gone`) and `dead`; `429`, `5xx`, network errors → `failed` with `next_attempt_at = now() + back-off with jitter` (honour a longer `Retry-After`); other `4xx` → `dead`, subscription kept; attempts exhausted → `dead`. **Nothing here may raise an error that rolls back a status change that already happened.**
   - `save_push_subscription(token_hash, endpoint, p256dh, auth, locale, allowed_hosts)` and `remove_push_subscription(token_hash)`: called by the customer routes with the session token's HMAC (same pattern as `claim_order`); upsert by session (a phone resubscribing replaces its row); the order must be open; refuse an endpoint off the allowlist.
   - `purge_push_data(p_older_than_seconds)`: deletes subscriptions and deliveries of orders closed longer ago than the setting (data minimisation, blueprint §14.2), called by the sweep.
   - Revoking or ending a customer session (`revoke_customer_device`, `end_customer_session`, claim `replaced`) disables that session's subscription — change those functions in a **new** migration, do not edit the old ones.
5. **Supabase-only migration** (no-op when `pg_net`, `pg_cron` or Vault are missing, so `DB_MODE=plain` still passes): the `after insert` trigger on `outbox_events` that calls the Edge Function with `net.http_post`, reading the function URL and shared secret from **Vault** (`vault.decrypted_secrets` names `dispatcher_url`, `dispatcher_secret`); the `pg_cron` job (`'10 seconds'`, a setting) that calls the same URL, guarded by the same check. **If the secrets are missing the trigger and the job do nothing and READY still commits.** The trigger body is wrapped so that any error is swallowed after being noted (AT-07: a notification problem never blocks READY). Test that `transition_order()` succeeds with the extensions absent and with the call failing.

### 2. Dispatcher Edge Function `supabase/functions/dispatch-notifications/`
- `index.ts` thin: verify the shared secret in the `x-dispatch-secret` header with a constant-time compare (any failure answers the same `401`, no detail), then run one batch loop: claim, send, complete or fail, until nothing is due or a time budget (a setting) is used up, then answer a small JSON count (no ids, no endpoints).
- Pure, unit-testable logic in plain TypeScript with **no Deno or `npm:` imports**, in `supabase/functions/_shared/`: error classification, back-off with jitter, payload and header building (Topic = short hash of the delivery's order id so a duplicate collapses; same `tag` in the payload; `TTL` and `urgency` from settings), host allowlist check, wording per locale. Add that folder to the Vitest config so `pnpm test:unit` runs it.
- The only file that imports the `web-push` package: `send-web-push.ts`. The only file that creates a Supabase client: `supabase-repository.ts` (uses the platform-provided URL and service-role key from the function's environment; **never** printed, logged or put in an error).
- **Payload** (encrypted by the library): `{ "tag", "title", "body", "url": "/order", "orderRef": "<ticket number>" }` in the subscription's locale, e.g. "Your order is ready" / "طلبك جاهز", body "Order 55 is ready for pickup" / Arabic equivalent. No customer data exists to include. Wording passes the "notification, never ring/buzz/vibrate" rule; add a test that scans the strings.
- **Logging:** a line per batch with counts and ids only. Never the endpoint, keys, payload, ticket number or any header.
- **SSRF guard:** before every send, re-check the stored endpoint against the allowlist; refuse anything else (`dead`, reason `rejected`). Never follow redirects.
- Settings in one typed file (`supabase/functions/_shared/settings.ts`), passed to the SQL functions as parameters so SQL and TypeScript never disagree: batch size 20, lease 60 s, max attempts 6, back-off base 2 s doubling to a 5 min cap with jitter (ceiling/2 to ceiling), push TTL 10 min, urgency `high`, time budget 20 s, sweep every 10 s, purge after 24 h, allowlist of push services: `fcm.googleapis.com`, `updates.push.services.mozilla.com`, `web.push.apple.com`, `*.notify.windows.com` (exact host or one-label subdomain suffix only; no IP literals, no ports, no credentials).

### 3. Customer routes (06a; thin handlers → claims module)
- `POST /api/customer/push/subscribe` (body: the browser's `PushSubscription` JSON and `locale`) and `POST /api/customer/push/unsubscribe`. Same rules as the other customer routes: session cookie required (fixed `401` body otherwise), same-origin `Origin` check, `Content-Type: application/json`, small body limit, strict validation (endpoint https and allowlisted, keys base64url of the right length), `Cache-Control: no-store`, errors identical for "no session", "ended" and "unknown order".
- `GET /api/customer/order` additionally returns `push: { configured: boolean, vapidPublicKey?: string, subscribed: boolean }`. `configured` is true only when the server has `VAPID_PUBLIC_KEY` set; the page uses it to decide whether to show any notification wording (this replaces the fixed `notificationsEnabled: false` flag for the **page**; the settings flag stays for the tests that pin the default, or is removed with its tests updated, your choice, say which). The public key is public; the private key never reaches `apps/web`.
- The service-role client stays confined to the claims repository file (boundary rule SERVICE-KEY). Add the new repository methods there.

### 4. Boundary checker and docs
- Extend `check:boundaries` so the HEADER rule also covers `supabase/functions/**/*.ts` and the SERVICE-KEY rule allows exactly `supabase/functions/dispatch-notifications/supabase-repository.ts` to create a client (with a test in the checker's test file). If that grows beyond a small change, stop and ask.
- `docs/traceability.md` rows (FR-12, AT-05, AT-07, AT-08, AT-11, FR-14); `docs/manual-test-notifications.md` (06a part: how to run the function locally and what the fake provider shows); header comments on every file; `.env.example` entries named but empty (`VAPID_PUBLIC_KEY`, never the private one), plus a `supabase/functions/.env.example`.

### 5. Local development secrets
A small script `scripts/generate-local-vapid.mjs` (no dependency: Node's `crypto`) writes a throwaway local key pair into the git-ignored `supabase/functions/.env` and the public key into `apps/web/.env.local`, and prints **only** the public key. It refuses to run if the target looks like a hosted project. Local only; hosted keys are created by the owner (see "Secrets").

## Scope — 06b (customer page)

### 6. Service worker and subscription flow
- `apps/web/public/sw.js` (served at `/sw.js`, scope `/`): shows the notification from the push payload (`tag`, `url`), on click focuses or opens `/order`, **no vibration option** (not promised), no `requireInteraction`. It must also work when payload decoding fails (a generic localized fallback text is not possible without a locale, so use a neutral two-language "Your order is ready" fallback and nothing else).
- The status page registers the worker, and shows the notification area only when `push.configured` is true and the browser supports it. **Permission is asked only after a tap** on an explained button ("Notify me when it's ready"), never on page load. States, each with its own text in English and Arabic, derived from a pure function with tests (re-implement the spike's `push-env` idea in the `claims` module):
  `unsupported` · `iphone-needs-home-screen` (Safari tab on iPhone: show the existing install card first) · `can-ask` · `asking` · `subscribed` · `denied` (AT-08: "You blocked notifications. Keep this page open and you will still see your order here.") · `error` (retry once, then calm message). After permission is granted, subscribe with the server's public key and POST to `subscribe`; on "remove" or "leave" call `unsubscribe`.
- Turn the existing `InstallPrompt` on when `push.configured` and the device is an iPhone in a Safari tab; keep ADR-0007's rules (explain first, never claim it will vibrate, the installed app has separate storage so the number is typed once more).
- The page still shows READY by polling whether or not push is on (AT-07, AT-08). Never print "delivered" or "seen".
- English and Arabic through i18n; layout works LTR and RTL; 44 px touch targets; no information by colour alone; `aria-live="polite"` for state changes.

### 7. Tests and manual run
- Unit tests (Vitest, names carry IDs) for everything pure, **written first**: environment state function, wording scan (no ring/buzz/vibrate/delivered/seen), payload builder, classification and back-off with an injected random source (50 events get spread-out delays), allowlist (accepts the four hosts and subdomains of the Windows one; rejects `http`, IP literals, ports, credentials, look-alike hosts such as `fcm.googleapis.com.evil.test`), constant-time secret check, route handlers (401, Origin, content type, body limit, identical failures, AT-11).
- SQL tests (`pnpm test:db`, both modes) for: fan-out creates one delivery per live subscription and none for disabled, revoked or other-order subscriptions; **two concurrent claimers never get the same delivery**; a delivery whose lease expired is claimed again; each status path (`accepted`, retry, `404`/`410` disables the subscription, permanent error, attempts exhausted); `unique (event, subscription)` blocks a second delivery; AT-05 (READY twice gives one event and one delivery per subscription); AT-11 (a subscription cannot be linked across tenants, branches or orders; no API role can read either table); `transition_order()` commits with the notification infrastructure absent or failing (AT-07); purge removes only old closed-order data; revoking a session disables its subscription.
- By hand with the owner (written in `docs/manual-test-notifications.md`, **real phones need HTTPS**, so use a free `cloudflared` quick tunnel for the customer page as the spike guide does, and the local Supabase stack with `supabase functions serve`): (1) claim an order on Android Chrome, tap the notify button, allow; staff mark READY; notification arrives with the page in the background and with the screen locked; record the seconds. (2) iPhone: Safari tab shows the install card, add to Home Screen, open it, type the number again, allow; READY; notification arrives. (3) Deny on one phone: the message appears and the page still turns READY. (4) Two phones on one order: each gets one. (5) Stop the function (provider down): READY still shows on the page, restart it, the notification arrives once. (6) Remove the device on one phone: it stops getting notifications. (7) Arabic text on both. Record results; **claim nothing the owner did not observe**.

## Secrets (the database step, not Claude Code)
Listed here so nobody improvises. Claude Code never receives or prints these:
1. VAPID key pair for **staging** is generated by the owner (or by the database step on the owner's machine) and stored as Edge Function secrets (`VAPID_PRIVATE_KEY`, `VAPID_PUBLIC_KEY`, `VAPID_SUBJECT` as a `mailto:` the owner chooses) and the public key in the web app's environment as `VAPID_PUBLIC_KEY`.
2. The dispatcher shared secret is created once, stored as an Edge Function secret `DISPATCH_SECRET` and in Vault as `dispatcher_secret`; Vault also holds `dispatcher_url`.
3. Antigravity pushes the migrations unchanged, deploys the function, enables `pg_net`/`pg_cron` if needed, runs the verify checks, and reports. No hosted project is created or upgraded by this slice. Free tier only.

## Out of scope
Owner onboarding; any staff screen change; SMS, WhatsApp or email channels; "delivered" or "seen" tracking; notification sounds or vibration settings; per-branch overrides; payments or plans; Supabase Realtime; SSE; web host choice (ADR-0003); POS adapters; a dashboard for notification health (FR-17, later); redesign of any screen (owner decision: UI/UX last, `docs/future-plan.md` §6); creating, upgrading or paying for any hosted service.

## Acceptance
- `pnpm check`, `pnpm test:db` (plain and supabase modes) and `pnpm e2e` pass; never say a check passed unless you ran it.
- 06a: the proof in item 0 is reported with what the fake endpoint saw; migrations applied from scratch with `supabase db reset`; a local end-to-end run: add an order, claim it with a test subscription pointing at the fake endpoint, mark READY, the fake receives **exactly one** valid push within a few seconds (report the measured time), a forced `503` is retried and arrives once, a forced `410` disables the subscription.
- 06b: the manual run above is written up with the owner's observations; the page works unchanged when `push.configured` is false.
- No new dependency except `npm:web-push@3.6.7` inside the Edge Function; no service-role key or private VAPID key in `apps/web`, the repo, logs or test output.

## Stop and ask if
- `web-push` does not run in the Edge runtime (item 0).
- A change to an existing migration or an old SQL function seems necessary (write a new migration instead; if that is impossible, ask).
- The boundary checker change grows beyond a small edit.
- Any step would need a hosted project, an account, a paid plan or a real secret.
- `transition_order()` would have to change.
- You find the iPhone or Android behaviour differs from ADR-0007's table: report it, do not promise around it.
