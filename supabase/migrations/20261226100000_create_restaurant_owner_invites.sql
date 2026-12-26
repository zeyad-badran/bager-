-- =============================================================================
-- Purpose:      Create private.restaurant_owner_invites: the list of emails that may create
--               a restaurant. One row = one invitation = one restaurant.
-- Serves:       FR-01, AT-11 · blueprint §4.1 (restaurant onboarding) · slice 07a
--               (owner decision 2026-12-26: invitation only)
-- Depends on:   20261120100000 (private schema), 20261120100100 (restaurants)
-- Not included: the function that uses an invitation (next migration); sending any email;
--               a screen for the platform owner, who adds rows in the SQL Editor
--               (exact statement: docs/manual-test-onboarding.md).
-- Rollback:     forward-only; undo by writing a new migration.
-- =============================================================================

create table private.restaurant_owner_invites (
  email               text        not null,
  created_at          timestamptz not null default now(),
  used_at             timestamptz,
  used_restaurant_id  uuid,

  constraint restaurant_owner_invites_pkey primary key (email),
  -- The lookup compares with lower(auth.users.email). A row stored in any other form would
  -- silently never match, so it is refused when it is written.
  constraint restaurant_owner_invites_email_normalized
    check (email = lower(btrim(email)) and email like '%_@_%' and char_length(email) <= 320),
  -- SET NULL: deleting a restaurant keeps the row, still marked used, so the invitation
  -- does not come back to life.
  constraint restaurant_owner_invites_restaurant_fkey
    foreign key (used_restaurant_id) references public.restaurants (id) on delete set null,
  constraint restaurant_owner_invites_restaurant_needs_used_at
    check (used_restaurant_id is null or used_at is not null)
);

comment on table private.restaurant_owner_invites is
  'Emails invited to create ONE restaurant each (FR-01). Written by the platform owner in the SQL Editor and by create_restaurant(); no API role can read it.';
comment on column private.restaurant_owner_invites.email is
  'Lower-cased, trimmed email of the invited person. Must equal the email of their account.';
comment on column private.restaurant_owner_invites.used_at is
  'When the invitation was used; NULL = still open. A used invitation is never reopened.';
comment on column private.restaurant_owner_invites.used_restaurant_id is
  'The restaurant it created; NULL while open, or after that restaurant was deleted.';

-- ---------------------------------------------------------------------------
-- SECURITY: this is a list of email addresses and it decides who becomes a tenant. The
-- `private` schema is not exposed by the API; on top of that no API role gets a privilege,
-- and RLS is on with no policy. Only SECURITY DEFINER functions (run as the table owner) use it.
-- ---------------------------------------------------------------------------
alter table private.restaurant_owner_invites enable row level security;
revoke all on table private.restaurant_owner_invites from public, anon, authenticated, service_role;
