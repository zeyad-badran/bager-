-- =============================================================================
-- AT-11 / AT-02: only a founder can use the founder functions. Everyone else (restaurant owner,
-- manager, cashier, stranger) gets one identical refusal; anon and the server's service role cannot
-- call them at all; nobody reads the tables; and no trace appears in the audit log that owners read.
-- Serves:  FR-01, FR-03, FR-14, AT-02, AT-11 · slice 08a
-- Setup:   supabase/seed.sql (Alpha: 01 owner, 02 manager, 03 cashier; 99 stranger)
-- =============================================================================
begin;

insert into auth.users (id, email, aud, role) values
  ('00000000-0000-4000-8000-0000000000f1', 'founder@example.test', 'authenticated', 'authenticated');
insert into private.platform_admins (user_id) values ('00000000-0000-4000-8000-0000000000f1');

-- Every founder call, once for a real restaurant and once for a made-up id where it takes one.
create temp table founder_calls (label text, sql text);
insert into founder_calls
select c.label || ' (' || r.label || ')', format(c.template, r.id)
  from (values
    ('list restaurants',  'select * from public.founder_list_restaurants()'),
    ('list months',       'select * from public.founder_list_months(%L)'),
    ('mark collected',    'select public.founder_mark_collected(%L, private.collection_month(now()))'),
    ('undo collected',    'select public.founder_undo_collected(%L, null)'),
    ('pause',             'select public.founder_pause_restaurant(%L)'),
    ('turn on',           'select public.founder_resume_restaurant(%L)')) c(label, template)
  cross join (values
    ('own restaurant', '10000000-0000-4000-8000-000000000001'),
    ('made-up id',     '10000000-0000-4000-8000-0000000000ff')) r(label, id);
-- The month is worked out here: the callers below may not use the private helper themselves.
update founder_calls set sql = replace(sql, 'private.collection_month(now())', quote_literal(private.collection_month(now())) || '::date');
grant select on founder_calls to authenticated, anon, service_role;

-- ---- Signed in, but not a founder: one identical answer ------------------------------------
create temp table people (label text, id uuid);
insert into people values
  ('restaurant owner', '00000000-0000-4000-8000-000000000001'),
  ('manager',          '00000000-0000-4000-8000-000000000002'),
  ('cashier',          '00000000-0000-4000-8000-000000000003'),
  ('stranger',         '00000000-0000-4000-8000-000000000099');
grant select on people to authenticated;

-- login_as() changes the role for the rest of the transaction, so each person is a separate block.
do $$
declare v_person record; v_call record;
begin
  for v_person in select * from people loop
    perform tests.login_as(v_person.id);
    for v_call in select * from founder_calls loop
      perform tests.assert_equals('AT-11 ' || v_person.label || ' is refused: ' || v_call.label,
        tests.error_of(v_call.sql), '42501 not permitted');
    end loop;
    perform tests.assert_equals('AT-11 ' || v_person.label || ' is not a founder', public.is_platform_admin()::text, 'false');
    perform tests.logout();
  end loop;
end;
$$;

-- ---- anon and service_role have no execute right -------------------------------------------
do $$
declare v_role text; v_call record;
begin
  foreach v_role in array array['anon', 'service_role'] loop
    if v_role = 'anon' then perform tests.login_as_anon(); else perform tests.login_as_service_role(); end if;
    for v_call in select * from founder_calls loop
      perform tests.assert_raises('AT-11 ' || v_role || ' cannot call: ' || v_call.label, v_call.sql, '42501');
    end loop;
    perform tests.assert_raises('AT-11 ' || v_role || ' cannot call is_platform_admin', 'select public.is_platform_admin()', '42501');
    perform tests.logout();
  end loop;
end;
$$;

