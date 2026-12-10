-- =============================================================================
-- Purpose:      The pg_cron sweep calls the dispatch-notifications Edge Function only when there is work:
--               (a) an outbox event is still pending, (b) a queued or failed delivery is due, (c) a 'sending'
--               delivery's lease has expired, or (d) no sweep call has been made for the idle interval (a setting,
--               default one hour), so purge_push_data() still runs on a quiet system. The READY trigger
--               (20261210100600) is unchanged and still calls at once.
-- Serves:       FR-12, AT-07 (a notification problem never blocks READY), AT-05 · blueprint §7.4, §14.2 (purge)
--               · ADR-0004 (trigger + pg_net + Edge Function + pg_cron sweep) · owner follow-up on PR #23
-- Depends on:   20261210100100 (outbox_events status), 20261210100200 (notification_deliveries),
--               20261210100600 (private.request_notification_dispatch(), the cron job)
-- Not included: any change to the trigger, to request_notification_dispatch() or to an earlier migration.
-- Rollback:     forward-only; undo by writing a new migration that reschedules the job to call
--               private.request_notification_dispatch('sweep') directly.
-- =============================================================================

-- WHY: an idle restaurant made the database call the Edge Function every 10 seconds (8,640 calls a day) for
-- nothing. The check below is a few index lookups (outbox_events_unfinished_idx, notification_deliveries_due_idx,
-- notification_deliveries_lease_idx) inside the database, so it is far cheaper than an HTTP call.
-- (d) counts SWEEP calls only: trigger calls do not purge, so a busy branch must not postpone the purge forever.
-- AT-07: the sweep never touches the READY transaction; and if the check itself fails, the sweep calls anyway
-- (one spare call is harmless, a missed retry is not) and never raises.

-- One row: when the sweep last called the function, and the idle interval (owner-tunable without a migration:
-- `update private.notification_sweep_state set idle_call_interval = ...`). The default must equal
-- PUSH_SETTINGS.idleSweepIntervalSeconds (settings-sync.test.ts compares them).
create table private.notification_sweep_state (
  singleton                boolean     not null default true,
  last_sweep_requested_at  timestamptz,
  idle_call_interval       interval    not null default interval '3600 seconds',

  constraint notification_sweep_state_pkey primary key (singleton),
  constraint notification_sweep_state_one_row check (singleton),
  constraint notification_sweep_state_interval_positive check (idle_call_interval > interval '0')
);

comment on table private.notification_sweep_state is
  'One row: when the pg_cron sweep last called the dispatch-notifications Edge Function, and how long it may stay idle before it calls anyway (so purge_push_data still runs).';

insert into private.notification_sweep_state (singleton) values (true);

revoke all on table private.notification_sweep_state from public, anon, authenticated, service_role;

-- The pure check: why the sweep should call now, or null when there is nothing to do.
-- Order matters only for the reason returned; any one reason is enough.
create function private.notification_sweep_reason(p_now timestamptz)
returns text
language sql
stable
security definer
set search_path = ''
as $$
  select case
    when exists (select 1 from public.outbox_events where status = 'pending')
      then 'pending_event'
    when exists (select 1 from public.notification_deliveries
                  where status in ('queued', 'failed') and next_attempt_at <= p_now)
      then 'due_delivery'
    when exists (select 1 from public.notification_deliveries
                  where status = 'sending' and lease_until < p_now)
      then 'expired_lease'
    when (select s.last_sweep_requested_at is null or s.last_sweep_requested_at <= p_now - s.idle_call_interval
            from private.notification_sweep_state s)
      then 'idle_interval'
  end
$$;

comment on function private.notification_sweep_reason(timestamptz) is
  'Why the sweep should call the Edge Function at p_now: pending_event, due_delivery, expired_lease or idle_interval; null when there is no work.';

-- Whether a dispatch call could be sent at all: pg_net and Vault exist and both secrets are set. The same test
-- request_notification_dispatch() makes; repeated here so an unconfigured sweep neither calls nor records a call
-- (otherwise the first idle-interval call after the owner adds the secrets would wait up to a full interval).
create function private.notification_dispatch_configured()
returns boolean
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_count integer;
begin
  if to_regnamespace('net') is null or to_regclass('vault.decrypted_secrets') is null then
    return false;
  end if;
  execute $q$ select count(distinct name) from vault.decrypted_secrets
               where name in ('dispatcher_url', 'dispatcher_secret') and decrypted_secret is not null $q$
     into v_count;
  return v_count = 2;
end;
$$;

comment on function private.notification_dispatch_configured() is
  'true when pg_net, Vault and both dispatcher secrets exist, so a dispatch request can actually be queued.';

-- What the cron job runs. Returns the reason it called (or null) so tests can see the decision.
create function private.run_notification_sweep()
returns text
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_reason text;
begin
  begin
    if not private.notification_dispatch_configured() then
      return null;  -- nothing could be sent; record nothing
    end if;
  exception when others then
    raise warning 'notification dispatch configuration check failed (%)', sqlstate;  -- fall through and try
  end;

  begin
    v_reason := private.notification_sweep_reason(now());
  exception when others then
    -- Fail open: call anyway. SQLSTATE only, no row data.
    raise warning 'notification sweep check failed (%); calling the dispatcher anyway', sqlstate;
    v_reason := 'check_failed';
  end;

  if v_reason is null then
    return null;
  end if;

  -- Never raises (AT-07); does nothing without pg_net, Vault or the secrets.
  perform private.request_notification_dispatch('sweep');

  begin
    update private.notification_sweep_state set last_sweep_requested_at = now() where singleton;
  exception when others then
    raise warning 'notification sweep state not updated (%)', sqlstate;
  end;

  return v_reason;
end;
$$;

comment on function private.run_notification_sweep() is
  'pg_cron entry point: calls the dispatcher (as a sweep) only when notification_sweep_reason() finds work or the idle interval has passed. Never raises.';

revoke all on function private.notification_dispatch_configured() from public, anon, authenticated, service_role;
revoke all on function private.notification_sweep_reason(timestamptz) from public, anon, authenticated, service_role;
revoke all on function private.run_notification_sweep() from public, anon, authenticated, service_role;

-- Reschedule the existing job (same name, same 10-second cadence) to the checked entry point. Only where
-- pg_cron exists; dynamic SQL so plain PostgreSQL never parses cron.*.
do $$
begin
  if to_regnamespace('cron') is not null then
    execute $q$ select cron.unschedule(jobid) from cron.job where jobname = 'dispatch-notifications-sweep' $q$;
    execute $q$ select cron.schedule('dispatch-notifications-sweep', '10 seconds',
                                     'select private.run_notification_sweep()') $q$;
  end if;
end
$$;
