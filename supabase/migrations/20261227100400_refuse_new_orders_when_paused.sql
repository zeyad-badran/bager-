-- =============================================================================
-- Purpose:      create_manual_order() refuses new orders while the restaurant is paused, with its own
--               SQLSTATE PT423 'restaurant is paused'.
-- Serves:       FR-06, FR-01, AT-11 · owner decision 2026-12-27 · slice 08a
-- Depends on:   20261124100100 (previous version of create_manual_order), 20261227100200 (has_open_pause)
-- Not included: transition_order(), claim_order() and the notification functions are NOT changed: open orders
--               can be finished, claimed and notified while paused. The staff message for PT423 is 08b.
-- Rollback:     forward-only; undo by writing a new migration.
-- =============================================================================

-- Same signature and return type, so CREATE OR REPLACE keeps the owner and the grants (authenticated only).
-- Only the pause check is new; everything else is identical to 20261124100100.
--
-- ORDER OF CHECKS (SECURITY): membership first, so people outside the branch still get 42501 and learn nothing
-- about a pause. Then paused, then inactive: in a paused restaurant, switching the branch on would not help.
create or replace function public.create_manual_order(p_branch_id uuid, p_ticket_number text)
returns public.orders
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_user_id        uuid := (select auth.uid());
  v_restaurant_id  uuid;
  v_is_active      boolean;
  v_order          public.orders;
begin
  if v_user_id is null then
    raise exception 'authentication required' using errcode = '42501';
  end if;
  if p_branch_id is null or p_ticket_number is null then
    raise exception 'branch id and ticket number are required' using errcode = '22023';
  end if;

  -- SECURITY: the restaurant is taken from the branch row, never from the caller.
  select b.restaurant_id, b.is_active into v_restaurant_id, v_is_active
    from public.branches b
   where b.id = p_branch_id;

  if v_restaurant_id is null
     or not private.has_branch_role(v_restaurant_id, p_branch_id,
                                    array['owner', 'manager', 'cashier', 'kitchen']::public.staff_role[]) then
    raise exception 'branch not found or not permitted' using errcode = '42501';
  end if;

  -- CONCURRENCY: held until this order commits, so a pause waits for it; and if a pause is being written, this
  -- waits, and the check below (a new statement, so a new snapshot) sees it. KEY SHARE is what the
  -- order's foreign key takes anyway: orders do not wait for each other.
  perform 1 from public.restaurants r where r.id = v_restaurant_id for key share;

  if private.has_open_pause(v_restaurant_id) then
    raise exception 'restaurant is paused' using errcode = 'PT423';
  end if;

  if not v_is_active then
    raise exception 'branch is inactive' using errcode = 'PT422';
  end if;

  -- The trimmed ticket number is checked by orders_ticket_number_length (23514).
  insert into public.orders (restaurant_id, branch_id, ticket_number, source)
  values (v_restaurant_id, p_branch_id, btrim(p_ticket_number), 'manual')
  returning * into v_order;

  return v_order;
end;
$$;

comment on function public.create_manual_order(uuid, text) is
  'FR-06: creates a manual order (status new, version 1) in an ACTIVE branch of a restaurant that is not paused, where the caller is staff (not auditor). Errors: 42501, PT423 (restaurant is paused), PT422 (branch is inactive), 22023, 23514.';
