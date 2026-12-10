-- Read-only checks for migration 20261210100000. Every row must show ok = t.

select 'push_subscriptions exists with row level security enabled and no policy' as check_name,
       coalesce((select relrowsecurity from pg_class where oid = to_regclass('public.push_subscriptions')), false)
       and (select count(*) from pg_policies where schemaname = 'public' and tablename = 'push_subscriptions') = 0 as ok
union all
select 'no API role (anon, authenticated, service_role) has any privilege on push_subscriptions (AT-11)',
       not has_table_privilege('anon', 'public.push_subscriptions', 'select,insert,update,delete')
       and not has_table_privilege('authenticated', 'public.push_subscriptions', 'select,insert,update,delete')
       and not has_table_privilege('service_role', 'public.push_subscriptions', 'select,insert,update,delete')
union all
select 'composite FKs to the order and to the customer session (AT-11), one subscription per session',
       (select count(*) from pg_constraint where conrelid = 'public.push_subscriptions'::regclass
         and conname in ('push_subscriptions_order_fkey', 'push_subscriptions_session_fkey') and contype = 'f') = 2
       and exists (select 1 from pg_constraint where conrelid = 'public.push_subscriptions'::regclass
                    and conname = 'push_subscriptions_session_unique' and contype = 'u')
union all
select 'endpoint, key, locale and disabled-pair checks exist',
       (select count(*) from pg_constraint where conrelid = 'public.push_subscriptions'::regclass and contype = 'c'
         and conname in ('push_subscriptions_endpoint_length', 'push_subscriptions_endpoint_allowed',
                         'push_subscriptions_p256dh_format', 'push_subscriptions_auth_format',
                         'push_subscriptions_locale_valid', 'push_subscriptions_disabled_pair',
                         'push_subscriptions_disabled_reason_valid')) = 7
union all
select 'the allowlist accepts a push service and refuses http, a port and a look-alike host (SSRF guard)',
       private.is_push_endpoint_allowed('https://fcm.googleapis.com/fcm/send/x', array['fcm.googleapis.com'])
       and not private.is_push_endpoint_allowed('http://fcm.googleapis.com/x', array['fcm.googleapis.com'])
       and not private.is_push_endpoint_allowed('https://fcm.googleapis.com:443/x', array['fcm.googleapis.com'])
       and not private.is_push_endpoint_allowed('https://fcm.googleapis.com.evil.test/x', array['fcm.googleapis.com'])
union all
select 'insert and delete are audited by the generic trigger (ids only, FR-14)',
       exists (select 1 from pg_trigger where tgrelid = 'public.push_subscriptions'::regclass
                and tgname = 'push_subscriptions_audit' and not tgisinternal)
union all
select 'customer_sessions can be referenced with its order and tenant',
       exists (select 1 from pg_constraint where conrelid = 'public.customer_sessions'::regclass
                and conname = 'customer_sessions_id_order_tenant_unique' and contype = 'u');
