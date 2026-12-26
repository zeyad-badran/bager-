# Manual test: staff sign-in, branch picker and sign-out (slice 04)

Serves: FR-02, FR-03, FR-18 · AT-02, AT-11 · slice 04 item 5.

How to sign in as each seeded staff user on the **local** Supabase stack and what each should see. Everything here is
local and synthetic. Do not use a hosted project or any real key.

## 1. Start the local stack and the app

1. Start Docker, then from the repo root:
   ```sh
   pnpm exec supabase start
   pnpm exec supabase db reset      # migrations + seed, including the local staff password below
   pnpm exec supabase status        # shows API URL and the anon key for THIS local stack
   ```
2. In `apps/web/.env.local` (git ignores it, so **never commit it**; template: `.env.example`) set:
   - `NEXT_PUBLIC_SUPABASE_URL`: the local API URL from `supabase status` (normally `http://127.0.0.1:54321`).
   - `NEXT_PUBLIC_SUPABASE_ANON_KEY`: the local anon key from `supabase status`.

   Staff pages use only these two public values and the person's own session. The service-role key is not used.
   `NEXT_PUBLIC_` values are built into the app, so **build after** setting them.
3. Build and start:
   ```sh
   pnpm build
   pnpm --filter web exec next start --port 3000
   ```
4. Open `http://localhost:3000/staff`.

## 2. Seeded users

Every synthetic user signs in with the password **`local-dev-only`**. It exists only in `supabase/seed.sql`, which
is never pushed to staging or production. Those environments get no seeded users at all.

| Email | Role | Should see after sign-in |
|---|---|---|
| `alpha.owner@example.test` | owner, all of Alpha Burgers | Branch picker with **Alpha Airport** and **Alpha Downtown** (role Owner). No Beta branch. Since slice 07b also "Manage Alpha Burgers" (see `docs/manual-test-onboarding.md`). |
| `alpha.manager@example.test` | manager, all of Alpha Burgers | Same picker, role Manager, with "Manage Alpha Burgers". |
| `alpha.auditor@example.test` | auditor, all of Alpha Burgers | Same picker, role Auditor (a read-only board comes later). |
| `alpha.cashier@example.test` | cashier, Alpha Downtown only | No picker: straight to **Alpha Downtown** ("Signed in as Alpha Cashier at Alpha Downtown (Alpha Burgers), role: Cashier."). |
| `alpha.kitchen@example.test` | kitchen, Alpha Downtown only | Straight to Alpha Downtown, **in Arabic and right-to-left even in an English browser**: this user has a saved preferred locale (Arabic). |
| `beta.owner@example.test` (and `beta.manager`, `beta.auditor`) | all of Beta Cafe | Picker with Beta Mall and Beta Old Town. No Alpha branch. |
| `beta.cashier@example.test`, `beta.kitchen@example.test` | Beta Mall only | Straight to Beta Mall. |
| `stranger@example.test` | no membership | "No access yet" page with the account's email. No form, because this email is not invited. |

## 3. Steps

1. Open `/staff` while signed out: you land on **Staff sign-in**. There is no sign-up link and no "forgot password"
   link, only "Ask the restaurant owner for access." With an Arabic browser the page is Arabic and right-to-left.
2. Sign in as `alpha.cashier@example.test` with a wrong password: "Email or password is incorrect." The email stays
   in the field. Try `nobody@example.test` with `local-dev-only`: the **same** message.
3. Sign in as `alpha.cashier@example.test` / `local-dev-only`: you go straight to Alpha Downtown.
4. As the cashier, open the Alpha Airport URL
   `http://localhost:3000/staff/20000000-0000-4000-8000-000000000002`, then a made-up one
   `http://localhost:3000/staff/20000000-0000-4000-8000-0000000000ff`: both show the same **Branch not found** page
   (AT-11: "not yours" and "does not exist" look identical).
5. Open `http://localhost:3000/api/staff/session`: JSON with Alpha Downtown only.
6. Go back to Alpha Downtown and press **Sign out**: you are on the sign-in page; `/staff` sends you there again and
   `/api/staff/session` answers `401 {"error":"UNAUTHORIZED"}`.
7. Sign in as `alpha.owner@example.test`: picker with two branches. Choose Alpha Airport: the placeholder says
   "Signed in as Alpha Owner at Alpha Airport (Alpha Burgers), role: Owner." with a **Change branch** button.
8. Sign out, sign in as `stranger@example.test`: "No access yet".
9. Sign out, sign in as `alpha.kitchen@example.test` in an English browser: the page is Arabic. Open a customer
   page such as `/b/20000000-0000-4000-8000-000000000001`: it is English again (the preference only affects staff pages).

Reset with `pnpm exec supabase db reset` whenever you like.

## 4. Sign-in rate limits (Supabase Auth, local `supabase/config.toml`, not changed by this slice)

- `[auth.rate_limit] sign_in_sign_ups = 30`: sign-up and sign-in requests per **5 minutes per IP address**.
- `token_refresh = 150`: session refreshes per 5 minutes per IP.
- `token_verifications = 30`: OTP / magic-link verifications per 5 minutes per IP (not used by staff sign-in).
- When the limit is hit the page shows "Too many sign-in attempts. Wait a few minutes and try again."
- Note: since slice 07a `[auth] enable_signup = false` and `minimum_password_length = 10` locally: the Auth API refuses sign-ups, and
  the platform owner creates every account. The matching hosted settings: `docs/manual-test-onboarding.md` section 1.

## 5. What was verified, and what was not

Verified by Claude Code on the laptop (2026-12-08), against the local stack's real Supabase Auth and Postgres
with a production build:
- Steps 1–9 above, with a Chromium tablet-size window (1024×768) in English and Arabic.
- Real sign-in with the seeded password for owner, cashier, kitchen and stranger.
- Wrong password and unknown email give the same Auth answer (`400 invalid_credentials`) and the same page text.
- The session cookie is `HttpOnly`, `SameSite=Lax`, and not `Secure` on local http.

Not verified:
- A real counter tablet (iPad Safari, Android Chrome), touch use and screen readers (VoiceOver, TalkBack, NVDA).
- Text at 200 percent zoom on the staff pages.
- HTTPS: the `Secure` cookie flag is set from the request protocol or `x-forwarded-proto`, but only http was tried
  (hosting is ADR-0003, Proposed).
- Hitting Supabase Auth's rate limit for real (the mapping to the message is unit-tested only).
- Session refresh after the one-hour access token expires (`jwt_expiry = 3600`): the proxy refreshes it by
  `@supabase/ssr`'s documented method, but no run lasted an hour.
- The Arabic wording: drafts that need a native review (FR-18).
