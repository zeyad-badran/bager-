-- =============================================================================
-- Purpose:      The notification worker's database API, called by the dispatch-notifications Edge Function
--               with the service role: claim a batch (fan out + lease), complete or fail one delivery, and
--               purge old push data. Plus two private helpers (disable a subscription with an audit row;
--               close an event whose deliveries are all final).
-- Serves:       FR-12, AT-05 (one event, one send per subscription), AT-07 (retry safely, never block or
--               lose READY), AT-11, FR-14 · blueprint §7.4, §10.3, §14.2 · ADR-0004 (Accepted) · slice 06a item 1.4
-- Depends on:   20261210100000 (push_subscriptions), 20261210100100 (outbox statuses), 20261210100200
--               (notification_deliveries), 20261206100000 (customer_sessions), 20261120100400 (audit_logs)
-- Not included: the customer subscribe functions (20261210100400); the trigger and sweep that start the
--               worker (20261210100600); the HTTP sending itself (the Edge Function).
-- Rollback:     forward-only; undo by writing a new migration.
-- =============================================================================

-- CALLING CONVENTION (supabase/functions/dispatch-notifications/supabase-repository.ts):
--   * Batch size, lease, attempts, TTL, purge age and the retry delay are PARAMETERS taken from one typed
--     settings object (supabase/functions/_shared/settings.ts), so SQL and TypeScript never disagree.
--   * CLASSIFICATION LIVES IN ONE PLACE: the Edge Function's pure classifier (_shared/classify.ts) turns a
--     push-service answer into an outcome (retry, gone, permanent, rejected) and computes the back-off with
--     jitter. fail_notification_delivery() only applies that outcome; it never re-interprets HTTP codes.
--   * SECURITY: execute is granted to service_role only; no API role has any table privilege.
--   * AT-07: once a delivery's status has changed, nothing after it in the same call may roll it back:
--     secondary steps (closing the event, stamping the subscription) are wrapped and only noted on error.

-- ---------------------------------------------------------------------------
-- Private helpers
-- ---------------------------------------------------------------------------

-- Disable one live subscription and audit it (ids, event name and reason only; never endpoint or keys).
-- IDEMPOTENT: an already disabled subscription is left as it is and false is returned.
create function private.disable_push_subscription(p_subscription_id uuid, p_reason text)
returns boolean
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_subscription public.push_subscriptions;
begin
  update public.push_subscriptions s
     set disabled_at = now(), disabled_reason = p_reason
   where s.id = p_subscription_id
     and s.disabled_at is null
  returning s.* into v_subscription;

  if not found then
    return false;
  end if;

  insert into public.audit_logs (restaurant_id, branch_id, actor_user_id, action, entity_table, entity_id, details)
  values (v_subscription.restaurant_id, v_subscription.branch_id, null, 'UPDATE', 'push_subscriptions', v_subscription.id,
          jsonb_build_object('event', 'push_subscription_disabled', 'reason', p_reason));
  return true;
end;
$$;

comment on function private.disable_push_subscription(uuid, text) is
  'Disables a live push subscription with a reason and writes one audit row (ids only). False when it was already disabled.';

-- Mark an event done when none of its deliveries can still be sent (queued, sending or failed).
create function private.finish_outbox_event_if_final(p_outbox_event_id uuid)
returns void
language sql
volatile
security definer
set search_path = ''
as $$
  update public.outbox_events e
     set status = 'done', processed_at = now()
   where e.id = p_outbox_event_id
     and e.status = 'fanned_out'
     and not exists (select 1 from public.notification_deliveries d
                      where d.outbox_event_id = e.id and d.status in ('queued', 'sending', 'failed'));
$$;

comment on function private.finish_outbox_event_if_final(uuid) is
  'Sets a fanned-out outbox event to done once every one of its deliveries is accepted or dead.';

revoke all on function private.disable_push_subscription(uuid, text) from public, anon, authenticated, service_role;
revoke all on function private.finish_outbox_event_if_final(uuid) from public, anon, authenticated, service_role;

