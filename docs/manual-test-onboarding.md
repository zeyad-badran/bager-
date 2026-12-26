# Manual test: restaurant onboarding (slice 07)

Serves: FR-01, FR-02, FR-03, FR-07 · AT-02, AT-11 · slice 07.

For the platform owner: the whole path from the invitation to a customer scanning the printed code. Sections 1 to 4 are what you do for
every restaurant, section 5 is the walk through the screens, section 6 is the same on your laptop.

The rules (owner decision, 2026-12-26): nobody registers on their own, the app sends no email, and you create **every** account.
One invitation gives one restaurant.

## 1. Hosted dashboard settings (once per Supabase project)

`supabase/config.toml` changes the **local** stack only. Set the same in the dashboard, under **Authentication**. Menu names may
differ slightly between dashboard versions.

| Where | Setting | Value |
|---|---|---|
| Sign In / Providers | Allow new users to sign up | **off** |
| Sign In / Providers | Allow anonymous sign-ins | **off** |
| Sign In / Providers → Email | Email provider | **on** (staff sign in with it) |
| Sign In / Providers → Email | Confirm email | **on** |
| Sign In / Providers → Email | Secure email change | **on** |
| Sign In / Providers → Email | Minimum password length | **10** |

Turning sign-up off does not stop you from creating accounts in the dashboard, and existing accounts can still sign in.

**Why "Confirm email" matters here:** an invitation belongs to an email address. A signed-in person can ask Supabase to change their own
account email, so a change must be confirmed from the new inbox. Otherwise someone could take over another person's open invitation.

Check it: sign in to the staff page with an existing account (works). There is no sign-up page to try.

## 2. Let a new restaurant owner in

Do it in this order: **account first, then invitation**.

1. **Create the account.** Authentication → Users → Add user → Create new user. Enter the person's email and a temporary password
   (at least 10 characters), and tick **Auto Confirm User**.
2. **Invite the email.** In the SQL Editor, with the person's email in place of the example:

   ```sql
   insert into private.restaurant_owner_invites (email)
   values (lower(btrim('owner@example.com')));
   ```

   The email must be the one of the account. Capital letters and spaces around it do not matter.
   An error containing `restaurant_owner_invites_pkey` means this email was already invited (see section 3).
3. **Give the person the temporary password** yourself, not by a message that others can read. They change it after the first sign-in
   with **Change password** at the top of every staff page.

Staff accounts (cashier, kitchen, manager, auditor) need **step 1 only**. The restaurant's owner then gives them a role.

## 3. Look after invitations

```sql
-- All invitations, newest first. used_at empty = still open.
select i.email, i.created_at, i.used_at, r.name as restaurant
  from private.restaurant_owner_invites i
  left join public.restaurants r on r.id = i.used_restaurant_id
 order by i.created_at desc;

-- Withdraw an invitation that was not used yet.
delete from private.restaurant_owner_invites
 where email = lower(btrim('owner@example.com')) and used_at is null;
```

- A used invitation stays used, also after its restaurant is deleted.
- The email is the key, so one email can create one restaurant. A second restaurant needs a second account with another email.

## 4. Deleting an account

Deleting an account in the dashboard also removes its roles. If the person is the **only owner** of a restaurant, the database refuses
and the dashboard shows an error ("a restaurant must keep at least one owner"). Make someone else an owner first.

## 5. The screens, step by step

You need: two accounts from section 2 (an owner who is invited, a cashier who is not), a printer or a second screen, and a phone.
The web server must have `PUBLIC_BASE_URL` set to the address customers use, for example `https://pager.example.com`: `https`, and no
path after the name. A code you print contains this address. **If the address changes later, every printed code stops working.**

| # | Do this | You should see |
|---|---|---|
| 1 | Sign in at `/staff` as the invited owner | "Create your restaurant" |
| 2 | Enter a name, create | "Add a branch" for the new restaurant |
| 3 | Enter a branch name, keep `Asia/Amman`, add | "… is ready. What to do next" with three steps |
| 4 | **Add your staff**: an email without an account, role Cashier, your branch | A message that the account must be created first, and by whom |
| 5 | The cashier's email, role Cashier, your branch | "… was added", and the person in the list |
| 6 | **Remove** on your own row, confirm | Refused: a restaurant needs at least one owner |
| 7 | **Branches → QR code → Print** | One A4 page: names, code, instruction in both languages, the link. No buttons or menus on the paper |
| 8 | Sign out, sign in as the cashier | Straight to the order board of that one branch, without "Manage restaurant" |
| 9 | As the cashier, add an order number on the board | The order under "New" |
| 10 | Scan the printed paper with a phone, type that number | The restaurant's and branch's name, then the order's status |
| 11 | As the cashier, move the order to ready | The phone shows it within a few seconds |
| 12 | **Change password** as the cashier, sign out, sign in with the new one | Works; the old password is refused |
| 13 | Sign in with an account that has no role and no invitation | "No access yet" with that account's email, and no form |

Also try: a manager sees the staff list without buttons; a branch that is switched off is marked inactive in the list, and its QR page warns
that customers cannot use the code; the same screens with the browser in Arabic.

## 6. Try it on the local stack

`pnpm exec supabase stop`, then `pnpm exec supabase start` (the sign-in settings are read at start), then `pnpm exec supabase db reset`.
**The reset deletes all local data**, including accounts and restaurants you added yourself. Then in Studio (`http://127.0.0.1:54323`):

1. Do section 2 with `new.owner@example.test`. The insert reports success. Create `new.cashier@example.test` too, without an invitation.
2. Run the insert again: it is refused (`restaurant_owner_invites_pkey`).
3. Authentication → Users: delete `alpha.owner@example.test`. It is refused, and the user is still in the list.
4. Put `PUBLIC_BASE_URL=http://localhost:3000` in `apps/web/.env.local`, restart `pnpm dev`, and do section 5.

With a `localhost` address the QR page warns that the code works on this computer only: a phone cannot open it, so step 10 needs the link
typed in the laptop's browser instead. Remove the `PUBLIC_BASE_URL` line and restart: the QR page says what is missing and shows no code.

## 7. What was verified, and what was not

Slice 07b, verified by Claude Code on the laptop (2026-12-26):
- The browser test `apps/web/e2e/staff-onboarding.spec.ts` passes with the test doubles, and was also run once against a separate
  throwaway Supabase stack with real Auth and row-level security: restaurant, branches, staff, last owner, password change, who may not manage.
- The QR sheet makes one A4 page in English and in Arabic (PDF from Chromium), and a decoder read the exact link from it.

Slice 07a, verified by Claude Code on the laptop (2026-12-26), on a separate throwaway Supabase stack with its real Auth and API:
- Sign-up is refused (`signup_disabled`), a 9-character password is refused, and the seeded users still sign in.
- An account created through the admin API while sign-up is off, then invited, creates one restaurant; the second try gets 403.
- Deleting the account of an only owner is refused (422); deleting a cashier works.
- A signed-in person asked to change their own email to an invited address: Auth tried to send a confirmation email first, the account
  kept its old email, and the invitation stayed out of reach. (The throwaway stack had no mail service, so the request ended in an error.)

Not verified:
- Paper: nothing was printed, and no phone camera scanned a code (steps 7 and 10).
- Safari and Firefox, and the printing dialog of a real phone or tablet.
- The Arabic texts are drafts and need a native reader.
- The hosted project: none of the settings in section 1 were read or changed. The menu names come from memory of the dashboard.
- The steps in section 6 by hand in Studio (the same actions were done through the API and SQL instead).