-- ---- Nobody reads or writes the tables, the founder included ---------------------------------
do $$
declare v_table text; v_who text;
begin
  foreach v_table in array array['platform_admins', 'subscription_collections', 'restaurant_pauses'] loop
    foreach v_who in array array['restaurant owner', 'founder', 'anon', 'service_role'] loop
      case v_who
        when 'restaurant owner' then perform tests.login_as('00000000-0000-4000-8000-000000000001');
        when 'founder' then perform tests.login_as('00000000-0000-4000-8000-0000000000f1');
        when 'anon' then perform tests.login_as_anon();
        else perform tests.login_as_service_role();
      end case;
      perform tests.assert_raises('AT-11 ' || v_who || ' cannot read private.' || v_table,
        format('select * from private.%I', v_table), '42501');
      perform tests.assert_raises('AT-11 ' || v_who || ' cannot write private.' || v_table,
        format('delete from private.%I', v_table), '42501');
      perform tests.logout();
    end loop;
  end loop;
end;
$$;

-- ---- The refused calls changed nothing -----------------------------------------------------
select tests.assert_equals('AT-11 the refused calls wrote nothing',
  ((select count(*) from private.subscription_collections) + (select count(*) from private.restaurant_pauses))::text, '0');

-- ---- The founder works, needs no restaurant role, and leaves no trace an owner could read -----
select count(*) as audit_before from public.audit_logs \gset
select tests.login_as('00000000-0000-4000-8000-0000000000f1');
select tests.assert_equals('FR-01 the founder is recognised', public.is_platform_admin()::text, 'true');
select tests.assert_equals('FR-01 the founder sees both restaurants without any role in them',
  (select count(*)::text from public.founder_list_restaurants()
    where restaurant_id in ('10000000-0000-4000-8000-000000000001', '10000000-0000-4000-8000-000000000002')), '2');
select tests.assert_equals('FR-01 the list shows name, owner emails and branch count; nothing paused or collected yet',
  (select restaurant_name || '|' || array_to_string(owner_emails, ',') || '|' || branch_count
          || '|' || coalesce(paused_since::text, '-') || '|' || coalesce(collected_at::text, '-')
     from public.founder_list_restaurants() where restaurant_id = '10000000-0000-4000-8000-000000000001'),
  'Alpha Burgers|alpha.owner@example.test|2|-|-');
select public.founder_mark_collected('10000000-0000-4000-8000-000000000001',
  (select max(month) from public.founder_list_months('10000000-0000-4000-8000-000000000001')));
select public.founder_pause_restaurant('10000000-0000-4000-8000-000000000001');
select tests.assert_equals('FR-01 being a founder gives no access to a restaurant''s own data',
  tests.count_rows('select 1 from public.orders')::text, '0');
select tests.logout();
select tests.assert_equals('AT-11 founder actions write no row to audit_logs, which restaurant owners can read',
  (select count(*) from public.audit_logs)::text, :'audit_before');
select tests.assert_equals('FR-14 the history names the founder instead',
  (select c.collected_by || '|' || p.paused_by from private.subscription_collections c join private.restaurant_pauses p using (restaurant_id)
    where restaurant_id = '10000000-0000-4000-8000-000000000001'),
  '00000000-0000-4000-8000-0000000000f1|00000000-0000-4000-8000-0000000000f1');

-- ---- Unknown restaurant: a founder gets a clear error ----------------------------------------
select tests.login_as('00000000-0000-4000-8000-0000000000f1');
select tests.assert_raises('FR-01 months of an unknown restaurant', $$ select * from public.founder_list_months('10000000-0000-4000-8000-0000000000ff') $$, 'PT404');
select tests.assert_raises('FR-01 pausing an unknown restaurant', $$ select public.founder_pause_restaurant('10000000-0000-4000-8000-0000000000ff') $$, 'PT404');
select tests.assert_raises('FR-01 turning on an unknown restaurant', $$ select public.founder_resume_restaurant('10000000-0000-4000-8000-0000000000ff') $$, 'PT404');

-- ---- Removing the row ends the access at once ------------------------------------------------
select tests.logout();
delete from private.platform_admins where user_id = '00000000-0000-4000-8000-0000000000f1';
select tests.login_as('00000000-0000-4000-8000-0000000000f1');
select tests.assert_equals('AT-11 a removed founder is refused like anyone else',
  tests.error_of('select * from public.founder_list_restaurants()'), '42501 not permitted');

rollback;
