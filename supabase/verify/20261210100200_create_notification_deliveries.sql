-- Read-only checks for migration 20261210100200. Every row must show ok = t.

select 'notification_deliveries exists with row level security enabled and no policy' as check_name,
       coalesce((select relrowsecurity from pg_class where oid = to_regclass('public.notification_deliveries')), false)
       and (select count(*) from pg_policies where schemaname = 'public' and tablename = 'notification_deliveries') = 0 as ok
union all
select 'no API role has any privilege on notification_deliveries (AT-11)',
       not has_table_privilege('anon', 'public.notification_deliveries', 'select,insert,update,delete')
       and not has_table_privilege('authenticated', 'public.notification_deliveries', 'select,insert,update,delete')
       and not has_table_privilege('service_role', 'public.notification_deliveries', 'select,insert,update,delete')
union all
select 'one delivery per (event, subscription): unique key present (AT-05)',
       exists (select 1 from pg_constraint where conrelid = 'public.notification_deliveries'::regclass
                and conname = 'notification_deliveries_event_subscription_unique' and contype = 'u')
union all
select 'composite FKs tie a delivery to its event and subscription of the same order and tenant (AT-11)',
       (select count(*) from pg_constraint where conrelid = 'public.notification_deliveries'::regclass and contype = 'f'
         and conname in ('notification_deliveries_event_fkey', 'notification_deliveries_subscription_fkey')) = 2
union all
select 'honest statuses only: no delivered or seen state',
       pg_get_constraintdef((select oid from pg_constraint where conrelid = 'public.notification_deliveries'::regclass
                              and conname = 'notification_deliveries_status_valid')) not similar to '%(delivered|seen)%';
