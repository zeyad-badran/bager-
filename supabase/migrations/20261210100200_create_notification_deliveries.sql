-- =============================================================================
-- Purpose:      Create `notification_deliveries`: one row per (outbox event, push subscription), with
--               its own attempts, back-off, lease and last push-service answer.
-- Serves:       FR-12, AT-05 (one event, one send per subscription), AT-07 (retries without losing or
--               repeating READY), AT-11 · blueprint §7.4 · ADR-0004 (Accepted, fan-out per subscription)
--               · slice 06a item 1.2
-- Depends on:   20261210100000 (push_subscriptions), 20261210100100 (outbox_events extension)
-- Not included: the worker functions that write it (20261210100300).
-- Rollback:     forward-only; undo by writing a new migration.
-- =============================================================================

-- HONEST STATES ONLY (CLAUDE.md, ADR-0007): queued -> sending -> accepted (the push service answered 2xx),
-- or failed (will retry) / dead (will not). There is no "delivered" or "seen": Web Push cannot prove either.

create table public.notification_deliveries (
  id                uuid        not null default gen_random_uuid(),
  outbox_event_id   uuid        not null,
  subscription_id   uuid        not null,
  order_id          uuid        not null,
  restaurant_id     uuid        not null,
  branch_id         uuid        not null,
  status            text        not null default 'queued',
  attempts          integer     not null default 0,
  next_attempt_at   timestamptz not null default now(),
  lease_until       timestamptz,
  last_http_status  integer,
  last_error_code   text,
  accepted_at       timestamptz,
  created_at        timestamptz not null default now(),
  updated_at        timestamptz not null default now(),

  constraint notification_deliveries_pkey primary key (id),
  -- IDEMPOTENT (AT-05): a subscription is never given the same event twice, whatever the workers do.
  constraint notification_deliveries_event_subscription_unique unique (outbox_event_id, subscription_id),
  -- SECURITY (AT-11): event and subscription must belong to the same order, tenant and branch.
  constraint notification_deliveries_event_fkey
    foreign key (outbox_event_id, order_id, restaurant_id, branch_id)
    references public.outbox_events (id, order_id, restaurant_id, branch_id) on delete cascade,
  constraint notification_deliveries_subscription_fkey
    foreign key (subscription_id, order_id, restaurant_id, branch_id)
    references public.push_subscriptions (id, order_id, restaurant_id, branch_id) on delete cascade,
  constraint notification_deliveries_status_valid
    check (status in ('queued', 'sending', 'accepted', 'failed', 'dead')),
  constraint notification_deliveries_attempts_non_negative check (attempts >= 0),
  -- CONCURRENCY: a lease exists exactly while a worker holds the delivery.
  constraint notification_deliveries_lease_pair check ((status = 'sending') = (lease_until is not null)),
  constraint notification_deliveries_accepted_pair check ((status = 'accepted') = (accepted_at is not null)),
  constraint notification_deliveries_http_status_range
    check (last_http_status is null or last_http_status between 100 and 599),
  -- A short machine code (http_503, network, expired, ...). Never a message body, URL or header.
  constraint notification_deliveries_error_code_format
    check (last_error_code is null or last_error_code ~ '^[a-z0-9_]{1,40}$')
);

comment on table  public.notification_deliveries is
  'One push send per (outbox event, subscription) with attempts, back-off and lease (ADR-0004). Written only by the worker functions; no API role can read it.';
comment on column public.notification_deliveries.status is
  'queued = waiting; sending = leased by a worker; accepted = the push service answered 2xx (NOT delivered, NOT seen); failed = will retry at next_attempt_at; dead = will not be retried.';
comment on column public.notification_deliveries.next_attempt_at is
  'Earliest UTC time a worker may (re)try a queued or failed delivery (back-off with jitter).';
comment on column public.notification_deliveries.lease_until is
  'While sending: when the worker''s lease runs out. A delivery whose lease ran out is claimed again (the worker died).';
comment on column public.notification_deliveries.last_error_code is
  'Short code of the last failure (http_<status>, network, expired, attempts_exhausted, endpoint_rejected, ...). Never a provider message, URL or header.';

-- Due work: queued/failed deliveries by time, and sending deliveries by lease expiry.
create index notification_deliveries_due_idx
  on public.notification_deliveries (next_attempt_at)
  where status in ('queued', 'failed');
create index notification_deliveries_lease_idx
  on public.notification_deliveries (lease_until)
  where status = 'sending';
-- "Are all deliveries of this event final?" and the subscription FK.
create index notification_deliveries_event_status_idx
  on public.notification_deliveries (outbox_event_id, status);
create index notification_deliveries_subscription_idx
  on public.notification_deliveries (subscription_id, order_id, restaurant_id, branch_id);
create index notification_deliveries_restaurant_branch_idx
  on public.notification_deliveries (restaurant_id, branch_id);

alter table public.notification_deliveries enable row level security;

-- SECURITY: no policy and no privilege for any API role; only the SECURITY DEFINER worker functions write it.
revoke all on table public.notification_deliveries from public, anon, authenticated, service_role;
