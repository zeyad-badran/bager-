#!/usr/bin/env bash
# =============================================================================
# FR-01: one invitation, two create_restaurant() calls at the same time, over TWO
# database connections. Exactly one restaurant is created; the other call is refused
# with the same error as a person who was never invited.
#
# Serves:   FR-01 · slice 07a
# How the race is forced (same method as at09_two_sessions_race.sh):
#   session A  begin -> create_restaurant() -> holds the invitation's row lock 3 s -> commit
#   session B  starts 1 s later; its SELECT ... FOR UPDATE must WAIT for A, then
#              re-reads the invitation, finds it used, and is refused (42501).
# Leaves behind: the fixture's audit rows (audit_logs is append-only by design).
#
# Usage:    DB_URL=postgresql://... bash supabase/tests/concurrency/fr01_one_invitation_two_calls.sh
#           (called by scripts/test-db.sh after the SQL tests; needs tests/support/10_helpers.sql)
# =============================================================================
set -euo pipefail

: "${DB_URL:?DB_URL must point at the test database}"
PSQL=(psql -X -q -tA -v ON_ERROR_STOP=1 "$DB_URL")

USER_ID="$("${PSQL[@]}" -c "select gen_random_uuid()")"
EMAIL="race-$USER_ID@example.test"                 # unique per run
HOLD_LOCK_SECONDS=3                                # how long session A keeps its transaction open
START_GAP_SECONDS=1                                # B starts this long after A
MIN_WAIT_MS=900                                    # B must have waited about START_GAP..HOLD for the lock

out_a="$(mktemp)"; out_b="$(mktemp)"

fail() { echo "   FAIL: $*" >&2; exit 1; }
pass() { echo "   PASS: $*"; }

cleanup() {
  # Restaurants first: deleting the account of a last owner is refused (fr03_last_owner.sql).
  "${PSQL[@]}" -c "delete from public.restaurants where name in ('Race A $USER_ID', 'Race B $USER_ID')" \
               -c "delete from private.restaurant_owner_invites where email = '$EMAIL'" \
               -c "delete from auth.users where id = '$USER_ID'" >/dev/null
  rm -f "$out_a" "$out_b"
}
trap cleanup EXIT

"${PSQL[@]}" -c "insert into auth.users (id, email, aud, role)
                 values ('$USER_ID', '$EMAIL', 'authenticated', 'authenticated')" \
             -c "insert into private.restaurant_owner_invites (email) values ('$EMAIL')" >/dev/null

# Session A: takes the invitation and keeps its transaction open.
psql -X -q -tA -v ON_ERROR_STOP=1 "$DB_URL" >"$out_a" 2>&1 <<SQL &
begin;
select tests.login_as('$USER_ID');
select public.create_restaurant('Race A $USER_ID') is not null;
select pg_sleep($HOLD_LOCK_SECONDS);
commit;
SQL
pid_a=$!

sleep "$START_GAP_SECONDS"

# Session B: the same person, a second call (for example a double tap or a second tab).
start_ms=$(date +%s%3N)
set +e
psql -X -q -tA -v ON_ERROR_STOP=1 "$DB_URL" >"$out_b" 2>&1 <<SQL
\set VERBOSITY verbose
begin;
select tests.login_as('$USER_ID');
select public.create_restaurant('Race B $USER_ID') is not null;
commit;
SQL
status_b=$?
set -e
waited_ms=$(( $(date +%s%3N) - start_ms ))

wait "$pid_a" || { cat "$out_a" >&2; fail "FR-01 the first call should have succeeded"; }
grep -q '^t$' "$out_a" || { cat "$out_a" >&2; fail "FR-01 the first call returned no restaurant id"; }
pass "FR-01 the first call creates the restaurant"

[[ $status_b -ne 0 ]] || { cat "$out_b" >&2; fail "FR-01 the second call must not succeed"; }
grep -q '42501: not allowed to create a restaurant' "$out_b" \
  || { cat "$out_b" >&2; fail "FR-01 the second call failed, but not with the usual refusal"; }
pass "FR-01 the second call gets the same refusal as a person without an invitation"

(( waited_ms >= MIN_WAIT_MS )) || fail "FR-01 the second call returned after ${waited_ms} ms: it did not wait, so the calls did not overlap"
pass "FR-01 the second call waited ${waited_ms} ms for the invitation's row lock (the calls really overlapped)"

created="$("${PSQL[@]}" -c "select count(*) from public.memberships where user_id = '$USER_ID' and role = 'owner'")"
[[ "$created" == "1" ]] || fail "FR-01 expected exactly 1 restaurant for this person, got '$created'"
pass "FR-01 one invitation gave exactly one restaurant"
