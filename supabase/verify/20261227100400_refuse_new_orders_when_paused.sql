-- Read-only checks for migration 20261227100400. Every row must show ok = t.

select 'create_manual_order refuses a paused restaurant with PT423' as check_name,
       exists (select 1 from pg_proc where oid = to_regprocedure('public.create_manual_order(uuid,text)')
                and prosrc like '%has_open_pause%' and prosrc like '%PT423%') as ok
union all
select 'it still refuses an inactive branch with PT422',
       exists (select 1 from pg_proc where oid = to_regprocedure('public.create_manual_order(uuid,text)')
                and prosrc like '%PT422%')
union all
select 'its privileges are unchanged: signed-in users, not anon',
       has_function_privilege('authenticated', 'public.create_manual_order(uuid,text)', 'execute')
       and not has_function_privilege('anon', 'public.create_manual_order(uuid,text)', 'execute')
union all
select 'moving an order and claiming one do not look at pauses',
       (select count(*) from pg_proc where pronamespace = 'public'::regnamespace
          and proname in ('transition_order', 'claim_order') and prosrc like '%pause%') = 0;
