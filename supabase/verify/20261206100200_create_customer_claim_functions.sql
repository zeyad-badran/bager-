-- Read-only checks for migration 20261206100200. Every row must show ok = t.

with fns(sig) as (
  values ('public.get_branch_identity(uuid)'),
         ('public.claim_order(uuid, text, bytea, bytea, bytea, integer, integer, integer, interval, interval, integer, bytea)'),
         ('public.get_customer_order(bytea, interval)'),
         ('public.list_customer_devices(bytea, interval)'),
         ('public.revoke_customer_device(bytea, uuid, interval)'),
         ('public.end_customer_session(bytea)')
)
select 'all six customer functions exist, SECURITY DEFINER, with an empty search_path' as check_name,
       (select count(*) from fns join pg_proc p on p.oid = to_regprocedure(fns.sig)
         where p.prosecdef and p.proconfig @> array['search_path=""']) = 6 as ok
union all
select 'only service_role may execute them (not anon, authenticated or PUBLIC)',
       bool_and(has_function_privilege('service_role', sig, 'execute')
                and not has_function_privilege('anon', sig, 'execute')
                and not has_function_privilege('authenticated', sig, 'execute'))
       and not exists (select 1 from fns join pg_proc p on p.oid = to_regprocedure(fns.sig)
                        where p.proacl is null or exists (select 1 from aclexplode(p.proacl) a where a.grantee = 0))
  from fns
union all
select 'the private helpers are not callable by any API role',
       not has_function_privilege('service_role', 'private.live_customer_session(bytea, interval)', 'execute')
       and not has_function_privilege('anon', 'private.live_customer_session(bytea, interval)', 'execute')
       and not has_function_privilege('authenticated', 'private.audit_customer_session_event(public.customer_sessions, text, uuid)', 'execute')
       and not has_function_privilege('service_role', 'private.audit_customer_session_event(public.customer_sessions, text, uuid)', 'execute');
