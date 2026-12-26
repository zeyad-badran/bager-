-- =============================================================================
-- FR-03 / AT-02 / AT-11: add_staff_member() and list_staff(): who may call them, what they
-- return, and that nothing crosses from one restaurant to another.
-- Serves:  FR-03, FR-02, FR-14, AT-02, AT-11 · slice 07a
-- Setup:   supabase/seed.sql (Alpha: 01 owner, 02 manager, 03 cashier + 04 kitchen Downtown,
--          05 auditor; Beta: 11 owner; 99 stranger)
-- =============================================================================
begin;

-- ---- Not signed in ------------------------------------------------------------------------
select tests.login_as_anon();
select tests.assert_raises('FR-03 anonymous visitors cannot call add_staff_member',
  $$ select public.add_staff_member('10000000-0000-4000-8000-000000000001', 'stranger@example.test', 'cashier', null) $$, '42501');
select tests.assert_raises('FR-03 anonymous visitors cannot call list_staff',
  $$ select * from public.list_staff('10000000-0000-4000-8000-000000000001') $$, '42501');

-- ---- Only the owner may add staff ----------------------------------------------------------
select tests.login_as('00000000-0000-4000-8000-000000000002');  -- alpha_manager
select tests.assert_equals('FR-03 a manager is refused by add_staff_member',
  tests.error_of($$ select public.add_staff_member('10000000-0000-4000-8000-000000000001', 'stranger@example.test', 'cashier', null) $$),
  '42501 restaurant not found or not permitted');
select tests.assert_equals('FR-03 the role is checked before the input, so a refused caller learns nothing from it',
  tests.error_of($$ select public.add_staff_member('10000000-0000-4000-8000-000000000001', '', null, null) $$),
  '42501 restaurant not found or not permitted');
select tests.login_as('00000000-0000-4000-8000-000000000003');  -- alpha_cashier
select tests.assert_equals('FR-03 a cashier is refused by add_staff_member',
  tests.error_of($$ select public.add_staff_member('10000000-0000-4000-8000-000000000001', 'stranger@example.test', 'cashier', null) $$),
  '42501 restaurant not found or not permitted');

-- ---- The owner adds people by email -------------------------------------------------------
select tests.login_as('00000000-0000-4000-8000-000000000001');  -- alpha_owner
select tests.assert_equals('FR-03 owner adds an existing account by email (case and spaces ignored)',
  public.add_staff_member('10000000-0000-4000-8000-000000000001', '  Stranger@Example.test ', 'manager',
                          '20000000-0000-4000-8000-000000000001'), 'added');
select tests.assert_equals('FR-14 adding staff is audited with the owner as actor',
  tests.count_rows($$ select 1 from public.audit_logs a
     join public.memberships m on m.id = a.entity_id
    where a.entity_table = 'memberships' and a.action = 'INSERT'
      and a.actor_user_id = '00000000-0000-4000-8000-000000000001'
      and m.user_id = '00000000-0000-4000-8000-000000000099' $$)::text, '1');
select tests.assert_equals('FR-03 adding the same person to the same branch again changes nothing',
  public.add_staff_member('10000000-0000-4000-8000-000000000001', 'stranger@example.test', 'cashier',
                          '20000000-0000-4000-8000-000000000001'), 'already_member');
select tests.assert_equals('FR-03 ...their role is still manager',
  (select role::text from public.memberships where user_id = '00000000-0000-4000-8000-000000000099'), 'manager');
select tests.assert_equals('FR-03 a second restaurant-wide role for the same person is already_member',
  public.add_staff_member('10000000-0000-4000-8000-000000000001', 'alpha.manager@example.test', 'cashier', null), 'already_member');
select tests.assert_equals('FR-03 an email without an account gives no_account',
  public.add_staff_member('10000000-0000-4000-8000-000000000001', 'nobody@example.test', 'cashier', null), 'no_account');

-- ---- Input rules -------------------------------------------------------------------------------
select tests.assert_raises('FR-03 a blank email is invalid input',
  $$ select public.add_staff_member('10000000-0000-4000-8000-000000000001', '  ', 'cashier', null) $$, '22023');
select tests.assert_raises('FR-03 a missing role is invalid input',
  $$ select public.add_staff_member('10000000-0000-4000-8000-000000000001', 'stranger@example.test', null, null) $$, '22023');
select tests.assert_raises('FR-03 an owner cannot be tied to one branch',
  $$ select public.add_staff_member('10000000-0000-4000-8000-000000000001', 'stranger@example.test', 'owner',
                                    '20000000-0000-4000-8000-000000000001') $$, '22023');

-- ---- The branch must belong to the restaurant; "elsewhere" and "nowhere" look the same ----------
select tests.assert_equals('AT-11 a branch of another restaurant is refused',
  tests.error_of($$ select public.add_staff_member('10000000-0000-4000-8000-000000000001', 'stranger@example.test', 'cashier',
                                                   '20000000-0000-4000-8000-000000000011') $$),
  '42501 branch not found or not permitted');
select tests.assert_equals('AT-11 a branch that does not exist gives the identical error',
  tests.error_of($$ select public.add_staff_member('10000000-0000-4000-8000-000000000001', 'stranger@example.test', 'cashier',
                                                   '20000000-0000-4000-8000-0000000000ff') $$),
  '42501 branch not found or not permitted');

