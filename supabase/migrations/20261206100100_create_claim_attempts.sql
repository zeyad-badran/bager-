-- =============================================================================
-- Purpose:      Create `claim_attempts`: the rate-limit log for customer claims.
--               Keys are HMACs only; nothing in it identifies a person.
-- Serves:       FR-08 (claim safeguards), AT-03 (no enumeration, rate limits)
--               · blueprint §9, §14.2 · ADR-0006 (Accepted), slice 03
-- Depends on:   nothing (no foreign keys: a key is a hash, never a link)
-- Not included: the claim function that reads, writes and prunes it (20261206100200).
-- Rollback:     forward-only; undo by writing a new migration.
-- =============================================================================

-- DESIGN:
--   One row per counted claim attempt per key (an attempt is counted against all three keys:
--   the caller's IP, the caller's device cookie and the branch). The claim function counts the
--   rows of each key inside the rate-limit window, so this table is the shared limiter that
--   works across several server instances (the spike's in-memory limiter could not).
--   Privacy (blueprint §14.2): key_hash is an HMAC under the server key for IP and device, and
--   a SHA-256 of the branch id for the branch key. Rows older than a day are deleted by the
--   claim function as it runs, so nothing is kept beyond the window plus a margin.
--   Not a tenant table: it carries no restaurant_id (the branch is only inside a hash), so it is
--   not audited (it is also high-volume and holds no business change).

create table public.claim_attempts (
  id            bigint      generated always as identity,
  key_kind      text        not null,
  key_hash      bytea       not null,
  attempted_at  timestamptz not null default now(),

  constraint claim_attempts_pkey primary key (id),
  constraint claim_attempts_key_kind_valid check (key_kind in ('ip', 'device', 'branch')),
  -- HMAC-SHA256 / SHA-256 output is exactly 32 bytes; a readable value can never fit.
  constraint claim_attempts_key_hash_length check (octet_length(key_hash) = 32)
);

comment on table  public.claim_attempts is
  'Rate-limit log for customer claims (ADR-0006, AT-03). Hashes only; pruned after a day by public.claim_order().';
comment on column public.claim_attempts.key_kind is 'Which limit the row counts towards: ip, device or branch.';
comment on column public.claim_attempts.key_hash is
  'HMAC-SHA256 of the IP or device id under CLAIM_SERVER_KEY, or SHA-256 of the branch id. Never a readable value.';

-- "How many attempts did this key make in the window?"
create index claim_attempts_key_time_idx
  on public.claim_attempts (key_kind, key_hash, attempted_at);

-- Pruning: "delete everything older than a day".
create index claim_attempts_attempted_at_idx
  on public.claim_attempts (attempted_at);

alter table public.claim_attempts enable row level security;

-- SECURITY: no policy and no privilege for any API role (service_role included): only the
-- SECURITY DEFINER claim function reads and writes it.
revoke all on table public.claim_attempts from public, anon, authenticated, service_role;
