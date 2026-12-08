# Slice 05 — Staff queue board (manual orders, status buttons, receipt check)

Status: blocked-by slice 04 (staff sign-in and branch access merged to `main`)
Covers: FR-11, FR-06 (UI), FR-10 (UI), AT-05, AT-06, AT-09 (UI half), AT-11 (route layer), FR-18; supports the receipt check in ADR-0006
Phase: 6 — Employee dashboard and restaurant admin (the first staff screen)

## Goal
A signed-in staff member opens their branch and sees today's orders in three columns, NEW, PREPARING and READY. They can add a manual order by typing its number,
move an order forward with one tap, hand it over after checking the customer's receipt, and cancel it. Two staff working at once never overwrite each other: the second one
sees a clear conflict message and the latest state. With the customer pages from slice 03, this makes the whole product work end to end without SQL.

## Read first
`CLAUDE.md`, `docs/code-style.md`, `docs/workflow.md`, blueprint §5.1, §11.1, FR-06, FR-10, FR-11, AT-05, AT-06, AT-09, **ADR-0006** (receipt-check control), **ADR-0007** (polling; Realtime is not used here either), slice 02 spec and its migrations (`create_manual_order`, `transition_order`, error codes),
slice 04 spec and code (`staff-access`, `getStaffContext`, the user client), `apps/web/src/modules/orders` (`transitions.ts`, `order-service.ts` with its repository interface), and `apps/web/src/modules/claims` for how the customer page normalises an order number.

## Scope

### 1. Data access (no migration)
- Reads: through the signed-in user's own session, `public.orders` is already readable by staff of the branch (`orders_member_select`, RLS). A route returns the branch's **open** orders (`new`, `preparing`, `ready`) plus orders **closed in the last 30 minutes** (a setting), with only: id, ticket number, status, version, source, created, updated, ready time. No customer data exists on an order, and none is added.
- Writes: only the two SECURITY DEFINER functions from slice 02, called with the user's session: `create_manual_order(branch, ticket)` and `transition_order(order, expected_version, to)`. **No `.from('orders').update/insert`.** Boundary check: no staff code writes the tables directly.
- Implement the `orders` module's existing repository interface over the slice 04 user client (in `staff-access` or a new file the boundary rule allows; the package import stays in the one user-client file). Map the database errors exactly as slice 02 documents: `42501` not allowed or not found (one message), `PT409` conflict, `PT422` illegal transition or inactive branch, `22023`, `23514` bad ticket number.
- The service-role key is never used here.

### 2. Routes (thin handlers → service → repository)
Under `apps/web/src/app/api/staff/branches/[branchId]/`: `GET orders` (ETag / `304`, `Cache-Control: no-store`), `POST orders` (body: ticket number, optional `confirmDuplicate`), `POST orders/[orderId]/transition` (body: expected version, target status).
All require a staff session (401 with a fixed body otherwise), a same-origin `Origin` check and `Content-Type: application/json` on writes. A branch the user may not access answers exactly like an unknown branch (AT-11). The role decision is the database's; the routes only translate its answer.

