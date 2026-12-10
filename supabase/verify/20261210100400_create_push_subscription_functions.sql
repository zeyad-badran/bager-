-- Read-only checks for migration 20261210100400. Every row must show ok = t.

with fns (sig) as (
  values ('public.save_push_subscription(bytea, text, text, text, text, text[])'),
         ('public.remove_push_subscription(bytea)'),
         ('public.has_push_subscription(bytea)')
)
select 'the three customer push functions exist as SECURITY DEFINER' as check_name,
       (select count(*) from fns join pg_proc p on p.oid = to_regprocedure(fns.sig) where p.prosecdef) = 3 as ok
union all
select 'only service_role may execute them (AT-11)',
       (select bool_and(has_function_privilege('service_role', to_regprocedure(sig), 'execute')
                        and not has_function_privilege('anon', to_regprocedure(sig), 'execute')
                        and not has_function_privilege('authenticated', to_regprocedure(sig), 'execute'))
          from fns);
