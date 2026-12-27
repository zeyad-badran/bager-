# Manual test: founder controls (slice 08)

Serves: FR-01, FR-03, FR-06, FR-14 · AT-02, AT-11 · slice 08.

For the product owner (the "founder"): how to become a founder, tick a month as collected, and pause a restaurant that did not pay.
**Slice 08a (this version) has no screens.** The `/founder` page and the messages for staff and customers are added by slice 08b.

The rules (owner decision, 2026-12-27): only founders see any of this. "Collected" is a tick, not a payment. A new month
(calendar month in `Asia/Amman`) starts as not collected. Nothing pauses by itself.

## 1. Become a founder (once per Supabase project)

1. You need an account: Authentication → Users → Add user, with **Auto Confirm User** (see `docs/manual-test-onboarding.md` section 2).
   Use a long password that you use nowhere else: this account can stop every restaurant's orders.
2. In the SQL Editor, with your account's email in place of the example:

   ```sql
   insert into private.platform_admins (user_id)
   select id from auth.users where lower(email) = lower(btrim('founder@example.com'))
   on conflict (user_id) do nothing
   returning user_id;
   ```

   One row back = done. **No row** = you already are a founder, or no account uses this email. Check with:

   ```sql
   select u.email, a.created_at from private.platform_admins a join auth.users u on u.id = a.user_id;
   ```

To remove a founder:

```sql
delete from private.platform_admins
 where user_id = (select id from auth.users where lower(email) = lower(btrim('founder@example.com')));
```

A founder needs no role in any restaurant, and gets none: orders and staff lists stay closed to them.

## 2. What "paused" does

| While paused | |
|---|---|
| New order on the board | refused, in every branch of the restaurant |
| Orders already open | can be moved to preparing, ready, collected or cancelled |
| Customers | can still scan, claim an open order and follow it, and still get the notification |
| Data | nothing is deleted; turning the restaurant on restores new orders at once |

If staff add an order at the same moment as you pause, the one that comes first counts: an order that was first stays open and
can be finished. Once the pause is confirmed, no new order can appear.

## 3. Look at the history

Undo and "turn on" keep the earlier rows.

```sql
-- Collected ticks. undone_at empty = in force.
select r.name, c.month, c.collected_at, c.undone_at
  from private.subscription_collections c join public.restaurants r on r.id = c.restaurant_id
 order by r.name, c.month desc, c.collected_at desc;

-- Pauses. resumed_at empty = paused now.
select r.name, p.paused_at, p.resumed_at
  from private.restaurant_pauses p join public.restaurants r on r.id = p.restaurant_id
 order by p.paused_at desc;
```

- This history is not in the restaurant's own audit log, because restaurant owners can read that one.
- A restaurant with a tick or a pause in its history cannot be deleted (error `23503`), so payment history is never lost by accident.

## 4. Try it

The buttons come with slice 08b. The SQL Editor cannot stand in for them: the founder functions need a signed-in founder, and there
they answer `not permitted`. Until 08b, the automated tests cover them.

## 5. What was verified, and what was not

Slice 08a, verified by Claude Code on the laptop (2026-12-28):
- All database tests, on plain PostgreSQL 17 and on a separate throwaway Supabase stack with real Auth and API.
- Through that stack's API: the statement of section 1 makes a founder; the founder lists, pauses and turns on a restaurant; a cashier's
  new order is refused while paused (HTTP 423); a cashier and a visitor are refused by the founder functions.

Not verified:
- Staging and the hosted project: nothing was run there.
- The staff board's own message for a paused restaurant. Until slice 08b it shows its general error text.
