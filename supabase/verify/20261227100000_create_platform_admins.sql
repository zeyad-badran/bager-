-- Read-only checks for migration 20261227100000. Every row must show ok = t.

select 'platform_admins exists with RLS enabled and no policy' as check_name,
       coalesce((select c.relrowsecurity from pg_class c where c.oid = to_regclass('private.platform_admins')), false)
       and not exists (select 1 from pg_policies where schemaname = 'private' and tablename = 'platform_admins') as ok
union all
select 'no API role has any privilege on platform_admins',
       (select count(*) from unnest(array['anon','authenticated','service_role']) r(name)
         where has_table_privilege(r.name, 'private.platform_admins', 'select,insert,update,delete,truncate,references,trigger')) = 0
union all
select 'is_platform_admin is SECURITY DEFINER, has a pinned search_path and takes no argument',
       exists (select 1 from pg_proc where oid = to_regprocedure('public.is_platform_admin()')
                and prosecdef and proconfig @> array['search_path=""'])
union all
select 'only signed-in users can call is_platform_admin',
       has_function_privilege('authenticated', 'public.is_platform_admin()', 'execute')
       and not has_function_privilege('anon', 'public.is_platform_admin()', 'execute')
       and not has_function_privilege('service_role', 'public.is_platform_admin()', 'execute')
union all
select 'no API role can call the internal founder check',
       (select count(*) from unnest(array['anon','authenticated','service_role']) r(name)
         where has_function_privilege(r.name, 'private.assert_platform_admin()', 'execute')) = 0;
