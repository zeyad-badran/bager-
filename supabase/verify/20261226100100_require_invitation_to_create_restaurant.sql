-- Read-only checks for migration 20261226100100. Every row must show ok = t.

select 'create_restaurant and can_create_restaurant are SECURITY DEFINER with a pinned search_path' as check_name,
       (select count(*) from pg_proc
         where oid in (to_regprocedure('public.create_restaurant(text)'),
                       to_regprocedure('public.can_create_restaurant()'))
           and prosecdef
           and proconfig @> array['search_path=""']) = 2 as ok
union all
select 'signed-in users can call both, anonymous visitors neither',
       has_function_privilege('authenticated', 'public.create_restaurant(text)', 'execute')
       and has_function_privilege('authenticated', 'public.can_create_restaurant()', 'execute')
       and not has_function_privilege('anon', 'public.create_restaurant(text)', 'execute')
       and not has_function_privilege('anon', 'public.can_create_restaurant()', 'execute')
union all
select 'create_restaurant is the version that uses an invitation',
       coalesce((select prosrc like '%restaurant_owner_invites%' from pg_proc
                  where oid = to_regprocedure('public.create_restaurant(text)')), false);
