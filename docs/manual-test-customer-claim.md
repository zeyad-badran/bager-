# Manual test: customer claim and status page (slice 03)

Serves: FR-07, FR-08, FR-09, FR-12 (in-page READY alert), FR-13, FR-18 · AT-03, AT-04, AT-08 (open-page half)
· ADR-0006, ADR-0007 · slice 03 item 6.

How to try the customer pages on a laptop and on two phones against the **local** Supabase stack. Everything here
is local and synthetic. Do not use a hosted project or any real key.

## 1. Start the local stack and the app (laptop)

1. Start Docker, then from the repo root:
   ```sh
   pnpm exec supabase start
   pnpm exec supabase db reset      # migrations + seed: fresh orders, no old sessions or rate-limit rows
   pnpm exec supabase status        # shows API URL and service_role key for THIS local stack
   ```
2. Create `apps/web/.env.local` (git ignores it, so **never commit it**). Use `.env.example` as the template:
   - `SUPABASE_URL`: the local API URL from `supabase status` (normally `http://127.0.0.1:54321`).
   - `SUPABASE_SERVICE_ROLE_KEY`: the local `service_role` key from `supabase status`. This is the throwaway key of
     your own Docker stack, never a hosted one.
   - `CLAIM_SERVER_KEY`: any random value of at least 32 bytes, e.g. `openssl rand -base64 48`.
3. Build and start the production server, listening on the network so the phones can reach it:
   ```sh
   pnpm build
   pnpm --filter web exec next start -H 0.0.0.0 --port 3000
   ```
4. Find the laptop's LAN address (Windows: `ipconfig`, the IPv4 address of the Wi-Fi adapter, e.g. `192.168.1.33`).
   The phones must be on the same Wi-Fi. If they cannot connect, allow Node.js through the Windows firewall for
   private networks.

## 2. Seeded data to use

Branch **Alpha Downtown** (restaurant Alpha Burgers, time zone Asia/Amman):
entry URL `http://<laptop-ip>:3000/b/20000000-0000-4000-8000-000000000001`

| Order id | Ticket | Status after reset |
|---|---|---|
| `30000000-0000-4000-8000-000000000001` | `42` | new (use this one) |
| `30000000-0000-4000-8000-000000000003` | `7` | preparing (another `7` is collected: only the open one is claimed) |
| `30000000-0000-4000-8000-000000000004` | `15` | ready |

Any other number (e.g. `999`) shows the one generic failure text (AT-03).

## 3. Change an order's status as staff

`transition_order` is the staff function. It needs a signed-in staff user, so the SQL takes the seeded cashier's
identity with the same JWT-claims technique as the SQL tests. Run it in the local database container (the name is
`supabase_db_<project_id>`; see `docker ps`):

```sh
docker exec -i supabase_db_bager psql -U postgres -At <<'SQL'
begin;
select set_config('request.jwt.claims',
  '{"sub":"00000000-0000-4000-8000-000000000003","role":"authenticated"}', true);
set local role authenticated;
select status, version from public.transition_order(
  '30000000-0000-4000-8000-000000000001',  -- order 42
  1,                                       -- its CURRENT version (new = 1, then 2, 3 ...)
  'preparing');                            -- next status: preparing, ready, collected or cancelled
commit;
SQL
```

The version must be the current one (optimistic concurrency). For order 42 after a reset: `1 → preparing`,
`2 → ready`, `3 → collected`.

## 4. Steps

On the **laptop** (any browser) first, then on the **phones**:

1. Open the entry URL. Expect the restaurant and branch name and one field, "Order number".
   - On a phone set to Arabic, the page is Arabic and right-to-left.
2. Type `999` and submit. Expect "We could not find an open order with this number here…". The field stays.
3. Type `42` and submit. Expect the status page: **42** in large type, "Show your receipt when you collect.",
   "Order received", the branch name, "Keep this page open. It updates by itself." and the devices panel with
   "Phones following this order: 1". The tab title is "Order 42". No install card appears (notifications are off
   in this slice).
4. Second phone: open the same URL, claim `42`. On the first phone, pull to refresh or switch back to the tab:
   "Phones following this order: 2", "This phone", "Other phone 1" with a Remove button.
5. Run the SQL above with `1 → preparing`. Within about 5 seconds both phones show "Being prepared".
6. Run it with `2 → ready`. Within about 5 seconds both phones show the full green **READY** panel, "Ready since
   <time>" in Amman time, and the tab title "Ready: order 42". Android Chrome vibrates once (only while the page is
   open). An iPhone does not vibrate: there is no vibration on iPhone web pages.
7. On the first phone press **Remove** next to "Other phone 1". Within about 5 seconds the second phone shows
   "This phone no longer follows an order".
8. Run it with `3 → collected`. The first phone shows "Collected"; the "Keep this page open" line and the devices
   panel disappear.
9. Optional: with the page open, turn on airplane mode for a minute. Expect a calm "Reconnecting… The status below is the last one we received." line and the
   last real status. Turn it off: the page catches up by itself.

Reset with `pnpm exec supabase db reset` to run it again.

## 5. What was verified, and what was not

Verified by Claude Code on the laptop (2026-12-07): every step above except 9, against the local stack and the
production build. Two emulated phones in Chromium (iPhone 13 size in English, Pixel 7 size in Arabic) showed READY
5.0 seconds after `transition_order` committed. Screenshots checked for layout in English (LTR) and Arabic (RTL).
The Playwright smoke tests (`pnpm e2e`) cover the same flow against an in-memory fake of the database.

**Not verified, needs the owner's real phones:**
- iPhone Safari and Android Chrome on real hardware over Wi-Fi (only Chromium emulation was used, no WebKit).
- That polling resumes after the phone is locked and unlocked, and after switching apps (the code polls on
  `visibilitychange`, `focus` and `online`; real browsers may freeze background tabs differently).
- `navigator.vibrate` on a real Android phone.
- Airplane mode / Wi-Fi loss and the "Reconnecting…" line on a phone (step 9).
- Text at 200 percent and the system large-text settings on iOS and Android.
- A screen reader (VoiceOver, TalkBack) announcing the status change through `aria-live`.
- The Arabic wording: it is a draft and needs a native review (FR-18).

## Results recorded by the owner (2026-12-07, real phones)

Run by the owner on the local scratch stack, production build, over the same Wi-Fi (`http://<laptop-ip>:3100`; port 3000 was
taken by other programs on the laptop, which made the first attempts return a generic 404).
An iPhone in a **Safari tab** and an Android phone (Chrome-family browser, browser not recorded) both worked:

| Check | Result |
|---|---|
| Claim order 42 on iPhone and on Android | worked |
| New to PREPARING to READY reached both phones | worked, both changed at the same moment |
| Two phones following one order ("Phones following this order: 2") | worked |
| Remove on one phone: the other said it no longer follows an order | worked |
| iPhone in a Safari tab: no install card | confirmed (card is off in this slice) |
| Phone locked, status changed, phone unlocked: page caught up | worked |
| Laptop browser: READY panel, "Ready since" in Amman time, readable | worked |

Still **not verified**: Arabic on a phone (the laptop-language test was not reported), airplane mode, `navigator.vibrate`
on Android, text at 200 percent, VoiceOver and TalkBack, Home Screen app behaviour, and any real network or host.
The page has no language switch: it follows the phone's language (Accept-Language); a visible switch is in `docs/future-plan.md` §4.
