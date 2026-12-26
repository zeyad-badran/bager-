# Slice 07 — Owner onboarding (restaurant, branches, staff, QR)

Status: ready
Covers: FR-01, FR-02, FR-03, FR-07 (the branch QR), FR-18, AT-02, AT-11, FR-14 (audit)
Phase: owner onboarding (planned after slice 06, see `docs/prompts/README.md`)

Cut in **two PRs**. Do not start 07b before 07a is merged.
- **07a** — database and local auth settings. No screens.
- **07b** — screens: setup, branches, staff, password change, printable QR.

## Goal
A restaurant the platform owner has invited can set itself up without any SQL: create the restaurant, add branches, give existing
accounts a role, and print each branch's QR code. Nobody can register on their own, and nobody who was not invited can create a restaurant.

## Read first
`CLAUDE.md`, `docs/code-style.md`, `docs/workflow.md`, blueprint §4.1, §8.3, §11, migrations `20261120100100`–`20261120100600`,
modules `tenancy`, `identity`, `staff-access`, `supabase/config.toml` (`[auth]`), `supabase/seed.sql`.

## Fixed decisions (owner, 2026-12-26; do not reopen)
- **Invitation only.** Public sign-up is off. The platform owner creates **every** account (restaurant owners and staff) in the
  Supabase dashboard with a temporary password. The app never creates accounts and never uses the service-role key for this slice.
- **No email** is sent by this slice (no invitations by mail, no reset by mail).
- Only an invited email can create a restaurant: **one invitation, one restaurant**.
- Only the **owner** adds, changes or removes staff (as the current policies say). Managers may see the staff list, edit the
  branches they manage and print QR codes.
- The role matrix for orders does not change.

## Scope — 07a (database)
New migration files only, commented, verified in `DB_MODE=plain` and `DB_MODE=supabase`.

1. **Restaurant invitations.** `private.restaurant_owner_invites` (lower-cased email as key, `created_at`, `used_at`,
   `used_restaurant_id`). No grant to `anon` or `authenticated`. The platform owner inserts rows in the SQL Editor; document the
   exact statement in `docs/manual-test-onboarding.md`.
2. **Replace `create_restaurant`** (`create or replace` in a new migration): the caller's own email, read from `auth.users` by
   `auth.uid()`, must have an unused invitation; lock the row, create restaurant and owner membership, mark it used, all in one
   transaction. Every refusal gives the same error. Add `can_create_restaurant()` for the screen.
3. **Staff functions** (`security definer`, `search_path = ''`, execute for `authenticated` only, each checks the caller's role first):
   - `add_staff_member(restaurant_id, email, role, branch_id)` — owner only. Finds an existing account by email. Returns a result
     (`added`, `already_member`, `no_account`), never a user id. The branch must belong to the restaurant.
   - `list_staff(restaurant_id)` — owner or manager: membership id, email, display name, role, branch id. A branch-scoped manager
     gets only their branch's rows.
4. **Last owner guard.** A restaurant can never be left without an owner through delete or role change. Deleting a whole
   restaurant (cascade) must still work.
5. **Local auth settings** (approved by this spec): `enable_signup = false`, `minimum_password_length = 10`. Keep seed users
   working. Write the matching hosted dashboard settings in the manual test for the owner to set.

Tests first: not invited / used invitation / two concurrent calls with one invitation; an owner of A cannot list, add, change or
remove anything in B (AT-02, AT-11); manager and cashier are refused by `add_staff_member`; last owner; a removed member loses
access on the next request. Update the existing `create_restaurant` tests.

## Scope — 07b (screens)
All text through i18n (English and Arabic, RTL safe). Server code checks the role, and RLS checks again. Writes use the person's
own session.

1. **First sign-in:** no membership and invited → "Create your restaurant". No membership and not invited → a clear message.
2. **Restaurant management** (link from the branch picker for owner and manager): branches — add, edit name, customer display name,
   time zone (from a list, default `Asia/Amman`), default language, active or inactive. No delete.
3. **Staff** (owner; read-only for manager): list, add by email with role and branch, change, remove with confirmation. For
   `no_account`, say that the account must be created first and who to ask.
4. **Change my password** for any signed-in staff member (their own session).
5. **QR page per branch:** printable (A4) with restaurant and branch name, the QR, a short instruction in both languages, and the
   link as text. The link is `<PUBLIC_BASE_URL>/b/<branchId>`. `PUBLIC_BASE_URL` is a server setting; add it to `.env.example`.
   If it is missing, or is not `https` and not localhost, show why and print nothing. Warn that a printed QR stops working if the
   address changes. **New dependency approved:** `qrcode` (MIT), pinned exact version, server side only, output as SVG.
6. After the first branch, show the next steps: add staff, print the QR, place a test order on the board.
7. `docs/manual-test-onboarding.md`: the whole path for the product owner, from invitation to scanning the printed code.

## Out of scope
Public sign-up, email sending, password reset by email, creating accounts from the app, POS, billing, logos or colors, queue
settings, deleting restaurants or branches, a platform admin screen, hosting or deployment config, the UI redesign.

## Acceptance
`pnpm check`, `pnpm test:db` (both modes), `pnpm e2e` with a test for: invited owner creates restaurant and branch, adds a
cashier, the cashier sees only that branch, the QR link opens that branch's number page. Update `docs/traceability.md` and the
prompts README. Never claim a check passed that you did not run.

## Stop and ask if
A function needs the service-role key; an existing RLS policy must be loosened; a second dependency seems necessary; the seed or
CI cannot work with sign-up turned off.