-- ---- AT-02 / AT-11: the owner of Alpha can do nothing in Beta -------------------------------------
select tests.assert_equals('AT-11 owner of A cannot add staff in B',
  tests.error_of($$ select public.add_staff_member('10000000-0000-4000-8000-000000000002', 'stranger@example.test', 'cashier', null) $$),
  '42501 restaurant not found or not permitted');
select tests.assert_equals('AT-11 ...and a restaurant that does not exist gives the identical error',
  tests.error_of($$ select public.add_staff_member('10000000-0000-4000-8000-0000000000ff', 'stranger@example.test', 'cashier', null) $$),
  '42501 restaurant not found or not permitted');
select tests.assert_equals('AT-02 owner of A cannot list the staff of B',
  tests.error_of($$ select * from public.list_staff('10000000-0000-4000-8000-000000000002') $$),
  '42501 restaurant not found or not permitted');
select tests.assert_equals('AT-11 ...and listing a restaurant that does not exist gives the identical error',
  tests.error_of($$ select * from public.list_staff('10000000-0000-4000-8000-0000000000ff') $$),
  '42501 restaurant not found or not permitted');
select tests.assert_equals('AT-11 owner of A cannot change a role in B',
  tests.rows_affected($$ update public.memberships set role = 'auditor'
     where restaurant_id = '10000000-0000-4000-8000-000000000002' $$)::text, '0');
select tests.assert_equals('AT-11 owner of A cannot remove anyone from B',
  tests.rows_affected($$ delete from public.memberships
     where restaurant_id = '10000000-0000-4000-8000-000000000002' $$)::text, '0');

-- ---- list_staff: restaurant-wide owner and manager see everybody ---------------------------------
select tests.assert_equals('FR-03 owner lists the whole team (5 seeded + 1 added)',
  (select count(*)::text from public.list_staff('10000000-0000-4000-8000-000000000001')), '6');
select tests.assert_equals('FR-03 a listed row carries email, name, role and branch',
  (select email || '/' || display_name || '/' || role || '/' || branch_id
     from public.list_staff('10000000-0000-4000-8000-000000000001') where email = 'alpha.cashier@example.test'),
  'alpha.cashier@example.test/Alpha Cashier/cashier/20000000-0000-4000-8000-000000000001');
select tests.assert_equals('FR-03 the listed membership id is the one the owner can change or remove',
  (select count(*)::text from public.list_staff('10000000-0000-4000-8000-000000000001') s
     join public.memberships m on m.id = s.membership_id), '6');
select tests.login_as('00000000-0000-4000-8000-000000000002');  -- alpha_manager
select tests.assert_equals('FR-03 a restaurant-wide manager lists the whole team',
  (select count(*)::text from public.list_staff('10000000-0000-4000-8000-000000000001')), '6');

-- ---- list_staff: a branch-scoped manager sees their branch only --------------------------------------
select tests.login_as('00000000-0000-4000-8000-000000000099');  -- now manager of Downtown
select tests.assert_equals('FR-02 a branch manager lists only the rows of their branch',
  (select string_agg(email, ',' order by email)
     from public.list_staff('10000000-0000-4000-8000-000000000001')),
  'alpha.cashier@example.test,alpha.kitchen@example.test,stranger@example.test');
select tests.assert_equals('FR-03 a branch manager is refused by add_staff_member, even for their own branch',
  tests.error_of($$ select public.add_staff_member('10000000-0000-4000-8000-000000000001', 'beta.owner@example.test', 'cashier',
                                                   '20000000-0000-4000-8000-000000000001') $$),
  '42501 restaurant not found or not permitted');

-- ---- list_staff: everybody else is refused -------------------------------------------------------------
select tests.login_as('00000000-0000-4000-8000-000000000003');  -- alpha_cashier
select tests.assert_equals('FR-03 a cashier cannot list staff',
  tests.error_of($$ select * from public.list_staff('10000000-0000-4000-8000-000000000001') $$),
  '42501 restaurant not found or not permitted');
select tests.login_as('00000000-0000-4000-8000-000000000005');  -- alpha_auditor
select tests.assert_equals('FR-03 an auditor cannot list staff',
  tests.error_of($$ select * from public.list_staff('10000000-0000-4000-8000-000000000001') $$),
  '42501 restaurant not found or not permitted');

-- ---- A removed member loses access on the next request ----------------------------------------------------
select tests.login_as('00000000-0000-4000-8000-000000000003');  -- alpha_cashier
select tests.assert_equals('FR-03 before removal the cashier sees their branch',
  tests.count_rows($$ select 1 from public.branches $$)::text, '1');
select tests.login_as('00000000-0000-4000-8000-000000000001');  -- alpha_owner
select tests.assert_equals('FR-03 the owner removes the cashier',
  tests.rows_affected($$ delete from public.memberships
     where user_id = '00000000-0000-4000-8000-000000000003' $$)::text, '1');
select tests.login_as('00000000-0000-4000-8000-000000000003');  -- same person, same token
select tests.assert_equals('FR-03 after removal they see no branch',
  tests.count_rows($$ select 1 from public.branches $$)::text, '0');
select tests.assert_equals('FR-03 ...no restaurant',
  tests.count_rows($$ select 1 from public.restaurants $$)::text, '0');
select tests.assert_raises('FR-03 ...and cannot add an order',
  $$ select public.create_manual_order('20000000-0000-4000-8000-000000000001', '901') $$, '42501');

select tests.logout();
rollback;