-- ---------------------------------------------------------------------------
-- claim_notification_batch: fan out pending events, then lease up to p_limit due deliveries.
-- ---------------------------------------------------------------------------
create function public.claim_notification_batch(
  p_limit          integer,
  p_lease_seconds  integer,
  p_max_attempts   integer,
  p_ttl_seconds    integer
)
returns table (
  delivery_id      uuid,
  attempts         integer,
  order_id         uuid,
  subscription_id  uuid,
  outbox_event_id  uuid,
  endpoint         text,
  p256dh           text,
  auth             text,
  locale           text,
  ticket_number    text
)
language plpgsql
volatile
security definer
set search_path = ''
as $$
#variable_conflict use_column
declare
  v_events  uuid[];
  v_due     uuid[];
  v_ttl     interval;
begin
  if coalesce(p_limit, 0) < 1 or coalesce(p_lease_seconds, 0) < 1 or coalesce(p_max_attempts, 0) < 1
     or coalesce(p_ttl_seconds, 0) < 1 then
    raise exception 'invalid batch arguments' using errcode = '22023';
  end if;
  v_ttl := make_interval(secs => p_ttl_seconds);

  -- (a) FAN-OUT. CONCURRENCY: SKIP LOCKED, so two workers never fan out the same event and never wait for
  -- each other. IDEMPOTENT: on conflict do nothing, so even a repeated fan-out adds no second delivery (AT-05).
  -- Only LIVE subscriptions: not disabled, session not revoked or expired, order still open.
  v_events := array(
    select e.id
      from public.outbox_events e
     where e.status = 'pending'
       and e.available_at <= now()
     order by e.created_at
     limit p_limit
       for update of e skip locked);

  if pg_catalog.cardinality(v_events) > 0 then
    insert into public.notification_deliveries (outbox_event_id, subscription_id, order_id, restaurant_id, branch_id)
    select e.id, s.id, s.order_id, s.restaurant_id, s.branch_id
      from public.outbox_events e
      join public.push_subscriptions s on s.order_id = e.order_id and s.disabled_at is null
      join public.customer_sessions cs on cs.id = s.session_id
      join public.orders o on o.id = e.order_id
     where e.id = any (v_events)
       and cs.revoked_at is null
       and cs.expires_at > now()
       and o.closed_at is null
    on conflict (outbox_event_id, subscription_id) do nothing;

    update public.outbox_events e set status = 'fanned_out' where e.id = any (v_events);
  end if;

  -- (b) DUE deliveries: queued/failed whose time has come, or sending whose lease ran out (the worker died).
  -- CONCURRENCY: FOR UPDATE SKIP LOCKED, so two workers running at once never get the same delivery.
  v_due := array(
    select d.id
      from public.notification_deliveries d
     where (d.status in ('queued', 'failed') and d.next_attempt_at <= now())
        or (d.status = 'sending' and d.lease_until <= now())
     order by d.next_attempt_at, d.id
     limit p_limit
       for update of d skip locked);

  -- (c) Not worth sending any more: older than the push TTL (the page shows READY anyway), out of attempts
  -- (a worker died during the last one), the order closed, or the subscription was disabled meanwhile.
  update public.notification_deliveries d
     set status = 'dead', lease_until = null, updated_at = now(),
         last_error_code = case
           when e.created_at <= now() - v_ttl then 'expired'
           when d.attempts >= p_max_attempts then 'attempts_exhausted'
           when o.closed_at is not null then 'order_closed'
           else 'subscription_disabled'
         end
    from public.outbox_events e, public.push_subscriptions s, public.orders o
   where d.id = any (v_due)
     and e.id = d.outbox_event_id
     and s.id = d.subscription_id
     and o.id = d.order_id
     and (e.created_at <= now() - v_ttl or d.attempts >= p_max_attempts
          or o.closed_at is not null or s.disabled_at is not null);

  -- (d) Close events whose deliveries are all final (also events that had no live subscription at all).
  update public.outbox_events e
     set status = 'done', processed_at = now()
   where e.id in (
     select e2.id
       from public.outbox_events e2
      where e2.status = 'fanned_out'
        and not exists (select 1 from public.notification_deliveries d
                         where d.outbox_event_id = e2.id and d.status in ('queued', 'sending', 'failed'))
        for update of e2 skip locked);

  -- (e) LEASE the rest and return what the sender needs. attempts counts send attempts (1 = first).
  return query
  with leased as (
    update public.notification_deliveries d
       set status = 'sending',
           lease_until = now() + make_interval(secs => p_lease_seconds),
           attempts = d.attempts + 1,
           updated_at = now()
     where d.id = any (v_due)
       and d.status <> 'dead'
    returning d.id, d.attempts, d.order_id, d.subscription_id, d.outbox_event_id
  )
  select l.id, l.attempts, l.order_id, l.subscription_id, l.outbox_event_id,
         s.endpoint, s.p256dh, s.auth, s.locale, o.ticket_number
    from leased l
    join public.push_subscriptions s on s.id = l.subscription_id
    join public.orders o on o.id = l.order_id;
