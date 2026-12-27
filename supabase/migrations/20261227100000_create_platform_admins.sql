-- =============================================================================
-- Purpose:      Create private.platform_admins (the product owner, the "founder") and
--               is_platform_admin(), which tells the signed-in person whether they are one.
-- Serves:       FR-01, FR-03, AT-11 · owner request 2026-12-27 · slice 08a
-- Depends on:   20261120100000 (private schema)
-- Not included: any way to add a founder from the app. A row is added by hand in the SQL Editor
--               (exact statement: docs/manual-test-founder.md). The founder functions (100300).
-- Rollback:     forward-only; undo by writing a new migration.
-- =============================================================================

create table private.platform_admins (
  user_id     uuid        not null,
  created_at  timestamptz not null default now(),

  constraint platform_admins_pkey primary key (user_id),
  -- Deleting the account ends the access with it.
  constraint platform_admins_user_fkey
    foreign key (user_id) references auth.users (id) on delete cascade
);

comment on table private.platform_admins is
  'Founders: people who may use the founder_* functions. Added by hand in the SQL Editor only; no API role can read or write it.';

-- SECURITY: whoever can write here controls every restaurant's service. The `private` schema is not
-- exposed by the API, no API role gets a privilege, and RLS is on with no policy.
alter table private.platform_admins enable row level security;
revoke all on table private.platform_admins from public, anon, authenticated, service_role;

-- ---------------------------------------------------------------------------
-- is_platform_admin: only ever answers about the caller. A hint for the screen; every founder
-- function checks again.
-- ---------------------------------------------------------------------------
create function public.is_platform_admin()
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1 from private.platform_admins a where a.user_id = (select auth.uid())
  );
$$;

comment on function public.is_platform_admin() is
  'True when the signed-in caller is a founder (private.platform_admins). Takes no argument, so it cannot be used to ask about someone else.';

revoke all on function public.is_platform_admin() from public, anon, service_role;
grant execute on function public.is_platform_admin() to authenticated;

-- ---------------------------------------------------------------------------
-- The first line of every founder function. SECURITY: one identical refusal for everyone.
-- ---------------------------------------------------------------------------
create function private.assert_platform_admin()
returns void
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  if not public.is_platform_admin() then
    raise exception 'not permitted' using errcode = '42501';  -- insufficient_privilege
  end if;
end;
$$;

comment on function private.assert_platform_admin() is
  'Raises 42501 ''not permitted'' unless the signed-in caller is a founder.';

revoke all on function private.assert_platform_admin() from public, anon, authenticated, service_role;
