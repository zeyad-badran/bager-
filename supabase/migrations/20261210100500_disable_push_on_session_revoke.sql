-- =============================================================================
-- Purpose:      When a customer session is revoked (device removed by another phone, session ended by
--               itself, or replaced by a new claim), disable that session's push subscription.
-- Serves:       FR-09 (revocation), FR-12, AT-04, FR-14 · ADR-0006 · slice 06a item 1.4 (last bullet)
-- Depends on:   20261206100000 (customer_sessions), 20261206100200 (the revoking functions, NOT edited),
--               20261210100300 (private.disable_push_subscription)
-- Not included: any change to revoke_customer_device(), end_customer_session() or claim_order().
-- Rollback:     forward-only; undo by writing a new migration.
-- =============================================================================

-- DESIGN: an AFTER UPDATE trigger on customer_sessions.revoked_at instead of redefining the three revoking
-- functions. It covers every path that sets revoked_at (today's three and a later staff revoke) in one place,
-- and leaves the merged functions of 20261206100200 untouched (CLAUDE.md rule 3; slice 06 "do not edit the
-- old ones"). The revocation itself is already audited by those functions; the disable is audited by
-- private.disable_push_subscription() with reason 'revoked'.

create function private.disable_push_on_session_revoke()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_subscription_id uuid;
begin
  select p.id into v_subscription_id from public.push_subscriptions p where p.session_id = new.id;
  if found then
    perform private.disable_push_subscription(v_subscription_id, 'revoked');
  end if;
  return null;  -- AFTER trigger: return value is ignored
end;
$$;

comment on function private.disable_push_on_session_revoke() is
  'Trigger: a revoked customer session stops receiving push (its subscription is disabled with reason revoked).';

revoke all on function private.disable_push_on_session_revoke() from public, anon, authenticated, service_role;

create trigger customer_sessions_disable_push
  after update of revoked_at on public.customer_sessions
  for each row
  when (old.revoked_at is null and new.revoked_at is not null)
  execute function private.disable_push_on_session_revoke();