end;
$$;

comment on function public.claim_notification_batch(integer, integer, integer, integer) is
  'Worker step 1 (ADR-0004): fans out pending outbox events into one delivery per live subscription, retires stale deliveries, closes finished events, and leases up to p_limit due deliveries (SKIP LOCKED). Returns ids, endpoint, keys, locale and ticket number for each leased delivery.';

-- ---------------------------------------------------------------------------
-- complete_notification_delivery: the push service ACCEPTED the message (HTTP 2xx). Not "delivered".
-- false when the delivery is not (or no longer) sending: a late answer changes nothing.
-- ---------------------------------------------------------------------------
create function public.complete_notification_delivery(p_delivery_id uuid, p_http_status integer)
returns boolean
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_delivery public.notification_deliveries;
begin
  if p_delivery_id is null or p_http_status is null or p_http_status not between 200 and 299 then
    raise exception 'invalid completion arguments' using errcode = '22023';
  end if;

  update public.notification_deliveries d
     set status = 'accepted', accepted_at = now(), last_http_status = p_http_status,
         last_error_code = null, lease_until = null, updated_at = now()
   where d.id = p_delivery_id
     and d.status = 'sending'
  returning d.* into v_delivery;

  if not found then
    return false;
  end if;

  -- AT-07: the accepted status above must survive any problem in these secondary steps.
  begin
    update public.push_subscriptions s set last_accepted_at = now() where s.id = v_delivery.subscription_id;
    perform private.finish_outbox_event_if_final(v_delivery.outbox_event_id);
  exception when others then
    raise warning 'complete_notification_delivery: follow-up step failed (%)', sqlstate;
  end;
  return true;
end;
$$;

comment on function public.complete_notification_delivery(uuid, integer) is
  'Worker step 2a: a leased delivery was accepted by the push service (2xx). Sets accepted, stamps the subscription, closes the event when final. False if the delivery was not sending.';

-- ---------------------------------------------------------------------------
-- fail_notification_delivery: apply the Edge Function's classification of one failed attempt.
--   retry      -> failed, next attempt after p_retry_delay_ms (back-off with jitter, honouring Retry-After),
--                 or dead when the attempts are used up
--   gone       -> dead, subscription disabled (reason gone): the push service said 404/410
--   rejected   -> dead, subscription disabled (reason rejected): the endpoint failed the send-time allowlist
--   permanent  -> dead, subscription kept (another 4xx: our request is wrong, retrying will not help)
-- Returns the resulting status (failed | dead), or 'ignored' when the delivery was not sending.
-- ---------------------------------------------------------------------------
create function public.fail_notification_delivery(
  p_delivery_id     uuid,
  p_outcome         text,
  p_http_status     integer,
  p_error_code      text,
  p_retry_delay_ms  integer,
  p_max_attempts    integer
)
returns text
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_delivery  public.notification_deliveries;
  v_retry     boolean;
