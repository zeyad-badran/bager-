# Manual test: staff queue board (slice 05)

Serves: FR-11, FR-10, FR-06, AT-05, AT-06, AT-09, AT-11, FR-18, ADR-0006 (receipt check) · slice 05 Acceptance ("By hand").

Slice 05 shipped as two PRs (cut approved by the owner): **05a** the read-only board (section 2), **05b** the add
field, the actions and the confirmations (section 3, the full demo with the customer's phone).
Everything is local and synthetic. Do not use a hosted project or any real key.

## 1. Start

Same as `docs/manual-test-staff-sign-in.md` §1: `pnpm exec supabase start`, `pnpm exec supabase db reset` (it also
re-dates the seeded orders to "a few minutes ago"), set the two `NEXT_PUBLIC_` values in `apps/web/.env.local`, then
`pnpm build` and `pnpm --filter web exec next start --port 3000`. Password for every seeded user: `local-dev-only`.
For section 3 the customer page must work too: also set `SUPABASE_URL`, the **local** stack's `SUPABASE_SERVICE_ROLE_KEY`
(from `pnpm exec supabase status`, local demo value only) and a random `CLAIM_SERVER_KEY` of at least 32 bytes, as in
`docs/manual-test-customer-claim.md`. Staff code never reads the service-role key; only the customer routes do.

## 2. Read-only board (slice 05a)

1. Sign in as `alpha.cashier@example.test`: straight to **Alpha Downtown**. Three columns: NEW **42**, PREPARING **7**
   (with **Delayed** once it is more than 10 minutes old), READY **15** ("Ready since …" in the branch's time zone).
   "Recently closed (1)" opens to show 16, cancelled (for 30 minutes after the reset). The collected 7 from hours ago is not shown.
2. Type ` 15 ` or `٤٢` in "Find an order number": only that card stays.
3. Leave the board open and add an order from a terminal (database owner, test data only, like the seed does):
   ```sh
   docker exec supabase_db_bager psql -U postgres -c "insert into public.orders (restaurant_id, branch_id, ticket_number, source) values ('10000000-0000-4000-8000-000000000001', '20000000-0000-4000-8000-000000000001', '55', 'manual')"
   ```
   The card **55** appears in NEW within about 3 seconds, without a reload. (Since slice 05b the Add field does this.)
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

1. Sign in as `alpha.cashier@example.test`, open Alpha Downtown, type `55` in "Add an order number" and press Enter:
   the card appears in NEW, the field clears and keeps focus.
2. On the phone (same Wi-Fi, `http://<laptop-ip>:3000/b/20000000-0000-4000-8000-000000000001`), claim `55`.
3. Tap Start preparing, then Mark ready: the phone turns green within about 5 seconds.
4. Tap Mark collected: the confirmation shows 55 huge; confirm; the card leaves the board; the phone shows Collected.
5. Add `60`, then add ` 60 ` again while the first is still open: the duplicate warning appears. Cancel it: nothing
   is added. ("Add anyway" would add the second one.) Reusing a number after its order was collected gives no warning.
6. Conflict: sign in as `alpha.kitchen@example.test` in a second browser; both tap the same card; the second sees the
   conflict message and the latest state.
7. Sign in as `alpha.auditor@example.test`: board visible, nothing clickable.
8. Arabic: switch the browser's language, reload: right-to-left, numbers still large and readable.
9. Cancel order on a NEW or PREPARING card asks first ("Keep order" / "Cancel order"); READY cards have no Cancel.
10. Inactive branch (owner decision 2026-12-09): as the database owner, test data only,
    `update public.branches set is_active = false where id = '20000000-0000-4000-8000-000000000002'`, then open Alpha
    Airport as `alpha.owner@example.test`: the banner shows, the add field is disabled, and the status buttons still
    move the open orders. Set it back to `true` afterwards.

## 4. What was verified, and what was not

### Slice 05b (2026-12-09)

Verified by Claude Code on the laptop: production build against the local stack's real Supabase Auth and Postgres
(`create_manual_order()`, `transition_order()`, RLS), Chromium, with a second browser context at phone size
(390 x 844, touch emulation) standing in for the customer's phone:
- Section 3 steps 1 to 10, driven by a script, not by hand. Step 6 tapped both boards at the same moment: the
  database took one tap (42 went to preparing, version 2) and the other board showed the conflict message (in
  Arabic, for the kitchen account), then the latest state. Step 7: the auditor's POST was answered 403 NOT_ALLOWED by the
  database. Step 10: `transition_order()` moved an order in the inactive branch; `create_manual_order()` answered
  PT422, shown as BRANCH_INACTIVE.
- The collect confirmation showed the number at 128 px, and the order stayed READY in the database until Confirm.
- One `order.ready` outbox event per order marked ready (5 orders, 5 events).
- **Status tap to customer page:** 8 taps at random moments: 0.45 to 4.8 s, mean 3.1 s. Taps made right after the
  phone's previous update (the worst moment) took 4.6 to 5.1 s. The ceiling is the customer page's 5-second poll
  (ADR-0007) plus about 0.1 s for the write and the read.
- Claim rate limits (ADR-0006) stopped the phone after many claims from one IP during the timing runs, as designed;
  a database reset cleared them.

Not verified:
- A real phone and a real counter tablet (the "phone" was a desktop Chromium context at phone size), touch on real
  hardware, iPhone Safari, screen readers (VoiceOver, TalkBack, NVDA), 200 percent zoom.
- Two people on two separate devices; the conflict was produced by two browser contexts on one laptop.
- The Arabic wording (drafts, FR-18 native review).

### Slice 05a (2026-12-08)


Verified by Claude Code on the laptop (2026-12-08), production build against the local stack's real Supabase Auth and
Postgres (RLS on `orders`), Chromium:
- Steps 1, 2, 3, 5, 6, 7, 8 of section 2 (step 3 timed: an inserted order appeared on the board after 2.6 to 3.2 s, five runs).
- The read route returns only id, ticket number, status, version, source, created, updated and ready time; `no-store`;
  304 with the ETag.

Not verified:
- Step 4 (reconnecting) against the real stack; it is covered by the polling unit tests and the code path is the same as
  the customer page's.
- A real counter tablet or phone, touch use, screen readers (VoiceOver, TalkBack, NVDA), 200 percent zoom.
- The time from a status tap to the customer page changing: there was no status button until slice 05b (see above).
- The Arabic wording (drafts, FR-18 native review).
