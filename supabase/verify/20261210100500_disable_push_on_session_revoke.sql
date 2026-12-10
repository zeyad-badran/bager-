-- Read-only checks for migration 20261210100500. Every row must show ok = t.

select 'a revoked customer session disables its push subscription (trigger on revoked_at)' as check_name,
       exists (select 1 from pg_trigger where tgrelid = 'public.customer_sessions'::regclass
                and tgname = 'customer_sessions_disable_push' and not tgisinternal and tgenabled <> 'D') as ok
union all
select 'no live subscription belongs to a revoked session',
       not exists (select 1 from public.push_subscriptions p join public.customer_sessions s on s.id = p.session_id
                    where p.disabled_at is null and s.revoked_at is not null);
