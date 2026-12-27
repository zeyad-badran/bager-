-- Read-only checks for migration 20261227100300. Every row must show ok = t.

with founder_functions as (
  select oid, prosecdef, proconfig, prosrc from pg_proc
   where pronamespace = 'public'::regnamespace and proname like 'founder\_%'
)
select 'the six founder functions exist, SECURITY DEFINER with a pinned search_path' as check_name,
       (select count(*) = 6 and bool_and(prosecdef and proconfig @> array['search_path=""']) from founder_functions) as ok
union all
select 'each one checks for a founder as its first statement',
       (select bool_and(prosrc ~ 'begin\s+perform private\.assert_platform_admin\(\);') from founder_functions)
union all
select 'only signed-in users can call them (not anon, not service_role)',
       (select bool_and(has_function_privilege('authenticated', oid, 'execute')
                        and not has_function_privilege('anon', oid, 'execute')
                        and not has_function_privilege('service_role', oid, 'execute')) from founder_functions)
union all
select 'no API role can call the internal month check',
       (select count(*) from unnest(array['anon','authenticated','service_role']) r(name)
         where has_function_privilege(r.name, 'private.assert_collection_month(uuid,date)', 'execute')) = 0;
