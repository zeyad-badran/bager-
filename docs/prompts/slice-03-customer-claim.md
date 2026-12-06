# Slice 03 — Customer claim, signed session and live status page

Status: ready (after the docs PR that adds this spec and ADR-0007 is merged to `main`)
Covers: FR-07, FR-08, FR-09, FR-13, AT-03, AT-04, AT-08 (open-page half; the push half is the notification slice); FR-12 only as the in-page READY alert
Phase: 5 — Customer web experience (built on manual orders, FR-06; no POS)

## Goal
A customer scans a branch QR, types the order number and then sees that order's live status on their phone, with no account.
The page updates by itself about every 5 seconds, changes loudly when the order becomes READY, and the customer can remove
other phones from the order. Everything follows ADR-0006 (branch QR + order number alone, owner-accepted risk, mandatory
safeguards) and ADR-0007 (polling, "notification" wording, iPhone install rules). No push is sent in this slice.

## Read first
`CLAUDE.md` (domain invariants, stack), `docs/code-style.md`, `docs/workflow.md`, blueprint §4.2, §5.2, §9, §11, §15 (AT-03, AT-04, AT-08),
**ADR-0006** and **ADR-0007** (both Accepted), `docs/future-plan.md` §1 and §4, `docs/spikes/claim-token.md` and
`docs/spikes/anonymous-realtime.md` (designs and numbers to **reimplement**; the code under `spikes/` is throwaway and must never
be imported), slice 02 migrations (`orders`, composite FKs, `private.audit_row_change`) and `supabase/tests/support/10_helpers.sql`,
`apps/web/src/lib/request-locale.ts` and `apps/web/src/modules/shared/i18n/`.

## Scope

### 1. Migrations (new files after `20261124100100`, one purpose each, RLS enabled in the same file, a verify script each)
- **`customer_sessions`**: UUID pk; `restaurant_id`, `branch_id`, `order_id` with composite FKs as in slice 02 (an order of
  another tenant can never be linked); `token_hash bytea not null unique` (HMAC of the session token, never the token);
  `created_at`, `expires_at`, `revoked_at`, `revoked_reason` (`customer`, `replaced`, `staff`), `last_seen_at`. A session binds to
  the **order instance** (`order_id`), never to the ticket number. Attach `private.audit_row_change` (it records no row contents).
- **`claim_attempts`**: the rate-limit log. `key_kind` (`ip`, `device`, `branch`), `key_hash bytea`, `attempted_at`. No readable
  columns that identify a person (hashes only). Rows older than a day are deleted by the claim function as it runs.
- **Functions** (`SECURITY DEFINER`, `search_path = ''`, `execute` revoked from `public`, `anon` and `authenticated`, granted to
  `service_role` only). Route handlers call these and **never read or write the tables directly**:
  - `public.get_branch_identity(p_branch_id)` → restaurant name, branch display name, branch time zone and locale; the same empty
    answer for an unknown id and for an inactive branch.
  - `public.claim_order(p_branch_id, p_ticket_number, p_token_hash, p_device_hash, p_ip_hash, p_limits…, p_session_ttl, p_device_cap)`:
    checks and records the rate limits first; finds the **one open** order (`new`, `preparing`, `ready`) in that branch whose ticket
    number matches (case-insensitive, trimmed); checks the device cap (active sessions of that order); inserts the session.
    Returns one row of the same shape for every outcome: `ok`, and on failure only a generic code. **Unknown number, wrong branch,
    inactive branch, closed order and "more than one open order has this number" return the identical failure.** A rate-limit refusal
    is the only distinguishable failure and must not depend on whether the number exists. The device-cap refusal is shown only after
    a successful match, so it cannot be used to probe numbers (the real customer is told "too many phones", which is a deliberate trade-off to record in the hand-off).
    Add a functional index on `(branch_id, upper(btrim(ticket_number)))` for open orders if `EXPLAIN` shows it is needed.
  - `public.get_customer_order(p_token_hash)` → for a live session: status, `version`, own ticket number, restaurant and branch names,
    branch time zone and locale, `ready_at`, `ended`, session `expires_at`. A session stops resolving (same empty answer as an
    unknown token) when it is revoked, expired, or its order has been closed longer than the **grace period** (a setting, default
    10 minutes, so the customer can see "Collected" or "Cancelled" once). Updates `last_seen_at` at most once a minute.
  - `public.list_customer_devices(p_token_hash)` and `public.revoke_customer_device(p_token_hash, p_target_session_id)` → any session of an
    order may list the sessions of **its own order** (opaque id, created time, "this phone" flag) and revoke **another** session of the
    same order, never itself and never another order's. `public.end_customer_session(p_token_hash)` revokes the caller's own session.
  - Claiming from a browser that already holds a live session for a **different** order ends that old session (`replaced`), so one
    browser follows one order and does not waste a device slot.
