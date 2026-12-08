-- =============================================================================
-- SYNTHETIC seed data for LOCAL development and tests. Never for staging or
-- production, and contains no real people or credentials.
--
-- Two unrelated restaurants, two branches each, one user per role, plus a
-- user with no membership. Fixed ids make test failures easy to read: the last
-- digits identify the thing.
--
--   users        00000000-0000-4000-8000-0000000000NN
--                01 alpha_owner      02 alpha_manager   03 alpha_cashier (Downtown only)
--                04 alpha_kitchen (Downtown only)        05 alpha_auditor
--                11 beta_owner       12 beta_manager     13 beta_cashier  (Mall only)
--                14 beta_kitchen (Mall only)             15 beta_auditor
--                99 stranger (no membership anywhere)
--   restaurants  10000000-0000-4000-8000-00000000000N    01 Alpha Burgers   02 Beta Cafe
--   branches     20000000-0000-4000-8000-0000000000NN    01 Alpha Downtown  02 Alpha Airport
--                                                        11 Beta Mall       12 Beta Old Town
--
-- Serves: FR-01, FR-02, FR-03, AT-02, AT-11 (test fixtures); orders at the end (slice 02);
--         local staff sign-in, password "local-dev-only" for every user (slice 04, see below and
--         docs/manual-test-staff-sign-in.md); alpha_kitchen has a saved preferred locale (Arabic) (FR-18)
-- Inserts run as the database owner, so RLS does not apply to the seed itself.
-- =============================================================================

-- Users. The sign-up trigger creates each profile automatically.
insert into auth.users (id, email, aud, role, raw_user_meta_data) values
  ('00000000-0000-4000-8000-000000000001', 'alpha.owner@example.test',    'authenticated', 'authenticated', '{"display_name":"Alpha Owner"}'),
  ('00000000-0000-4000-8000-000000000002', 'alpha.manager@example.test',  'authenticated', 'authenticated', '{"display_name":"Alpha Manager"}'),
  ('00000000-0000-4000-8000-000000000003', 'alpha.cashier@example.test',  'authenticated', 'authenticated', '{"display_name":"Alpha Cashier"}'),
  ('00000000-0000-4000-8000-000000000004', 'alpha.kitchen@example.test',  'authenticated', 'authenticated', '{"display_name":"Alpha Kitchen"}'),
  ('00000000-0000-4000-8000-000000000005', 'alpha.auditor@example.test',  'authenticated', 'authenticated', '{"display_name":"Alpha Auditor"}'),
  ('00000000-0000-4000-8000-000000000011', 'beta.owner@example.test',     'authenticated', 'authenticated', '{"display_name":"Beta Owner"}'),
  ('00000000-0000-4000-8000-000000000012', 'beta.manager@example.test',   'authenticated', 'authenticated', '{"display_name":"Beta Manager"}'),
  ('00000000-0000-4000-8000-000000000013', 'beta.cashier@example.test',   'authenticated', 'authenticated', '{"display_name":"Beta Cashier"}'),
  ('00000000-0000-4000-8000-000000000014', 'beta.kitchen@example.test',   'authenticated', 'authenticated', '{"display_name":"Beta Kitchen"}'),
  ('00000000-0000-4000-8000-000000000015', 'beta.auditor@example.test',   'authenticated', 'authenticated', '{"display_name":"Beta Auditor"}'),
  ('00000000-0000-4000-8000-000000000099', 'stranger@example.test',       'authenticated', 'authenticated', '{"display_name":"Stranger"}')
on conflict (id) do nothing;

