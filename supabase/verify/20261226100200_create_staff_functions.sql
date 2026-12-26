-- Read-only checks for migration 20261226100200. Every row must show ok = t.

select 'add_staff_member and list_staff are SECURITY DEFINER with a pinned search_path' as check_name,
       (select count(*) from pg_proc
         where oid in (to_regprocedure('public.add_staff_member(uuid,text,public.staff_role,uuid)'),
                       to_regprocedure('public.list_staff(uuid)'))
           and prosecdef
           and proconfig @> array['search_path=""']) = 2 as ok
union all
select 'only signed-in users can call them (not anon, not service_role)',
       has_function_privilege('authenticated', 'public.add_staff_member(uuid,text,public.staff_role,uuid)', 'execute')
       and has_function_privilege('authenticated', 'public.list_staff(uuid)', 'execute')
       and (select count(*)
              from unnest(array['anon','service_role']) r(name)
             where has_function_privilege(r.name, 'public.add_staff_member(uuid,text,public.staff_role,uuid)', 'execute')
                or has_function_privilege(r.name, 'public.list_staff(uuid)', 'execute')) = 0
union all
select 'neither function returns a user id',
       (select count(*) from pg_proc
         where oid in (to_regprocedure('public.add_staff_member(uuid,text,public.staff_role,uuid)'),
                       to_regprocedure('public.list_staff(uuid)'))
           and 'user_id' = any (coalesce(proargnames, '{}'))) = 0;
