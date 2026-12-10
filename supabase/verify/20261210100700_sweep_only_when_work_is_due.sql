-- Read-only checks for migration 20261210100700. Every row must show ok = t.
-- On Supabase (pg_cron present) the sweep job must call the checked entry point; on plain PostgreSQL that row is ok.

select 'the sweep state table has exactly one row with a positive idle interval' as check_name,
       (select count(*) = 1 and bool_and(idle_call_interval > interval '0') from private.notification_sweep_state) as ok
union all
select 'no API role can read the sweep state or run the sweep functions',
       not has_table_privilege('service_role', 'private.notification_sweep_state', 'select')
       and not has_function_privilege('service_role', 'private.run_notification_sweep()', 'execute')
       and not has_function_privilege('anon', 'private.notification_sweep_reason(timestamptz)', 'execute')
       and not has_function_privilege('service_role', 'private.notification_dispatch_configured()', 'execute')
union all
select 'where pg_cron exists, the one sweep job runs every 10 seconds and calls private.run_notification_sweep()',
       -- query_to_xml keeps plain PostgreSQL from parsing a reference to cron.job that does not exist there.
       case when to_regclass('cron.job') is null then true
            else (xpath('/row/ok/text()', query_to_xml(
                    'select count(*) = 1 and bool_and(schedule = ''10 seconds'' and active
                            and command = ''select private.run_notification_sweep()'') as ok
                       from cron.job where jobname = ''dispatch-notifications-sweep''', false, true, '')))[1]::text = 'true' end;
