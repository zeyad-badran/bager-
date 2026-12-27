# Slice 08 — Founder controls (collected, pause) and restaurant name

Status: ready
Covers: FR-01, FR-03, FR-14 (history), AT-02, AT-11 · owner request 2026-12-27 (not in the blueprint)
Phase: after slice 07, before the first real restaurant

Cut in **two PRs**. Do not start 08b before 08a is merged.
- **08a** — database. No screens.
- **08b** — founder page, paused messages, restaurant name.

## Goal
The product owner (the "founder") alone sees every restaurant, ticks **Collected** when a month's subscription is paid, and can
pause a restaurant that did not pay. A restaurant owner can correct the restaurant's name, which is printed on the QR sheet.

## Read first
`CLAUDE.md`, `docs/code-style.md`, `docs/workflow.md`, `slice-07-owner-onboarding.md`, migrations `20261120100100`–`20261120100600`,
`20261226100000`–`20261226100300`, the latest definitions of `create_manual_order`, `claim_order`, `get_branch_identity`,
modules `staff-access`, `tenancy`.

## Fixed decisions (owner, 2026-12-27; do not reopen)
- **Founder only.** Nobody else, restaurant owners included, can see or change anything in this slice's payment or pause data.
  A founder is a row in a private table, added by hand in the SQL Editor. The app cannot add one.
- **Collected is a tick, not a payment system.** No amounts, no card data, no invoices, no payment provider.
- **Monthly.** A new calendar month (`Asia/Amman`) starts as "not collected". Earlier months are kept, never erased.
- **Pause is manual.** Nothing pauses by itself when a month is not collected.
- **Paused means:** no new orders. Open orders can still be moved and finished, customers can still claim and follow them,
  and their notifications are still sent. Nothing is deleted. Turning the restaurant on restores everything at once.
- Customers are never told about payment.

## Scope — 08a (database)
New migration files only, commented, verified in `DB_MODE=plain` and `DB_MODE=supabase`. All new tables in `private`, with no
grant to `anon` or `authenticated`. All new functions `security definer`, `search_path = ''`, execute for the named role only.

1. `private.platform_admins` (user id, references `auth.users`) and `is_platform_admin()` for the signed-in person. Document the
   exact insert statement (by email) in `docs/manual-test-founder.md`.
2. Collections: one record per restaurant and month, with who ticked and when. Undo keeps the history.
3. Pauses: history of paused from / turned on at, with who. At most one open pause per restaurant.
4. Founder functions, each refusing a non-founder first with the same error (42501):
   - list restaurants: id, name, owner emails, branch count, paused since, this month's collected time;
   - list one restaurant's last 12 months (none before it was created);
   - mark / undo collected for a restaurant and one of those months (safe to run twice);
   - pause / turn on a restaurant (safe to run twice).
5. `create_manual_order` refuses a paused restaurant with its own error code, so the screen can explain it. Define what happens when
   a pause and a new order run at the same moment, and test it.
6. A way for server code to know that a branch or restaurant is paused (staff board, customer entry page), exposing nothing else.

Tests first: a restaurant owner, manager, cashier and `anon` are refused by every founder function and cannot read the tables
(AT-02, AT-11); paused refuses a new order but allows each status change, claim and notification event; month boundary in
`Asia/Amman`; mark, undo, mark again.

## Scope — 08b (screens)
All text through i18n (English and Arabic, RTL safe). Writes use the person's own session. No service-role key.

1. **`/founder`:** the restaurant list, showing name, owner emails, branch count, **Collected** / **Not collected** for this month
   with a button and undo, and **Pause** / **Turn on** (pause asks for confirmation and names the restaurant). Not-collected first.
   A detail view shows the last 12 months. Anyone who is not a founder gets the same "not found" as an unknown address.
2. After sign-in a founder gets a link to `/founder`, also without any restaurant role.
3. **Paused, staff side:** the board says the service is paused and to contact the provider; adding an order is off, the other
   buttons work. Management screens stay as they are.
4. **Paused, customer side:** the branch page says new orders are not available here and to ask at the counter. The number form
   stays, for orders already open.
5. **Restaurant name:** the owner can rename it on the management screens (existing RLS policy and column grant; managers and
   others cannot). Same length rules as at creation.
6. `docs/manual-test-founder.md`: become a founder, tick, pause, check board and phone, turn on, rename.

## Out of scope
Amounts, prices, invoices, reminders, automatic pause, payment providers, deleting restaurants, inviting owners from the app,
more founders managed from the app, two-step verification (goes to hardening), hosting, the UI redesign.

## Acceptance
`pnpm check`, `pnpm test:db` (both modes), `pnpm e2e` with a test for: founder ticks collected, pauses; the cashier cannot add an
order but finishes an open one; founder turns it on; a non-founder cannot open `/founder`. Update `docs/traceability.md`,
`docs/future-plan.md` (two-step verification for founder accounts) and the prompts README. Never claim a check you did not run.

## Stop and ask if
A function needs the service-role key; an existing RLS policy must be loosened; a new dependency seems necessary.
