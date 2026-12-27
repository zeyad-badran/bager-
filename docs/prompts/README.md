# Task specs for Claude Code

One spec = one branch = one small PR. Specs follow the template in `docs/workflow.md`.
Claude chat writes them; Claude Code implements exactly what they say.

## Order of work

| # | Spec | Status | Needs |
|---|---|---|---|
| 1 | [`slice-01-foundation.md`](slice-01-foundation.md) | partly delivered (PR #2) | merge PR #1, then #2 |
| 2 | [`slice-01b-nextjs-scaffold.md`](slice-01b-nextjs-scaffold.md) | delivered, in review (see its delivery record) | merge PR #3 first |
| 3 | [`slice-02-orders-state-machine.md`](slice-02-orders-state-machine.md) | done (PR #7 merged) | nothing external |
| 3b | [`slice-02b-order-audit-and-branch-guard.md`](slice-02b-order-audit-and-branch-guard.md) | done (PR #8 merged, applied to staging) | nothing external |
| 4 | [`spike-claim-token.md`](spike-claim-token.md) | done (PR #10 merged; ADR-0006 accepted) | nothing external |
| 5 | [`spike-anonymous-realtime.md`](spike-anonymous-realtime.md) | done (PR #14 merged; ADR-0007 accepted) | nothing external |
| 6 | [`spike-web-push.md`](spike-web-push.md) | done (PR #12 merged; phone results in the matrix, Part F; ADR-0007 accepted) | nothing external |
| 7 | [`slice-03-customer-claim.md`](slice-03-customer-claim.md) | done (03a PR #16, 03b PR #17 merged; 03a migrations applied to staging; real-phone run by the owner 2026-12-07, see the manual test) | nothing external |
| 8 | [`slice-04-staff-sign-in.md`](slice-04-staff-sign-in.md) | in review: delivered on `feat/slice-04-staff-sign-in` (sign-in, session, branch picker, placeholder, sign-out, local seed password) | nothing external (needs local Docker for `pnpm test:db` supabase mode) |
| 9 | [`slice-05-staff-queue-board.md`](slice-05-staff-queue-board.md) | in progress, cut in two PRs (owner, 2026-12-08): 05a merged (PR #20: read route, read-only board, polling); 05b in review on `feat/slice-05b-board-actions` (add order, duplicate warning, actions, confirmations, conflict message, write routes; inactive branch keeps its status buttons, owner 2026-12-09) | nothing external |
| 10 | [`slice-06-notification-worker.md`](slice-06-notification-worker.md) | in progress, cut in two PRs: 06a merged (PRs #23, #24: database, dispatcher Edge Function, subscribe routes; proof and local end-to-end against a fake push service); 06b merged (PR #25: service worker, notification area, per-branch manifest for the iPhone Home Screen app, owner decision 2026-12-24); owner's real-phone run 2026-12-25/26 recorded, its findings in review on `fix/slice-06b-phone-test-findings` | the open cells of `docs/manual-test-notifications.md` section 4 |
| 11 | [`slice-07-owner-onboarding.md`](slice-07-owner-onboarding.md) | done, cut in two PRs: 07a merged (PR #28: database, local auth settings; applied to staging); 07b merged (PR #29: screens, QR print, change password); owner decisions 2026-12-26: invitation only, platform owner creates every account | `qrcode` dependency approved in the spec |
| 12 | [`slice-08-founder-controls.md`](slice-08-founder-controls.md) | in progress, cut in two PRs (owner request, 2026-12-27): founder-only monthly "collected" tick and pause; restaurant rename. 08a (database) in review on `feat/slice-08a-founder-controls-db`; 08b (screens) not started, waits for the 08a merge | slice 07 merged |

Spikes produce a report in `docs/spikes/<name>.md`; Claude chat turns the report into an ADR decision.
Planned after slice 08, not written yet: hardening, then the
UI/UX redesign (owner decision, 2026-12-10: last, see `docs/future-plan.md` §6).

## Roadmap change, 2026-11-24 (decided by the product owner)

The POS connector (blueprint Phase 4: FR-04, FR-05, AT-01 ingest half, AT-10) is **deferred until the first client exists**.
There is no pilot restaurant yet, so the POS provider is unknown and no adapter may be written (ADR-0002 stays Proposed).
Build order instead: the three spikes, then the customer page, staff board and notification worker, all driven by
**manual orders** (FR-06) through the existing state machine. Pilot country and POS provider stay open decisions.
When a client signs, the first step is the provider evaluation in blueprint §12.2 and §12.3.

## Launch prompt (paste into Claude Code, replace the spec name)

```text
Read CLAUDE.md first, then docs/code-style.md and docs/workflow.md.
Implement docs/prompts/<SPEC>.md exactly as written, on its own branch from main.

Rules for this session:
- Follow the spec's Scope, Out of scope and Acceptance sections literally. If code and docs disagree, or a
  "Stop and ask if" condition is met, stop and ask me before continuing.
- No paid services, no accounts, no production or real credentials, no new dependency the spec does not name.
- Write the tests first where the spec says so. Run `pnpm check` (and `pnpm test:db` if you touched
  supabase/) before saying you are done. Never claim a check passed unless you ran it.
- Migrations are append-only: new files only, never edit an existing one.
- Every file gets the header comment from docs/code-style.md with its FR-/AT- IDs. Update docs/traceability.md.
- Commits: Conventional style with FR-/AT- IDs. Open one small PR.
- Finish with the hand-off block from docs/workflow.md, including everything you could NOT verify.
```
