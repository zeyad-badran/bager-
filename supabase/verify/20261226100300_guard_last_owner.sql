-- Read-only checks for migration 20261226100300. Every row must show ok = t.

select 'last-owner trigger is on memberships and enabled' as check_name,
       exists (select 1 from pg_trigger
                where tgname = 'memberships_guard_last_owner'
                  and tgrelid = 'public.memberships'::regclass
                  and tgenabled = 'O') as ok
union all
select 'guard_last_owner is SECURITY DEFINER with a pinned search_path',
       exists (select 1 from pg_proc
                where oid = to_regprocedure('private.guard_last_owner()')
                  and prosecdef
                  and proconfig @> array['search_path=""'])
union all
select 'every existing restaurant has an owner (the guard protects, it does not repair)',
       not exists (select 1 from public.restaurants r
                    where not exists (select 1 from public.memberships m
                                       where m.restaurant_id = r.id and m.role = 'owner'));
