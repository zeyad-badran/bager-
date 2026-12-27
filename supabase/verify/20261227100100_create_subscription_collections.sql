-- Read-only checks for migration 20261227100100. Every row must show ok = t.

select 'subscription_collections exists with RLS enabled and no policy' as check_name,
       coalesce((select c.relrowsecurity from pg_class c where c.oid = to_regclass('private.subscription_collections')), false)
       and not exists (select 1 from pg_policies where schemaname = 'private' and tablename = 'subscription_collections') as ok
union all
select 'no API role has any privilege on subscription_collections',
       (select count(*) from unnest(array['anon','authenticated','service_role']) r(name)
         where has_table_privilege(r.name, 'private.subscription_collections', 'select,insert,update,delete,truncate,references,trigger')) = 0
union all
select 'one tick in force per restaurant and month (partial unique index)',
       exists (select 1 from pg_index where indexrelid = to_regclass('private.subscription_collections_one_in_force_idx')
                and indisunique and indpred is not null)
union all
select 'deleting a restaurant with payment history is refused (ON DELETE RESTRICT)',
       exists (select 1 from pg_constraint where conname = 'subscription_collections_restaurant_fkey'
                and conrelid = to_regclass('private.subscription_collections') and confdeltype = 'r')
union all
select 'a month starts at midnight in Amman',
       private.collection_month('2026-12-31 20:59:59+00') = date '2026-12-01'
       and private.collection_month('2026-12-31 21:00:00+00') = date '2027-01-01';
