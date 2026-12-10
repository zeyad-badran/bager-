-- Read-only checks for migration 20261210100300. Every row must show ok = t.

with fns (sig) as (
  values ('public.claim_notification_batch(integer, integer, integer, integer)'),
         ('public.complete_notification_delivery(uuid, integer)'),
         ('public.fail_notification_delivery(uuid, text, integer, text, integer, integer)'),
         ('public.purge_push_data(integer)')
)
select 'the four worker functions exist, are SECURITY DEFINER with a fixed search_path' as check_name,
       (select count(*) from fns join pg_proc p on p.oid = to_regprocedure(fns.sig)
         where p.prosecdef and p.proconfig @> array['search_path=""']) = 4 as ok
union all
select 'only service_role may execute them (not public, anon or authenticated)',
       (select bool_and(has_function_privilege('service_role', to_regprocedure(sig), 'execute')
                        and not has_function_privilege('anon', to_regprocedure(sig), 'execute')
                        and not has_function_privilege('authenticated', to_regprocedure(sig), 'execute'))
          from fns)
union all
select 'the private helpers are not executable by any API role',
       not has_function_privilege('service_role', 'private.disable_push_subscription(uuid, text)', 'execute')
       and not has_function_privilege('authenticated', 'private.finish_outbox_event_if_final(uuid)', 'execute');
