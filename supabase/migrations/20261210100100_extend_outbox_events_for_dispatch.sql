-- =============================================================================
-- Purpose:      Let the notification worker move an outbox event along: pending -> fanned_out -> done,
--               record when it finished (processed_at), and let deliveries reference an event together
--               with its order and tenant.
-- Serves:       FR-12, AT-05, AT-07 · blueprint §7.4 (transactional outbox) · ADR-0004 (Accepted)
--               · slice 06a item 1.3
-- Depends on:   20261123100100 (outbox_events; that migration is NOT edited, this one extends it)
-- Not included: deliveries (20261210100200), the worker functions (20261210100300).
-- Rollback:     forward-only; undo by writing a new migration.
-- =============================================================================

-- The status check is replaced under the SAME name, so the verify script of 20261123100100 still finds it.
-- unique (order_id, event_type) and attempts stay exactly as they were (AT-05).
alter table public.outbox_events drop constraint outbox_events_status_valid;
alter table public.outbox_events
  add constraint outbox_events_status_valid check (status in ('pending', 'fanned_out', 'done'));

alter table public.outbox_events add column processed_at timestamptz;

-- done <=> processed_at is set: an event says when it finished, and only finished events do.
alter table public.outbox_events
  add constraint outbox_events_processed_pair check ((status = 'done') = (processed_at is not null));

-- Deliveries reference (id, order_id, restaurant_id, branch_id), so a delivery can only belong to an event of
-- the same order and tenant as its subscription (AT-11). id alone is already unique; this adds no rule.
alter table public.outbox_events
  add constraint outbox_events_id_order_tenant_unique unique (id, order_id, restaurant_id, branch_id);

-- The worker looks only at unfinished events (pending ones to fan out, fanned-out ones to close).
create index outbox_events_unfinished_idx
  on public.outbox_events (created_at)
  where status <> 'done';

comment on column public.outbox_events.status is
  'pending = waiting for the worker; fanned_out = one delivery per live push subscription exists; done = every delivery reached a final state (accepted or dead), or there was none (ADR-0004).';
comment on column public.outbox_events.processed_at is
  'UTC time the event became done. NULL until then.';
comment on table public.outbox_events is
  'Transactional outbox (blueprint §7.4): written in the same transaction as the business change; the notification worker (ADR-0004, slice 06) fans it out into notification_deliveries.';