begin
  if p_delivery_id is null
     or p_outcome is null or p_outcome not in ('retry', 'gone', 'rejected', 'permanent')
     or p_error_code is null or p_error_code !~ '^[a-z0-9_]{1,40}$'
     or (p_http_status is not null and p_http_status not between 100 and 599)
     or coalesce(p_max_attempts, 0) < 1
     or (p_outcome = 'retry' and coalesce(p_retry_delay_ms, -1) < 0) then
    raise exception 'invalid failure arguments' using errcode = '22023';
  end if;

  select * into v_delivery from public.notification_deliveries d where d.id = p_delivery_id for update;
  if not found or v_delivery.status <> 'sending' then
    return 'ignored';
  end if;

  v_retry := p_outcome = 'retry' and v_delivery.attempts < p_max_attempts;

  update public.notification_deliveries d
     set status = case when v_retry then 'failed' else 'dead' end,
         next_attempt_at = case when v_retry then now() + make_interval(secs => p_retry_delay_ms / 1000.0)
                                else d.next_attempt_at end,
         lease_until = null,
         last_http_status = p_http_status,
         last_error_code = p_error_code,
         updated_at = now()
   where d.id = p_delivery_id
  returning d.* into v_delivery;

  -- AT-07: the status above must survive any problem in these secondary steps.
  begin
    if p_outcome = 'gone' then
      perform private.disable_push_subscription(v_delivery.subscription_id, 'gone');
    elsif p_outcome = 'rejected' then
      perform private.disable_push_subscription(v_delivery.subscription_id, 'rejected');
    end if;
    perform private.finish_outbox_event_if_final(v_delivery.outbox_event_id);
  exception when others then
    raise warning 'fail_notification_delivery: follow-up step failed (%)', sqlstate;
  end;
  return v_delivery.status;
end;
$$;

comment on function public.fail_notification_delivery(uuid, text, integer, text, integer, integer) is
  'Worker step 2b: applies the Edge Function''s outcome for a failed attempt (retry | gone | rejected | permanent). Returns failed, dead or ignored.';

-- ---------------------------------------------------------------------------
-- purge_push_data: data minimisation (blueprint §14.2), run by the sweep.
-- Deletes the subscriptions and deliveries of orders closed more than p_older_than_seconds ago, then
-- disables live subscriptions that can no longer be used (order closed, session expired).
-- ---------------------------------------------------------------------------
create function public.purge_push_data(p_older_than_seconds integer)
returns table (subscriptions_deleted integer, deliveries_deleted integer, subscriptions_disabled integer)
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_cutoff       timestamptz;
  v_deliveries   integer;
  v_subscriptions integer;
  v_disabled     integer := 0;
  v_candidate    record;
begin
  if coalesce(p_older_than_seconds, 0) < 1 then
    raise exception 'invalid purge arguments' using errcode = '22023';
  end if;
  v_cutoff := now() - make_interval(secs => p_older_than_seconds);

  delete from public.notification_deliveries d
   using public.orders o
   where o.id = d.order_id and o.closed_at < v_cutoff;
  get diagnostics v_deliveries = row_count;

  -- The generic audit trigger records each deleted subscription by id (FR-14).
  delete from public.push_subscriptions s
   using public.orders o
   where o.id = s.order_id and o.closed_at < v_cutoff;
  get diagnostics v_subscriptions = row_count;

  for v_candidate in
    select s.id, case when o.closed_at is not null then 'order_closed' else 'expired' end as reason
      from public.push_subscriptions s
      join public.orders o on o.id = s.order_id
      join public.customer_sessions cs on cs.id = s.session_id
     where s.disabled_at is null
       and (o.closed_at is not null or cs.expires_at <= now())
  loop
    if private.disable_push_subscription(v_candidate.id, v_candidate.reason) then
      v_disabled := v_disabled + 1;
    end if;
  end loop;

  return query select v_subscriptions, v_deliveries, v_disabled;
end;
$$;

comment on function public.purge_push_data(integer) is
  'Sweep housekeeping (blueprint §14.2): deletes push subscriptions and deliveries of orders closed longer ago than the setting; disables subscriptions of closed orders (order_closed) and expired sessions (expired).';

-- ---------------------------------------------------------------------------
-- Grants: revoke the Supabase defaults, then allow the server's service role only.
-- ---------------------------------------------------------------------------
revoke all on function public.claim_notification_batch(integer, integer, integer, integer) from public, anon, authenticated;
revoke all on function public.complete_notification_delivery(uuid, integer) from public, anon, authenticated;
revoke all on function public.fail_notification_delivery(uuid, text, integer, text, integer, integer) from public, anon, authenticated;
revoke all on function public.purge_push_data(integer) from public, anon, authenticated;

grant execute on function public.claim_notification_batch(integer, integer, integer, integer) to service_role;
grant execute on function public.complete_notification_delivery(uuid, integer) to service_role;
grant execute on function public.fail_notification_delivery(uuid, text, integer, text, integer, integer) to service_role;
grant execute on function public.purge_push_data(integer) to service_role;