-- Local sign-in for the synthetic users (slice 04). LOCAL ONLY: this file is never pushed to staging or
-- production, which get no seeded users at all.
--
--   Every user above signs in with the password  local-dev-only
--
-- It is deliberately plain and obviously fake. It is hashed with bcrypt by pgcrypto's crypt(), the format
-- Supabase Auth stores, and each email is marked confirmed. Supabase Auth also needs an 'email' identity
-- per user, and empty strings (not NULL) in its token columns and real created_at/updated_at times,
-- or it cannot read the user row.
-- Runs only where the real Supabase auth schema exists (DB_MODE=supabase, `supabase db reset`); the
-- plain-PostgreSQL stand-in used by CI has no password columns, so the block does nothing there.
do $$
begin
  if not exists (select 1 from information_schema.columns
                  where table_schema = 'auth' and table_name = 'users' and column_name = 'encrypted_password') then
    return;
  end if;

  update auth.users
     set instance_id            = '00000000-0000-0000-0000-000000000000',
         encrypted_password     = extensions.crypt('local-dev-only', extensions.gen_salt('bf')),
         email_confirmed_at     = coalesce(email_confirmed_at, now()),
         created_at             = coalesce(created_at, now()),
         updated_at             = coalesce(updated_at, now()),
         raw_app_meta_data      = coalesce(raw_app_meta_data, '{}'::jsonb) || '{"provider":"email","providers":["email"]}'::jsonb,
         confirmation_token     = coalesce(confirmation_token, ''),
         recovery_token         = coalesce(recovery_token, ''),
         email_change           = coalesce(email_change, ''),
         email_change_token_new = coalesce(email_change_token_new, '')
   where email like '%@example.test';

  insert into auth.identities (provider_id, user_id, identity_data, provider, last_sign_in_at, created_at, updated_at)
  select u.id::text, u.id,
         jsonb_build_object('sub', u.id::text, 'email', u.email, 'email_verified', true),
         'email', now(), now(), now()
    from auth.users u
   where u.email like '%@example.test'
  on conflict (provider_id, provider) do nothing;
end
$$;

-- One saved language preference, so the manual test can show that profiles.preferred_locale wins over the
-- browser's language on staff pages (slice 04 item 4). Everyone else follows Accept-Language.
update public.profiles set preferred_locale = 'ar' where id = '00000000-0000-4000-8000-000000000004';

-- Restaurants.
insert into public.restaurants (id, name) values
  ('10000000-0000-4000-8000-000000000001', 'Alpha Burgers'),
  ('10000000-0000-4000-8000-000000000002', 'Beta Cafe')
on conflict (id) do nothing;

-- Branches (branch_settings rows are created automatically by a trigger).
insert into public.branches (id, restaurant_id, name, time_zone, locale) values
  ('20000000-0000-4000-8000-000000000001', '10000000-0000-4000-8000-000000000001', 'Alpha Downtown', 'Asia/Amman',    'ar'),
  ('20000000-0000-4000-8000-000000000002', '10000000-0000-4000-8000-000000000001', 'Alpha Airport',  'Asia/Amman',    'en'),
  ('20000000-0000-4000-8000-000000000011', '10000000-0000-4000-8000-000000000002', 'Beta Mall',      'Europe/London', 'en'),
  ('20000000-0000-4000-8000-000000000012', '10000000-0000-4000-8000-000000000002', 'Beta Old Town',  'Europe/London', 'en')
on conflict (id) do nothing;

-- Memberships. branch_id NULL = whole restaurant; otherwise that one branch.
insert into public.memberships (restaurant_id, branch_id, user_id, role) values
  ('10000000-0000-4000-8000-000000000001', null,                                   '00000000-0000-4000-8000-000000000001', 'owner'),
  ('10000000-0000-4000-8000-000000000001', null,                                   '00000000-0000-4000-8000-000000000002', 'manager'),
  ('10000000-0000-4000-8000-000000000001', '20000000-0000-4000-8000-000000000001', '00000000-0000-4000-8000-000000000003', 'cashier'),
  ('10000000-0000-4000-8000-000000000001', '20000000-0000-4000-8000-000000000001', '00000000-0000-4000-8000-000000000004', 'kitchen'),
  ('10000000-0000-4000-8000-000000000001', null,                                   '00000000-0000-4000-8000-000000000005', 'auditor'),
  ('10000000-0000-4000-8000-000000000002', null,                                   '00000000-0000-4000-8000-000000000011', 'owner'),
  ('10000000-0000-4000-8000-000000000002', null,                                   '00000000-0000-4000-8000-000000000012', 'manager'),
  ('10000000-0000-4000-8000-000000000002', '20000000-0000-4000-8000-000000000011', '00000000-0000-4000-8000-000000000013', 'cashier'),
  ('10000000-0000-4000-8000-000000000002', '20000000-0000-4000-8000-000000000011', '00000000-0000-4000-8000-000000000014', 'kitchen'),
  ('10000000-0000-4000-8000-000000000002', null,                                   '00000000-0000-4000-8000-000000000015', 'auditor')
