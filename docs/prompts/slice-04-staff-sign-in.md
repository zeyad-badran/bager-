# Slice 04 — Staff sign-in, session and branch access

Status: ready (after the docs PR that adds this spec is merged to `main`)
Covers: FR-03 (staff authenticate; permissions enforced server-side and scoped), FR-02 (branch-scoped access in the UI), AT-02, AT-11 (UI and route layer), FR-18 (staff text in English and Arabic)
Phase: 6 — Employee dashboard (foundation: who is the staff member and which branch may they work in)

## Goal
A staff member can sign in with email and password, stay signed in, pick a branch they may work in, and sign out. Every staff page and
route knows who the user is, which restaurant and branches they belong to, and with which roles, read from Postgres under the user's
own session so RLS decides. Nothing about orders yet: slice 05 builds the board on top of this. No sign-up, no invitations, no password reset.

## Read first
`CLAUDE.md`, `docs/code-style.md`, `docs/workflow.md`, blueprint §4.3, §8.3, §11, FR-02, FR-03, AT-02, AT-11, ADR-0001, ADR-0003 (Proposed: no host-specific APIs),
slice 01 migrations (profiles, memberships, helper functions, RLS), `apps/web/src/modules/identity` and `tenancy`, `docs/spikes/anonymous-realtime.md` §"jwt" only if useful,
and the customer module `apps/web/src/modules/claims` as the model for thin handlers → service → repository.

## Scope

### 1. Authentication with Supabase Auth (email and password)
- Add **`@supabase/ssr`** to `apps/web` (this spec names it, so it is approved; any other new dependency still needs a stop-and-ask).
  `@supabase/supabase-js` is already a dependency from slice 03.
- A new module `apps/web/src/modules/staff-access` (public `index.ts`) holds the rules; the user-session client is created in **one file**,
  `supabase-user-client.ts`, using only the **public** values `NEXT_PUBLIC_SUPABASE_URL` and `NEXT_PUBLIC_SUPABASE_ANON_KEY` and the user's cookie session.
  **It never uses the service-role key.** The slice 03 service client in the claims module stays the only place that key is named.
  Extend `scripts/check-module-boundaries.mjs` and its test so that: the service key is still confined to the claims repository, and `@supabase/ssr` and the
  user client are confined to `staff-access/supabase-user-client.ts` (a new rule, say `USER-CLIENT`). Customer code must not import it.
- Session in secure cookies managed by `@supabase/ssr` (`HttpOnly`, `Secure` except on local http, `SameSite=Lax`). Refresh the session in the request
  pipeline the way `@supabase/ssr` documents, without a host-specific API. No tokens in `localStorage`, no tokens in URLs or logs.
- Pages: `/staff/sign-in` (email, password, one generic failure message that never says which of the two was wrong), `/staff` (branch picker or redirect),
  and a sign-out action. Unauthenticated access to any `/staff/**` page redirects to sign-in; to any `/api/staff/**` route returns 401 with the same body every time.
- Rate limiting on sign-in: rely on Supabase Auth's built-in limits for now and **say in the hand-off exactly what they are** in `supabase/config.toml` (do not change them). A stronger limiter is out of scope.

### 2. Who is this person, and where may they work
- `staff-access/staff-context.ts`: one server function, `getStaffContext()`, that returns the signed-in user, their display name, and their memberships
  (restaurant, role, branch or restaurant-wide) **read through the user's own session** from `public.memberships`, `public.restaurants` and `public.branches`, so RLS
  does the filtering. It returns the **accessible branches** only (restaurant-wide staff see every branch of their restaurant; branch-scoped staff see theirs; inactive branches are shown as inactive).
  A person with no membership gets an empty context and a plain "no access" page, never an error page that reveals anything.
- Use the existing pure helpers in `identity` and `tenancy` (`can`, `canAccessBranch`) for **UI hints only**; the database decides for real.
- `/staff` shows the branch picker (name, restaurant name, role) when there is more than one accessible branch, goes straight to `/staff/<branchId>` when there is exactly one,
  and shows "no access" when there are none. `/staff/<branchId>` in this slice is a placeholder page ("Signed in as … at …, role …"; slice 05 replaces it). A branch id the person may not access returns the same
  "not found" page as an unknown id (AT-11: no difference between "exists but not yours" and "does not exist").
- Auditors may sign in and see the picker (they will get a read-only board later).

