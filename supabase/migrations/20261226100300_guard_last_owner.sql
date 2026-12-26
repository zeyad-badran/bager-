-- =============================================================================
-- Purpose:      A restaurant can never be left without an owner by removing an owner or by
--               changing their role. Closes TODO(FR-03) in 20261120100500.
-- Serves:       FR-03, FR-01 · blueprint §8.3 · slice 07a
-- Depends on:   20261120100200 (memberships)
-- Not included: deleting a restaurant (FR-19). The guard lets that cascade through.
-- Rollback:     forward-only; undo by writing a new migration.
-- =============================================================================

-- WHY a trigger and not a policy: the rule must hold for every way in, also the SQL Editor and
-- the cascade from deleting an account in the dashboard, where RLS does not apply.
-- WHY AFTER: the check then sees the final result of the whole statement, so one statement that
-- removes or demotes every owner at once is refused too.
create function private.guard_last_owner()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  -- CONCURRENCY: two owners removing each other at the same moment would each still see the
  -- other. Locking the restaurant row makes the second wait for the first; under READ COMMITTED
  -- (the API's isolation level) the check below then sees the first one's result.
  -- NO KEY UPDATE does not block other inserts that only reference the restaurant (orders, staff).
  perform 1 from public.restaurants r where r.id = old.restaurant_id for no key update;

  -- The restaurant itself is being deleted and this row goes with it: nothing to protect.
  if not found then
    return null;
  end if;

  if not exists (
    select 1 from public.memberships m
     where m.restaurant_id = old.restaurant_id and m.role = 'owner'
  ) then
    -- PT422 = "not possible in the current state" (as in transition_order); HTTP 422.
    raise exception 'a restaurant must keep at least one owner' using errcode = 'PT422';
  end if;

  return null;  -- AFTER trigger: return value is ignored
end;
$$;

comment on function private.guard_last_owner() is
  'AFTER UPDATE/DELETE trigger on memberships: refuses (PT422) a change that leaves a restaurant without an owner.';

revoke all on function private.guard_last_owner() from public;

create trigger memberships_guard_last_owner
  after delete or update of role, restaurant_id on public.memberships
  for each row
  when (old.role = 'owner')
  execute function private.guard_last_owner();