on conflict do nothing;

-- =============================================================================
-- Orders (slice 02). Inserted directly by the database owner so each fixture can
-- start in the state a test needs; real clients can only use create_manual_order()
-- and transition_order().
--
--   orders       30000000-0000-4000-8000-0000000000NN
--                01 Alpha Downtown  ticket 42  new        v1
--                02 Alpha Downtown  ticket 7   collected  v4   (earlier order, finished)
--                03 Alpha Downtown  ticket 7   preparing  v2   (ticket 7 REUSED after 02 was collected)
--                04 Alpha Downtown  ticket 15  ready      v3   (has its order.ready outbox event)
--                05 Alpha Downtown  ticket 16  cancelled  v2
--                06 Alpha Airport   ticket 42  new        v1
--                11 Beta Mall       ticket 42  new        v1   (SAME ticket number as Alpha's 01)
--                12 Beta Mall       ticket 8   preparing  v2
--
-- Serves: FR-06, FR-10, AT-02 (same ticket number in two restaurants; reuse in one
--         branch), AT-05, AT-06, AT-09, AT-11 (test fixtures)
-- =============================================================================
insert into public.orders
  (id, restaurant_id, branch_id, ticket_number, source, status, version, created_at, ready_at, closed_at)
values
  ('30000000-0000-4000-8000-000000000001', '10000000-0000-4000-8000-000000000001', '20000000-0000-4000-8000-000000000001',
   '42', 'manual', 'new',       1, now() - interval '5 minutes', null, null),
  ('30000000-0000-4000-8000-000000000002', '10000000-0000-4000-8000-000000000001', '20000000-0000-4000-8000-000000000001',
   '7',  'manual', 'collected', 4, now() - interval '3 hours', now() - interval '170 minutes', now() - interval '160 minutes'),
  ('30000000-0000-4000-8000-000000000003', '10000000-0000-4000-8000-000000000001', '20000000-0000-4000-8000-000000000001',
   '7',  'manual', 'preparing', 2, now() - interval '10 minutes', null, null),
  ('30000000-0000-4000-8000-000000000004', '10000000-0000-4000-8000-000000000001', '20000000-0000-4000-8000-000000000001',
   '15', 'manual', 'ready',     3, now() - interval '20 minutes', now() - interval '2 minutes', null),
  ('30000000-0000-4000-8000-000000000005', '10000000-0000-4000-8000-000000000001', '20000000-0000-4000-8000-000000000001',
   '16', 'manual', 'cancelled', 2, now() - interval '30 minutes', null, now() - interval '25 minutes'),
  ('30000000-0000-4000-8000-000000000006', '10000000-0000-4000-8000-000000000001', '20000000-0000-4000-8000-000000000002',
   '42', 'manual', 'new',       1, now() - interval '4 minutes', null, null),
  ('30000000-0000-4000-8000-000000000011', '10000000-0000-4000-8000-000000000002', '20000000-0000-4000-8000-000000000011',
   '42', 'manual', 'new',       1, now() - interval '6 minutes', null, null),
  ('30000000-0000-4000-8000-000000000012', '10000000-0000-4000-8000-000000000002', '20000000-0000-4000-8000-000000000011',
   '8',  'manual', 'preparing', 2, now() - interval '12 minutes', null, null)
on conflict (id) do nothing;

-- The ready fixture already had its READY event enqueued (ids only, no customer data).
insert into public.outbox_events (restaurant_id, branch_id, order_id, event_type, payload)
values ('10000000-0000-4000-8000-000000000001', '20000000-0000-4000-8000-000000000001',
        '30000000-0000-4000-8000-000000000004', 'order.ready',
        jsonb_build_object('order_id', '30000000-0000-4000-8000-000000000004',
                           'restaurant_id', '10000000-0000-4000-8000-000000000001',
                           'branch_id', '20000000-0000-4000-8000-000000000001'))
on conflict (order_id, event_type) do nothing;