### 3. The board page `/staff/[branchId]`
- Replaces slice 04's placeholder. Header: branch name, restaurant name, who is signed in and their role, sign out, a link back to the branch picker when there is more than one.
- **Three columns** NEW, PREPARING, READY on a tablet or laptop; on a phone width, one column at a time with a tab bar showing counts. Cards are large and readable at arm's length:
  - the **ticket number in very large type** (this is what staff compare with the customer's receipt),
  - elapsed time since created ("4 min"), updated by the page every 30 seconds without a request,
  - a source label ("Manual"),
  - one primary button for the next step: NEW "Start preparing", PREPARING "Mark ready", READY "Mark collected".
- **Delayed orders**: a NEW or PREPARING order older than a setting (default 10 minutes) shows a "Delayed" label with an icon (never colour alone).
- **Search**: one box that filters the visible cards by ticket number (same normalisation as everywhere: trimmed, case-insensitive).
- **Add order**: a large field at the top with an Add button and Enter to submit; after adding, the field clears and keeps focus. Ticket numbers are free text, validated by the database (`23514`); show its message in plain words.
  **Duplicate open number:** if the number already exists among open orders in this branch (compare with the same normalisation the customer claim uses; reuse it through the claims module's public `index.ts` if it is exported there, otherwise add an export and say so),
  show a warning "This number is already open in this branch. A customer will not be able to follow either order." with two buttons: Cancel and "Add anyway" (`confirmDuplicate: true`). The server repeats the check and refuses without the flag. Reusing a number after the earlier order is collected is normal and needs no warning.
- **Mark collected** opens a confirmation that shows the ticket number **huge** and says "Check that the customer's receipt shows this number" with a Confirm button (ADR-0006 compensating control). It is a deliberate second tap, never one tap on the card.
- **Cancel** is a secondary action on NEW and PREPARING cards, behind a confirmation. READY cards cannot be cancelled by the UI (the database allows what blueprint §5.1 allows; follow its table through `transitions.ts`).
- **Recently closed**: a collapsed section listing orders collected or cancelled in the last 30 minutes, read-only, so a mistaken tap can be understood (no undo in this slice).
- **Conflicts (AT-09):** every write sends the version the card was showing. On `PT409` the page shows "This order was changed by someone else. Here is the latest." and refreshes that card from the server; it never silently retries. On `PT422` it shows the plain message and refreshes. While a write is in flight the button is disabled (no double submit).
  No optimistic UI: the card moves when the server has answered.
- **Auditors** see the board read-only: no add field, no buttons, a small "Read-only" label. The UI hint comes from `identity` (add `order.read`, `order.create`, `order.transition` hints that mirror the SQL rule decided by the owner on 2026-11-21: every staff role except auditor; the database still decides).
- **Live updates:** poll `GET orders` about every 3 seconds (a setting returned by the server, like the customer page), pause while hidden, poll at once on `visibilitychange`, `online` and focus, back off with jitter on errors, show a calm "Reconnecting…" line and never an invented state. Reuse the pure polling state machine from slice 03 through the claims module's public `index.ts` if it fits as it is; if it needs more than an export, copy the few rules into the staff module and say so in the hand-off. **No Supabase Realtime** (ADR-0007; a Realtime board is a later, measured decision in `docs/future-plan.md` §5).
- Branch time zone and the customer-style locale rule: times shown in the **branch's time zone**, text in the staff member's locale. Inactive branch: the board shows a clear "This branch is inactive" banner and the **add-order field is disabled**; the status buttons (Start preparing, Mark ready, Mark collected, Cancel) **still work**, because `transition_order()` deliberately lets existing orders finish (migration 20261124100100) and only `create_manual_order()` refuses (PT422). *Owner decision, 2026-12-09 (slice 05b); this replaces the earlier "no add or action buttons".*
- All text in **English and Arabic** through i18n; layouts work LTR and RTL; touch targets at least 44 px (primary buttons larger); no information by colour alone; WCAG 2.2 AA; status changes and new cards announced politely to screen readers (`aria-live="polite"`); keyboard works for Add and the confirmations.
- Visual quality: use the `frontend-design` skill if it is installed, but this spec wins where they conflict. This is a counter tool: clarity and speed beat decoration. No new fonts, no new dependency without asking.

### 4. Settings
One typed settings object in `staff-access` or `orders` (no magic numbers elsewhere): poll interval 3000 ms, delayed threshold 10 minutes, recently-closed window 30 minutes, elapsed-time refresh 30 seconds.

### 5. Docs
`docs/traceability.md` rows (FR-06, FR-10, FR-11, AT-05, AT-06, AT-09, AT-11, FR-18); `docs/manual-test-staff-board.md` (short): the full demo with the customer page, see Acceptance.

## Out of scope
Owner onboarding, sign-up, staff invitations; editing or deleting orders, order items, notes or customer data; reports; undo; the outbox worker or any push (READY already writes its outbox event inside `transition_order`; nothing dispatches it yet); Supabase Realtime or SSE; printing; sounds; POS adapters; showing customer phones or sessions to staff; any new migration (none is needed; if you think one is, stop and ask); billing; hosted Supabase; host-specific APIs.

## Acceptance
Tests first, names carry IDs.
- `pnpm check` and `pnpm e2e` pass; `pnpm test:db` passes if you touched `supabase/`. Never say a check passed unless you ran it.
- Unit tests (Vitest):
  - AT-09 UI half: a stale version produces the conflict message and a refresh of that card, never a retry; two writes in flight cannot be submitted from one button.
  - AT-05, AT-06: the service maps each database error code to the right message; the UI hints for every role (auditor read-only, branch-scoped staff on their branch only).
  - FR-10: only buttons for valid next steps appear for each status (mirror of `transitions.ts`); READY cannot be cancelled from the UI.
  - Duplicate detection: same number in different case and with extra spaces is a duplicate while open; not a duplicate when the earlier order is collected; the server route refuses without `confirmDuplicate`.
  - Elapsed time and the delayed rule with an injected clock; "Ready since" in the branch time zone.
  - Settings, polling reuse, i18n completeness (English and Arabic), route handlers (401, Origin, content type, `no-store`, ETag/304, AT-11: another tenant's branch answers like an unknown one).
  - Boundary: no staff code writes `orders` directly, no service-role key, the user-client import is still confined.
- Playwright smoke if the in-memory fake from slice 03b/04 can serve it without growing past a few hundred lines; otherwise cover the board with component and route tests and say so.
- By hand (owner, local stack, laptop plus the owner's phone), written in `docs/manual-test-staff-board.md`:
  1. Sign in as `alpha.cashier@example.test`, open Alpha Downtown, add order `55`.
  2. On the phone, open the customer entry page and claim `55`.
  3. Tap Start preparing, then Mark ready: the phone turns green within about 5 seconds.
  4. Tap Mark collected: the confirmation shows 55 huge; confirm; the card leaves the board; the phone shows Collected.
  5. Add `55` again while the first is still open: the duplicate warning appears. Cancel it.
  6. Conflict: sign in as `alpha.kitchen@example.test` in a second browser; both tap the same card; the second sees the conflict message and the latest state.
  7. Sign in as `alpha.auditor@example.test`: board visible, nothing clickable.
  8. Arabic: switch the browser's language, reload: right-to-left, numbers still large and readable.
  State what was **not** verified.

## Stop and ask if
- A migration, an RLS change or the service-role key seems necessary.
- The board cannot read orders under the user's session with the existing policies, or `transition_order` and `create_manual_order` cannot be called from the user's session.
- `@supabase/ssr` or the user client from slice 04 has to change in a way that touches sign-in behaviour.
- The duplicate check cannot reuse the customer claim's normalisation without changing slice 03 files beyond an export.
- A new dependency seems necessary.
- The slice grows past one small PR: propose the cut (suggested: routes, service and board reading first; add order, duplicate warning and the actions second).

## Notes for the reviewer (Claude chat)
- Unapproved choices to report in the hand-off if changed: poll every 3 s, delayed after 10 min, recently closed 30 min, duplicate numbers allowed only after an explicit "Add anyway", READY cards cannot be cancelled in the UI, no undo.
- The role rule (every staff role except auditor may do every valid transition, including kitchen cancelling and collecting) is the owner's decision from slice 02 and still differs from blueprint §11.2; the board follows the database.
- Ask in the hand-off for what was not verified on a real tablet and phone, and for the measured time from a status tap to the customer page changing.
