-- =============================================================================
-- Slice 04: RLS does the filtering for the staff context.
-- Serves:  FR-02, FR-03, AT-02, AT-11 · slice 04 item 2 and Acceptance ("proves RLS does the filtering")
-- Setup:   supabase/seed.sql. Alpha: Downtown (01), Airport (02). Beta: Mall (11), Old Town (12).
--
-- These are the exact reads apps/web/src/modules/staff-access/staff-repository.ts makes under the
-- user's own session (role authenticated, auth.uid() = the user). If RLS ever widens, this file fails
-- before any staff page can show the extra rows.
-- The seeded local password is checked at the end, only where the real Supabase auth schema exists.
-- =============================================================================
begin;

-- ---- alpha.cashier: Downtown only ----------------------------------------------
select tests.login_as('00000000-0000-4000-8000-000000000003');

select tests.assert_equals('FR-02 staff context: cashier reads exactly one branch, Downtown',
  (select string_agg(name, ',' order by name) from public.branches), 'Alpha Downtown');
select tests.assert_equals('FR-02 staff context: cashier cannot read Alpha Airport',
  tests.count_rows($$ select 1 from public.branches where id = '20000000-0000-4000-8000-000000000002' $$)::text, '0');
select tests.assert_equals('AT-11 staff context: cashier reads no Beta branch',
  tests.count_rows($$ select 1 from public.branches where restaurant_id = '10000000-0000-4000-8000-000000000002' $$)::text, '0');
select tests.assert_equals('AT-02 staff context: cashier reads only Alpha among restaurants',
  (select string_agg(name, ',' order by name) from public.restaurants), 'Alpha Burgers');
select tests.assert_equals('FR-03 staff context: cashier reads only their own membership',
  (select string_agg(role::text || '@' || coalesce(branch_id::text, 'all'), ',')
     from public.memberships where user_id = auth.uid()),
  'cashier@20000000-0000-4000-8000-000000000001');
select tests.assert_equals('FR-03 staff context: cashier reads their own profile and no other',
  (select string_agg(display_name, ',') from public.profiles), 'Alpha Cashier');

-- ---- alpha.owner: both Alpha branches, nothing of Beta --------------------------
select tests.login_as('00000000-0000-4000-8000-000000000001');

select tests.assert_equals('FR-02 staff context: owner reads both Alpha branches',
  (select string_agg(name, ',' order by name) from public.branches), 'Alpha Airport,Alpha Downtown');
select tests.assert_equals('AT-11 staff context: owner reads no Beta restaurant, branch or membership',
  (tests.count_rows($$ select 1 from public.restaurants where id = '10000000-0000-4000-8000-000000000002' $$)
   + tests.count_rows($$ select 1 from public.branches where restaurant_id = '10000000-0000-4000-8000-000000000002' $$)
   + tests.count_rows($$ select 1 from public.memberships where restaurant_id = '10000000-0000-4000-8000-000000000002' $$))::text, '0');
-- Owners and managers may read every membership of their restaurant (memberships_self_or_manager_select),
-- which is why the repository ALSO filters on user_id: the staff context lists the person's own roles only.
select tests.assert_equals('FR-03 staff context: owner sees 5 Alpha memberships without the user filter',
  tests.count_rows($$ select 1 from public.memberships $$)::text, '5');
select tests.assert_equals('FR-03 staff context: ...and exactly their own with it',
  (select string_agg(role::text, ',') from public.memberships where user_id = auth.uid()), 'owner');

-- ---- alpha.auditor: restaurant-wide read (they will get a read-only board later) --
select tests.login_as('00000000-0000-4000-8000-000000000005');
select tests.assert_equals('FR-03 staff context: auditor reads both Alpha branches',
  tests.count_rows($$ select 1 from public.branches $$)::text, '2');

-- ---- stranger: signed in, no membership: nothing at all -------------------------
select tests.login_as('00000000-0000-4000-8000-000000000099');

select tests.assert_equals('AT-11 staff context: stranger reads no restaurant, branch or membership',
  (tests.count_rows($$ select 1 from public.restaurants $$)
   + tests.count_rows($$ select 1 from public.branches $$)
   + tests.count_rows($$ select 1 from public.memberships $$))::text, '0');

-- ---- not signed in at all ------------------------------------------------------
select tests.login_as_anon();
select tests.assert_raises('AT-11 staff context: anon cannot read memberships',
  $$ select 1 from public.memberships $$, '42501');

-- ---- seeded local password (slice 04 item 3) -----------------------------------
-- Only in DB_MODE=supabase: the plain-PostgreSQL stand-in has no password columns and no pgcrypto.
select tests.logout();
do $$
begin
  if not exists (select 1 from information_schema.columns
                  where table_schema = 'auth' and table_name = 'users' and column_name = 'encrypted_password') then
    raise notice 'PASS: slice 04 seeded password check skipped (no Supabase auth schema in this mode)';
    return;
  end if;
  perform tests.assert_equals('slice 04 seed: all 11 synthetic users have the documented local password and a confirmed email',
    (select count(*)::text from auth.users
      where email like '%@example.test'
        and encrypted_password = extensions.crypt('local-dev-only', encrypted_password)
        and email_confirmed_at is not null
        and created_at is not null and updated_at is not null  -- Supabase Auth cannot read a row without them
        and confirmation_token = '' and recovery_token = ''),
    '11');
  perform tests.assert_equals('slice 04 seed: each synthetic user has one email identity (needed by Supabase Auth)',
    (select count(*)::text from auth.identities i join auth.users u on u.id = i.user_id
      where u.email like '%@example.test' and i.provider = 'email'),
    '11');
end
$$;

rollback;
