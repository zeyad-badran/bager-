# Manual test: staff queue board (slice 05)

Serves: FR-11, FR-10, FR-06, AT-05, AT-06, AT-09, AT-11, FR-18 · slice 05 Acceptance ("By hand").

Slice 05 ships as two PRs (cut approved by the owner): **05a** is the read-only board (this page, section 2), and
**05b** adds the add field, the actions and the confirmations (section 3, the full demo with the customer's phone).
Everything is local and synthetic. Do not use a hosted project or any real key.

## 1. Start

Same as `docs/manual-test-staff-sign-in.md` §1: `pnpm exec supabase start`, `pnpm exec supabase db reset` (it also
re-dates the seeded orders to "a few minutes ago"), set the two `NEXT_PUBLIC_` values in `apps/web/.env.local`, then
`pnpm build` and `pnpm --filter web exec next start --port 3000`. Password for every seeded user: `local-dev-only`.

## 2. Read-only board (slice 05a)

1. Sign in as `alpha.cashier@example.test`: straight to **Alpha Downtown**. Three columns: NEW **42**, PREPARING **7**
   (with **Delayed** once it is more than 10 minutes old), READY **15** ("Ready since …" in the branch's time zone).
   "Recently closed (1)" opens to show 16, cancelled (for 30 minutes after the reset). The collected 7 from hours ago is not shown.
2. Type ` 15 ` or `٤٢` in "Find an order number": only that card stays.
3. Leave the board open and add an order from a terminal (database owner, test data only, like the seed does):
   ```sh
   docker exec supabase_db_bager psql -U postgres -c "insert into public.orders (restaurant_id, branch_id, ticket_number, source) values ('10000000-0000-4000-8000-000000000001', '20000000-0000-4000-8000-000000000001', '55', 'manual')"
   ```
   The card **55** appears in NEW within about 3 seconds, without a reload. (Slice 05b replaces this with the Add field.)
4. Stop Docker's database for a moment (or turn the laptop's network off): a calm "Reconnecting…" line appears and the
   cards stay as they were. Restore it: the line goes away.
5. Sign in as `alpha.auditor@example.test` and open Alpha Downtown: the same board with a **Read-only** label.
6. Arabic: set the browser language to Arabic (or sign in as `alpha.kitchen@example.test`, who has Arabic saved) and
   reload: right-to-left, the numbers still large and readable.
7. A phone-width window (or the phone on the same network, `http://<laptop-ip>:3000`): one column at a time with a tab
   bar showing counts.
8. `http://localhost:3000/api/staff/branches/20000000-0000-4000-8000-000000000011/orders` (Beta Mall) as the Alpha
   cashier: `404 {"error":"NOT_FOUND"}`, the same as a made-up id. Signed out: `401 {"error":"UNAUTHORIZED"}`.

## 3. Full demo with the customer page (slice 05b)

1. Sign in as `alpha.cashier@example.test`, open Alpha Downtown, add order `55`.
2. On the phone, open the customer entry page and claim `55`.
3. Tap Start preparing, then Mark ready: the phone turns green within about 5 seconds.
4. Tap Mark collected: the confirmation shows 55 huge; confirm; the card leaves the board; the phone shows Collected.
5. Add `55` again while the first is still open: the duplicate warning appears. Cancel it.
6. Conflict: sign in as `alpha.kitchen@example.test` in a second browser; both tap the same card; the second sees the
   conflict message and the latest state.
7. Sign in as `alpha.auditor@example.test`: board visible, nothing clickable.
8. Arabic: switch the browser's language, reload: right-to-left, numbers still large and readable.

## 4. What was verified, and what was not (slice 05a)

Verified by Claude Code on the laptop (2026-12-08), production build against the local stack's real Supabase Auth and
Postgres (RLS on `orders`), Chromium:
- Steps 1, 2, 3, 5, 6, 7, 8 of section 2 (step 3 timed: an inserted order appeared on the board after 2.6 to 3.2 s, five runs).
- The read route returns only id, ticket number, status, version, source, created, updated and ready time; `no-store`;
  304 with the ETag.

Not verified:
- Step 4 (reconnecting) against the real stack; it is covered by the polling unit tests and the code path is the same as
  the customer page's.
- A real counter tablet or phone, touch use, screen readers (VoiceOver, TalkBack, NVDA), 200 percent zoom.
- The time from a status tap to the customer page changing: there is no status button until slice 05b.
- The Arabic wording (drafts, FR-18 native review).