### 3. Local development users
- `supabase/seed.sql` is local only (it is never pushed to staging). The seeded users have no password today. Add a **local-only** password for the synthetic users with a plain,
  obviously fake value (documented in the seed header and in `docs/manual-test-staff-sign-in.md`), set with Postgres `crypt()` on `auth.users.encrypted_password`
  and confirmed emails, so the owner can sign in as `alpha.cashier@example.test` and the others. This must not look like a real credential to `pnpm check:secrets`; if the tripwire flags it,
  stop and ask instead of weakening the tripwire. No new migration: seed only.
- Staging and production get **no** seeded users. Real staff accounts come with the owner onboarding slice (see `docs/future-plan.md` §5).

### 4. Text and layout
- All text through i18n in **English and Arabic**, layouts work LTR and RTL (logical CSS properties). Staff locale follows the same rule as customers: Accept-Language, and the user's `profiles.preferred_locale` when
  one is saved (check the column; if it does not exist, ignore it and say so).
- Staff UI is used on a counter tablet or a laptop: large touch targets (at least 44 px), clear focus, labels on every field, errors announced to screen readers, WCAG 2.2 AA for these pages.
- No sign-up link, no "forgot password" link: say "Ask the restaurant owner for access" on the sign-in page (a string in both languages).

### 5. Docs
`docs/traceability.md` rows (FR-02, FR-03, AT-02, AT-11, FR-18 for staff pages); `docs/manual-test-staff-sign-in.md` (short, how to sign in as each seeded user on the local stack and what each should see).

## Out of scope
Orders, the board, creating orders or changing statuses (slice 05); sign-up, creating a restaurant or branch from the UI, invitations, password reset, social or magic-link sign-in, two-factor, the
service-role key anywhere in staff code, a Realtime client, push, customer pages, billing, hosted Supabase, any host-specific API (ADR-0003 is Proposed), a new migration (none is needed; if you think one is, stop and ask).

## Acceptance
Tests first, names carry IDs.
- `pnpm check` and `pnpm e2e` pass. `pnpm test:db` passes if you touched `supabase/` (the seed change counts). Never say a check passed unless you ran it.
- Unit tests (Vitest): `getStaffContext` with a fake repository for each seeded role and for a user with no membership and for a **branch-scoped** user (only their branch listed); branch-access decision for an unknown id and for another tenant's id gives **the same answer**; sign-in form validation and the generic failure message; the redirect rule for unauthenticated users; i18n completeness (English and Arabic) for every new key; the boundary checker's new `USER-CLIENT` rule and that the service key is still confined.
- SQL or integration check that **proves RLS does the filtering**: signed in as `alpha.cashier` (Downtown only) the user's session cannot read Alpha Airport or any Beta row; as `alpha.owner` it sees both Alpha branches and no Beta row; as `stranger` it sees nothing. If this can be tested with the existing SQL helpers, add it to `supabase/tests/`; if it needs a real Auth session, do it in the manual test and say so.
- Playwright smoke (production build, no database, a small in-memory fake like slice 03b's): unauthenticated `/staff` goes to the sign-in page in English and Arabic with the right `lang` and `dir`; a wrong password shows the generic message; sign-in then branch picker then the placeholder page; sign-out returns to sign-in; `/api/staff/...` without a session returns 401.
- No service-role key, no `@supabase/ssr` import and no session token in any customer route or in the browser bundle (check the bundle like slice 03b did).
- By hand (owner, local stack): sign in as `alpha.cashier@example.test` (one branch, goes straight to Downtown), as `alpha.owner@example.test` (picker with two branches), as `stranger@example.test` (no access), try an Alpha Airport URL as the cashier (same "not found" as a made-up id), sign out. Written in `docs/manual-test-staff-sign-in.md`.

## Stop and ask if
- Sign-in cannot work without the service-role key, or without a new migration, or without a dependency other than `@supabase/ssr`.
- `@supabase/ssr` needs a host-specific feature to refresh the session.
- Supabase Auth's local limits or settings must change (`supabase/config.toml` is deployment configuration).
- The seed password trips `pnpm check:secrets` or conflicts with how `auth.users` is seeded.
- RLS does not give the filtering described in section 2 (that would be a schema/RLS finding, not something to patch around in the UI).
- The slice grows past one small PR: propose the cut (suggested: auth and the user client first, branch picker second).

## Notes for the reviewer (Claude chat)
- Unapproved choices: email-and-password only; no sign-up in this slice; the generic failure wording; the seeded local password. Report each in the hand-off if you changed it.
- Ask in the hand-off for Supabase Auth's actual rate-limit values and for the list of what was not verified.