- **Audit:** claim succeeded, device revoked, session ended. Ids only: never the ticket number, token, hash, IP or device id.
  If `private.audit_row_change` cannot express this, write the audit rows explicitly inside the functions.
- Seed: extend `supabase/seed.sql` only if the existing synthetic orders cannot cover the tests (open orders with known ticket numbers
  in an active branch, one in an inactive branch, one reused number after `collected`, two open orders with the same number in one branch).

### 2. Module `apps/web/src/modules/claims` (public `index.ts`; imports from other modules only through their `index.ts`)
- `settings.ts`: **one typed object** of customer settings with documented defaults, no magic numbers anywhere else:
  poll interval 5000 ms; session TTL 6 hours; device cap 5; grace after close 10 minutes; rate limits **10 per 10 minutes per IP,
  10 per 10 minutes per device, 300 per 10 minutes per branch** (the spike's proposal, to be tuned with real data); minimum claim
  response time 300 ms; `notificationsEnabled: false` (see item 5). Per-branch overrides are out of scope (`docs/future-plan.md` §4).
- `tokens.ts`: 256-bit URL-safe session token from `crypto.randomBytes`; HMAC-SHA256 with `CLAIM_SERVER_KEY` (server-only env var, at
  least 32 bytes, **never committed, never `NEXT_PUBLIC_`**, and the module fails closed at startup if it is missing or short);
  constant-time comparison where tokens are compared in code. IP and device ids are hashed with the same key before they leave the process.
- `claim-service.ts` (rules) over a `ClaimsRepository` interface (SQL, via item 3). The service validates input (ticket number
  length and character limits before anything else), maps results to **one** `CLAIM_FAILED` answer, and enforces the **minimum
  response time** for every claim answer (success or failure) so timing does not reveal whether a number exists. A rate-limit
  refusal returns HTTP 429 with `Retry-After`.
- `client-ip.ts`: reads the caller's IP from `x-forwarded-for` as a documented helper. **Which header a host sets safely is an
  ADR-0003 question**; keep the logic in this one function and say so in a comment and in the hand-off.
- `polling.ts`: a **pure** state machine, no timers inside: given page visibility, online state, last result (`200`, `304`, error)
  and the server's `pollAfterMs`, it returns what to do next (wait N ms, poll now, pause, stop because `ended` or `401`).
  Rules: pause while hidden; poll at once on `visibilitychange`, `online` and focus; ETag / `If-None-Match`; exponential backoff
  with jitter after errors, capped (say, 60 s); stop when the order has ended or the session is gone.
- `install-prompt.ts`: a **pure** function from environment facts (`navigator.standalone`, `display-mode: standalone`, touch iPhone/iPad
  check, `PushManager` present, Notification permission) to one of: `not-needed`, `show-install-steps`, `can-ask-permission`,
  `permission-denied`, `unsupported`. Detect by feature, **not by iOS version** (the user agent said iOS 18_7 on an iOS 26.7.3 phone).
  Rules from ADR-0007 §6.

### 3. Database access from the server (the one place that talks to Postgres)
- Add **`@supabase/supabase-js`** to `apps/web` (this spec names it, so it is approved; any other new dependency still needs a stop-and-ask).
- `claims/supabase-claims-repository.ts` is the **only** file that creates the Supabase client and the only importer of the key.
  It uses `SUPABASE_URL` and `SUPABASE_SERVICE_ROLE_KEY` from server-only env vars (local stack values only: **never a hosted or
  production key**), `auth: { persistSession: false }`, and calls **only** the five functions above through `rpc`, never `.from(...)`.
  `pnpm check:boundaries` (or a new test) must fail if any other file imports the service client or the key.
- Add the new variable names with empty placeholders to the repo root `.env.example` (check `pnpm check:secrets` still passes).

### 4. Routes and pages (thin handlers → service → repository)
- Routes under `apps/web/src/app/api/customer/…`: `POST /claim` (body: branch id, ticket number), `GET /order` (status), `GET /devices`,
  `POST /devices/[sessionId]/revoke`, `POST /leave`. JSON in, JSON out. All answers `Cache-Control: no-store`.
- Session cookie `bager_session`: `HttpOnly`, `Secure` (not in local http), `SameSite=Lax`, `Path=/`, `Max-Age` = session TTL.
  Device cookie `bager_device`: random id, `HttpOnly`, same flags, long-lived, used only as a rate-limit key.
  State-changing routes require `Content-Type: application/json` and a same-origin `Origin` check.
- `GET /order` returns `ETag` (from status, version and session state) and answers `304` on a match. Its body contains **only** the
  customer's own order: status, own ticket number, restaurant and branch names, `readyAt` (UTC), branch time zone and locale,
  `ended`, and `pollAfterMs`. **No endpoint lists, searches or counts orders.** Refusals (no cookie, bad, revoked or expired token)
  are byte-identical.
- Pages (App Router, mobile first, Tailwind + the shadcn setup that slice 01b added):
  - `/b/[branchId]` — branch entry. Shows the restaurant and branch name and one field for the order number; the same neutral
    "This code is not active" page for an unknown or inactive branch. After a successful claim, goes to `/order`.
  - `/order` — status page. Shows the order number **large** with the hint "Show your receipt when you collect" (this supports the
    receipt check in ADR-0006), the status in words plus icon plus colour (colour is never the only signal), the branch name, and
    "Ready since 14:32" rendered in the **branch time zone** and the customer's locale. A change of status is announced with
    `aria-live="polite"`. A status polling error shows a calm "reconnecting" line, never a false status.
  - **READY alert (in-page, FR-12 in-page half):** the page changes to a full, unmistakable READY state, updates the document title, and
    calls `navigator.vibrate` where it exists. Do not play sound without a user gesture. Respect `prefers-reduced-motion`.
  - Devices panel on `/order`: the number of phones following, a list ("This phone", "Other phone 1" …) with a remove button for each other phone, and
    "Stop following on this phone". No order numbers or other customers' data appear anywhere.
- The customer's locale comes from the existing `request-locale.ts` (Accept-Language); if you need the branch's locale as a fallback, extend that helper
  and report it. Every string goes through i18n in **English and Arabic**, and the layout works LTR and RTL (logical CSS properties).
- Accessibility target WCAG 2.2 AA for these two pages: labels, focus order and focus visible, touch targets of at least 44 px, contrast,
  text resizing to 200 percent, no layout break in RTL.

### 5. Notification wording and the install prompt (UI only; no push is sent)
- `InstallPrompt` component driven by `install-prompt.ts`, shown **after** a successful claim, dismissible, dismissal remembered on that phone,
  never blocking the status page. Copy follows ADR-0007 §6: one benefit sentence, three steps with the Share icon, "Share, Add to Home
  Screen, open the new icon" and the honest note that the app asks for the order number once more.
- It renders only while `settings.notificationsEnabled` is **true**, and the default is **false** in this slice because nothing sends a
  notification yet. While it is false, the status page says plainly: "Keep this page open. It updates by itself." (this is also the AT-08
  explanation). The notification slice flips the setting and adds the permission button and the subscription. Do not add a button that does nothing.
- All text says "notification". **Never** write ring, buzz or vibrate promises. A unit test scans the English messages for those words.

### 6. Tests, docs
- `docs/traceability.md` rows for every ID above, and update the AT-03, AT-04 and AT-08 rows from "spike" to the real tests.
- `docs/manual-test-customer-claim.md` (short): exact steps to try it on a laptop and on the owner's two phones with the local stack:
  find a seeded open order, claim it, flip it to READY with `transition_order` using the same JWT-claims technique as the SQL tests' helpers
  (no new package script), watch the page change, add a second phone, remove it. State what was **not** verified.

## Out of scope
Push subscriptions, push sending, the notification worker and any `push_*` table (ADR-0004 is Open); Supabase Realtime or SSE (ADR-0007);
the staff board or any staff UI; QR image generation and printing (owner onboarding slice); a second factor, pickup code, per-order QR or
device invitations (ADR-0006, `docs/future-plan.md` §1); the iPhone one-step session handoff (`docs/future-plan.md` §4); POS adapters; billing;
hosted Supabase, Vercel-specific APIs or any long-lived connection (ADR-0003 is Proposed); per-branch customer settings; analytics.

## Acceptance
Tests first. Names carry IDs.
- `pnpm check`, `pnpm test:db` (plain **and** supabase modes) and `pnpm e2e` pass. Never say a check passed unless you ran it.
- SQL tests in `supabase/tests/`:
  - **AT-03** unknown number, wrong branch, inactive branch, closed order and two open orders with the same number all return the **identical** failure row;
    the rate limit refuses the 11th attempt from one IP, one device, and the 301st on a branch, and the refusal does not change with the number; old `claim_attempts` are pruned.
  - **Ticket reuse** a number reused after `collected` opens only the **new** order; the old session cannot read the new order; a claim made
    before the reuse stops resolving after its order closes plus the grace period.
  - **AT-04** two phones follow one order and see the same status; revoking one leaves the other working; a session cannot revoke itself, another order's session or an unknown id (same answer for all three);
    the device cap is enforced and a revoke frees a slot; claiming a different order from the same browser ends the old session.
  - **Closing** COLLECTED and CANCELLED end the claim after the grace period; the status read inside the grace period shows the terminal state with `ended: true`.
  - **Isolation (AT-11 extension)** `anon` and `authenticated` cannot execute the five functions or read `customer_sessions` and `claim_attempts`; a tenant-A staff user cannot read tenant-B sessions;
    a session can never resolve an order of another tenant.
  - Audit rows exist for claim, revoke and end, and contain no ticket number, token, hash, IP or device id.
- Vitest unit tests: `settings`, `tokens` (length, no repeats in 10,000, HMAC with a key passed in, fails closed without a key, constant-time compare), `claim-service`
  with a fake repository (byte-identical failure bodies, minimum response time for success and failure with an injected clock, 429 with `Retry-After`, input limits),
  `polling` (pause when hidden, immediate poll on visible/online/focus, 304 keeps state, backoff with jitter capped, stop on `ended` and `401`), `install-prompt` (every outcome, by feature not by version),
  route handlers (cookie flags, `Origin` and content-type checks, `no-store`, no listing endpoint exists), i18n completeness (every key in English and Arabic), and the forbidden-wording test.
- Playwright smoke (against the production build, no database): the entry page renders in English and Arabic with the right `lang` and `dir`, an inactive branch shows the neutral page, and the install card is absent while the setting is false.
- Boundary check: no import of `spikes/`, no import of the service client or key outside the repository file, cross-module imports only through `index.ts`.
- By hand (owner, with the local stack and two phones), written up in `docs/manual-test-customer-claim.md`: claim a seeded order on the iPhone Safari tab and on Android, flip it to READY, see the page change
  within about 5 seconds on each, remove the second phone from the first.

## Stop and ask if
- Any existing migration seems to need a change, or the work needs an RLS or auth change beyond the new tables and functions above.
- `private.audit_row_change` or the slice 02 composite FKs cannot be reused as described.
- Any new dependency other than `@supabase/supabase-js` seems necessary.
- The functions can only be called with the service role in a way that is broader than the five named functions.
- The minimum response time cannot hide the difference between success and failure (measure it; report the numbers).
- You are tempted to send a notification, add a subscription table, use Realtime or SSE, store a raw token or ticket number in a log, or weaken a safeguard in ADR-0006.
- `x-forwarded-for` handling cannot be made safe without choosing a host.
- The slice is growing past one small PR: stop and propose where to cut (suggested cut line: database + module + routes first, pages and install prompt second).

## Notes for the reviewer (Claude chat)
- Assumptions made here that the owner has not explicitly approved: grace period 10 minutes, session TTL 6 hours, rate limits from the spike, one browser follows one order,
  "two open orders with the same number" refuses the claim, and the device-cap message names the problem. Report each in the hand-off if you change any.
- Ask in the hand-off for the measured claim response times and the list of what was not verified on real phones.
