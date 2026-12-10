-- Read-only checks for migration 20261210100100. Every row must show ok = t.

select 'outbox status check allows pending, fanned_out and done' as check_name,
       pg_get_constraintdef((select oid from pg_constraint where conrelid = 'public.outbox_events'::regclass
                              and conname = 'outbox_events_status_valid')) like '%fanned_out%done%' as ok
union all
select 'processed_at exists and is set exactly for done events',
       exists (select 1 from information_schema.columns where table_schema = 'public'
                and table_name = 'outbox_events' and column_name = 'processed_at')
       and exists (select 1 from pg_constraint where conrelid = 'public.outbox_events'::regclass
                    and conname = 'outbox_events_processed_pair')
union all
select 'unique (order_id, event_type) is still in place (AT-05)',
       exists (select 1 from pg_constraint where conrelid = 'public.outbox_events'::regclass
                and conname = 'outbox_events_order_event_unique' and contype = 'u')
union all
select 'every existing event has a valid status',
       not exists (select 1 from public.outbox_events where status not in ('pending', 'fanned_out', 'done'));
