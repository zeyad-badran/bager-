-- Read-only checks for migration 20261227100200. Every row must show ok = t.

select 'restaurant_pauses exists with RLS enabled and no policy' as check_name,
       coalesce((select c.relrowsecurity from pg_class c where c.oid = to_regclass('private.restaurant_pauses')), false)
       and not exists (select 1 from pg_policies where schemaname = 'private' and tablename = 'restaurant_pauses') as ok
union all
select 'no API role has any privilege on restaurant_pauses',
       (select count(*) from unnest(array['anon','authenticated','service_role']) r(name)
         where has_table_privilege(r.name, 'private.restaurant_pauses', 'select,insert,update,delete,truncate,references,trigger')) = 0
union all
select 'one open pause per restaurant (partial unique index)',
       exists (select 1 from pg_index where indexrelid = to_regclass('private.restaurant_pauses_one_open_idx')
                and indisunique and indpred is not null)
union all
select 'the read functions are SECURITY DEFINER, have a pinned search_path and return only yes or no',
       (select count(*) from pg_proc
         where oid in (to_regprocedure('public.is_restaurant_paused(uuid)'), to_regprocedure('public.is_branch_paused(uuid)'))
           and prosecdef and proconfig @> array['search_path=""'] and prorettype = 'boolean'::regtype) = 2
union all
select 'is_restaurant_paused: signed-in users only; is_branch_paused: the server only',
       has_function_privilege('authenticated', 'public.is_restaurant_paused(uuid)', 'execute')
       and not has_function_privilege('anon', 'public.is_restaurant_paused(uuid)', 'execute')
       and not has_function_privilege('service_role', 'public.is_restaurant_paused(uuid)', 'execute')
       and has_function_privilege('service_role', 'public.is_branch_paused(uuid)', 'execute')
       and not has_function_privilege('anon', 'public.is_branch_paused(uuid)', 'execute')
       and not has_function_privilege('authenticated', 'public.is_branch_paused(uuid)', 'execute')
union all
select 'no API role can call the internal has_open_pause',
       (select count(*) from unnest(array['anon','authenticated','service_role']) r(name)
         where has_function_privilege(r.name, 'private.has_open_pause(uuid)', 'execute')) = 0;
