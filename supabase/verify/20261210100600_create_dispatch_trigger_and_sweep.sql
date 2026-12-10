-- Read-only checks for migration 20261210100600. Every row must show ok = t.
-- On Supabase (pg_cron present) the sweep job must exist; on plain PostgreSQL that row is skipped as ok.

select 'the after-insert trigger on outbox_events requests a dispatch (ADR-0004 step 1)' as check_name,
       exists (select 1 from pg_trigger where tgrelid = 'public.outbox_events'::regclass
                and tgname = 'outbox_events_request_dispatch' and not tgisinternal and tgenabled <> 'D') as ok
union all
select 'the request function is not executable by any API role',
       not has_function_privilege('service_role', 'private.request_notification_dispatch(text)', 'execute')
       and not has_function_privilege('anon', 'private.request_notification_dispatch(text)', 'execute')
union all
select 'where pg_cron exists, exactly one dispatch-notifications-sweep job runs every 10 seconds',
       -- query_to_xml keeps plain PostgreSQL from parsing a reference to cron.job that does not exist there.
       case when to_regclass('cron.job') is null then true
            else (xpath('/row/ok/text()', query_to_xml(
                    'select count(*) = 1 and bool_and(schedule = ''10 seconds'' and active) as ok
                       from cron.job where jobname = ''dispatch-notifications-sweep''', false, true, '')))[1]::text = 'true' end;
