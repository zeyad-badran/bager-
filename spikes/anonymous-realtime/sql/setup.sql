-- Purpose:   LOCAL-ONLY objects for the anonymous-realtime spike. This is NOT a migration: it is applied by hand to a
--            throwaway local Supabase stack (see ../README.md) and must never be copied into supabase/migrations/.
-- Serves:    FR-09, FR-13, AT-03, AT-04, AT-08 (evidence only) · ADR-0006 (customer reads through a signed, revocable session)
-- Depends on: the local Supabase stack (schemas `realtime` and `auth` exist; `realtime.send()` and `realtime.topic()`).
-- Not included: anything in the product schema. The spike uses its own table instead of public.orders, so no product
--            object is changed. What a real version would need in supabase/migrations/ is listed in docs/spikes/anonymous-realtime.md.
-- Rollback:  sql/teardown.sql (drops the schema and the one policy on realtime.messages).

create schema if not exists spike_realtime;

-- Synthetic orders. Only the fields the live page needs.
create table if not exists spike_realtime.orders (
  id         uuid primary key default gen_random_uuid(),
  ticket     text not null,
  status     text not null default 'NEW',
  version    integer not null default 1,
  updated_at timestamptz not null default now()
);

-- One row per customer device session (ADR-0006: signed AND revocable). The token carries only the session id; the
-- server and the Realtime policy both look the session up, so revoking the row cuts access.
create table if not exists spike_realtime.sessions (
  id         uuid primary key default gen_random_uuid(),
  order_id   uuid not null references spike_realtime.orders (id) on delete cascade,
  expires_at timestamptz not null,
  revoked_at timestamptz
);

-- SECURITY: RLS on, no policies: only service_role (bypasses RLS) reads or writes these tables directly.
alter table spike_realtime.orders enable row level security;
alter table spike_realtime.sessions enable row level security;

revoke all on schema spike_realtime from public;
revoke all on all tables in schema spike_realtime from public, anon, authenticated;
grant usage on schema spike_realtime to service_role, anon;
grant select, insert, update, delete on all tables in schema spike_realtime to service_role;

-- The single fake "order changed" trigger used by all three options. One transaction: change the order AND enqueue a
-- broadcast to the order's private topic (`realtime.send` inserts into realtime.messages, which Realtime delivers only
-- after commit). Returns the database clock at the end of the function, used to estimate the commit time.
create or replace function spike_realtime.bump(p_order_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  changed spike_realtime.orders;
begin
  update spike_realtime.orders o
     set version    = o.version + 1,
         status     = (array['NEW', 'PREPARING', 'READY', 'COLLECTED'])[1 + (o.version % 4)],
         updated_at = clock_timestamp()
   where o.id = p_order_id
  returning o.* into changed;
  if not found then
    raise exception 'order not found' using errcode = 'P0002';
  end if;
  perform realtime.send(
    jsonb_build_object('status', changed.status, 'version', changed.version),
    'order_changed',
    'order:' || changed.id::text,
    true -- private topic: only clients that pass the realtime.messages policy receive it
  );
  return jsonb_build_object(
    'version', changed.version,
    'status', changed.status,
    'db_time_ms', floor(extract(epoch from clock_timestamp()) * 1000)
  );
end;
$$;

-- What a customer route reads: the order behind an ACTIVE session, or nothing. One lookup that also enforces expiry
-- and revocation, so the route never needs a separate "does this order exist" query (no existence oracle).
create or replace function spike_realtime.order_for_session(p_session_id uuid)
returns table (id uuid, ticket text, status text, version integer)
language sql
stable
security definer
set search_path = ''
as $$
  select o.id, o.ticket, o.status, o.version
    from spike_realtime.sessions s
    join spike_realtime.orders o on o.id = s.order_id
   where s.id = p_session_id
     and s.revoked_at is null
     and s.expires_at > now();
$$;

-- Used by the Realtime policy below. Compares the session id as text so a malformed claim is simply "no match", not
-- a cast error. SECURITY: definer so the anon role can ask the question without reading the sessions table.
create or replace function spike_realtime.can_receive(p_topic text)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1
      from spike_realtime.sessions s
     where s.id::text = (auth.jwt() ->> 'sid')
       and s.revoked_at is null
       and s.expires_at > now()
       and p_topic = 'order:' || s.order_id::text
  );
$$;

revoke all on function spike_realtime.bump(uuid) from public, anon, authenticated;
revoke all on function spike_realtime.order_for_session(uuid) from public, anon, authenticated;
revoke all on function spike_realtime.can_receive(text) from public, authenticated;
grant execute on function spike_realtime.bump(uuid) to service_role;
grant execute on function spike_realtime.order_for_session(uuid) to service_role;
grant execute on function spike_realtime.can_receive(text) to anon;

-- Option C authorization. The customer token is a JWT with role "anon" (so it grants nothing in PostgREST beyond the
-- public anon key) plus a `sid` claim. A client may join and receive a private broadcast topic only if its session is
-- active and belongs to that topic's order.
drop policy if exists spike_customer_receives_own_order on realtime.messages;
create policy spike_customer_receives_own_order
  on realtime.messages
  for select
  to anon
  using (realtime.messages.extension = 'broadcast' and spike_realtime.can_receive(realtime.topic()));
