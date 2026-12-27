-- =============================================================================
-- FR-01 / FR-14: the monthly "collected" tick. Months follow the calendar in Asia/Amman, a new month
-- starts as not collected, earlier months stay, and undo keeps the history.
-- Serves:  FR-01, FR-14 · slice 08a
-- Setup:   supabase/seed.sql (Alpha Burgers)
-- =============================================================================
begin;

insert into auth.users (id, email, aud, role) values
  ('00000000-0000-4000-8000-0000000000f1', 'founder@example.test', 'authenticated', 'authenticated');
insert into private.platform_admins (user_id) values ('00000000-0000-4000-8000-0000000000f1');

-- ---- The month boundary is midnight in Amman (UTC+3), whatever the session's time zone ---------
set local time zone 'America/New_York';
select tests.assert_equals('FR-01 one second before midnight in Amman is still December',
  private.collection_month('2026-12-31 20:59:59+00')::text, '2026-12-01');
select tests.assert_equals('FR-01 midnight in Amman starts January, although UTC still says December',
  private.collection_month('2026-12-31 21:00:00+00')::text, '2027-01-01');

-- ---- Which months are offered ------------------------------------------------------------------
select tests.assert_equals('FR-01 an old restaurant offers exactly 12 months, this one included',
  (select count(*) || '|' || min(m) || '|' || max(m)
     from private.recent_collection_months('2020-05-05 00:00+00', '2026-12-31 21:00:00+00') m),
  '12|2026-02-01|2027-01-01');
select tests.assert_equals('FR-01 no month before the restaurant was created (created 1 December, 00:30 in Amman)',
  (select string_agg(m::text, ',' order by m)
     from private.recent_collection_months('2026-11-30 21:30:00+00', '2026-12-31 21:00:00+00') m),
  '2026-12-01,2027-01-01');
set local time zone 'UTC';

-- Alpha existed for two years; the previous month is the one this test ticks as well.
update public.restaurants set created_at = now() - interval '2 years' where id = '10000000-0000-4000-8000-000000000001';
select private.collection_month(now()) as this_month,
       (private.collection_month(now()) - interval '1 month')::date as last_month,
       (private.collection_month(now()) + interval '1 month')::date as next_month,
       (private.collection_month(now()) - interval '12 months')::date as too_old \gset

select tests.login_as('00000000-0000-4000-8000-0000000000f1');
select tests.assert_equals('FR-01 12 months, newest first, none collected',
  (select count(*) || '|' || count(collected_at) || '|' || (array_agg(month))[1]
     from public.founder_list_months('10000000-0000-4000-8000-000000000001')), '12|0|' || :'this_month');

-- ---- Mark, twice --------------------------------------------------------------------------------
select tests.assert_equals('FR-01 last month is marked',
  public.founder_mark_collected('10000000-0000-4000-8000-000000000001', :'last_month')::text, 'true');
select tests.assert_equals('FR-01 this month still starts as not collected',
  (select (collected_at is null)::text from public.founder_list_restaurants()
    where restaurant_id = '10000000-0000-4000-8000-000000000001'), 'true');
select tests.assert_equals('FR-01 this month is marked',
  public.founder_mark_collected('10000000-0000-4000-8000-000000000001', :'this_month')::text, 'true');
select tests.assert_equals('FR-01 marking again changes nothing',
  public.founder_mark_collected('10000000-0000-4000-8000-000000000001', :'this_month')::text, 'false');
select tests.assert_equals('FR-01 the list shows this month as collected, for this restaurant only',
  (select string_agg((collected_at is not null)::text, ',' order by restaurant_id) from public.founder_list_restaurants()
    where restaurant_id in ('10000000-0000-4000-8000-000000000001', '10000000-0000-4000-8000-000000000002')), 'true,false');

-- ---- Undo, twice, then mark again ------------------------------------------------------------------
select tests.assert_equals('FR-01 undo works',
  public.founder_undo_collected('10000000-0000-4000-8000-000000000001', :'this_month')::text, 'true');
select tests.assert_equals('FR-01 undoing again changes nothing',
  public.founder_undo_collected('10000000-0000-4000-8000-000000000001', :'this_month')::text, 'false');
select tests.assert_equals('FR-01 undo touches only that month',
  (select string_agg(month::text, ',') from public.founder_list_months('10000000-0000-4000-8000-000000000001')
    where collected_at is not null), :'last_month');
select tests.assert_equals('FR-01 it can be marked again',
  public.founder_mark_collected('10000000-0000-4000-8000-000000000001', :'this_month')::text, 'true');
select tests.logout();
select tests.assert_equals('FR-14 the undone tick is kept, with who and when, next to the new one',
  (select count(*) || '|' || count(undone_at) || '|' || count(undone_by) from private.subscription_collections
    where restaurant_id = '10000000-0000-4000-8000-000000000001' and month = :'this_month'), '2|1|1');

-- ---- Months that cannot be ticked --------------------------------------------------------------------
select set_config('test.next_month', :'next_month', true), set_config('test.too_old', :'too_old', true),
       set_config('test.mid_month', (:'this_month'::date + 1)::text, true);
select tests.login_as('00000000-0000-4000-8000-0000000000f1');
select tests.assert_raises('FR-01 a future month is refused',
  $$ select public.founder_mark_collected('10000000-0000-4000-8000-000000000001', current_setting('test.next_month')::date) $$, '22023');
select tests.assert_raises('FR-01 a month older than the last 12 is refused',
  $$ select public.founder_mark_collected('10000000-0000-4000-8000-000000000001', current_setting('test.too_old')::date) $$, '22023');
select tests.assert_raises('FR-01 a day inside a month is refused',
  $$ select public.founder_mark_collected('10000000-0000-4000-8000-000000000001', current_setting('test.mid_month')::date) $$, '22023');
select tests.assert_raises('FR-01 no month is refused',
  $$ select public.founder_undo_collected('10000000-0000-4000-8000-000000000001', null) $$, '22023');
select tests.assert_raises('FR-01 an unknown restaurant is refused',
  $$ select public.founder_mark_collected('10000000-0000-4000-8000-0000000000ff', current_setting('test.next_month')::date) $$, 'PT404');

-- ---- The history survives ------------------------------------------------------------------------------
select tests.logout();
select tests.assert_raises('FR-14 a restaurant with payment history cannot be deleted by accident',
  $$ delete from public.restaurants where id = '10000000-0000-4000-8000-000000000001' $$, '23503');

rollback;
