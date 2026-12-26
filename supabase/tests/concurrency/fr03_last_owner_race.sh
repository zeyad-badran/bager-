#!/usr/bin/env bash
# =============================================================================
# FR-03: a restaurant has two owners and each removes the other at the same time, over
# TWO database connections. Each removal alone is allowed; together they would leave no
# owner. Exactly one succeeds.
#
# Serves:   FR-03 · slice 07a (private.guard_last_owner)
# How the race is forced (same method as at09_two_sessions_race.sh):
#   session A (owner 1)  begin -> removes owner 2 -> holds the restaurant row lock 3 s -> commit
#   session B (owner 2)  starts 1 s later and removes owner 1; the guard must WAIT for A,
#                        then sees that no owner would be left and refuses (PT422).
# Leaves behind: the fixture's audit rows (audit_logs is append-only by design).
#
# Usage:    DB_URL=postgresql://... bash supabase/tests/concurrency/fr03_last_owner_race.sh
#           (called by scripts/test-db.sh after the SQL tests; needs tests/support/10_helpers.sql)
# =============================================================================
set -euo pipefail

: "${DB_URL:?DB_URL must point at the test database}"
PSQL=(psql -X -q -tA -v ON_ERROR_STOP=1 "$DB_URL")

IFS='|' read -r RESTAURANT_ID OWNER_1 OWNER_2 \
  <<<"$("${PSQL[@]}" -c "select gen_random_uuid(), gen_random_uuid(), gen_random_uuid()")"
HOLD_LOCK_SECONDS=3                                # how long session A keeps its transaction open
START_GAP_SECONDS=1                                # B starts this long after A
MIN_WAIT_MS=900                                    # B must have waited about START_GAP..HOLD for the lock

out_a="$(mktemp)"; out_b="$(mktemp)"

fail() { echo "   FAIL: $*" >&2; exit 1; }
pass() { echo "   PASS: $*"; }

cleanup() {
  # The restaurant first: deleting the account of a last owner is refused.
  "${PSQL[@]}" -c "delete from public.restaurants where id = '$RESTAURANT_ID'" \
               -c "delete from auth.users where id in ('$OWNER_1', '$OWNER_2')" >/dev/null
  rm -f "$out_a" "$out_b"
}
trap cleanup EXIT

"${PSQL[@]}" -c "insert into auth.users (id, email, aud, role) values
                   ('$OWNER_1', 'race-$OWNER_1@example.test', 'authenticated', 'authenticated'),
                   ('$OWNER_2', 'race-$OWNER_2@example.test', 'authenticated', 'authenticated')" \
             -c "insert into public.restaurants (id, name) values ('$RESTAURANT_ID', 'Owner Race')" \
             -c "insert into public.memberships (restaurant_id, user_id, role) values
                   ('$RESTAURANT_ID', '$OWNER_1', 'owner'), ('$RESTAURANT_ID', '$OWNER_2', 'owner')" >/dev/null

# Session A: owner 1 removes owner 2 and keeps the transaction open.
psql -X -q -tA -v ON_ERROR_STOP=1 "$DB_URL" >"$out_a" 2>&1 <<SQL &
begin;
select tests.login_as('$OWNER_1');
delete from public.memberships where restaurant_id = '$RESTAURANT_ID' and user_id = '$OWNER_2' returning 'removed';
select pg_sleep($HOLD_LOCK_SECONDS);
commit;
SQL
pid_a=$!

sleep "$START_GAP_SECONDS"

# Session B: owner 2 (still an owner as far as this session can see) removes owner 1.
start_ms=$(date +%s%3N)
set +e
psql -X -q -tA -v ON_ERROR_STOP=1 "$DB_URL" >"$out_b" 2>&1 <<SQL
\set VERBOSITY verbose
begin;
select tests.login_as('$OWNER_2');
delete from public.memberships where restaurant_id = '$RESTAURANT_ID' and user_id = '$OWNER_1' returning 'removed';
commit;
SQL
status_b=$?
set -e
waited_ms=$(( $(date +%s%3N) - start_ms ))

wait "$pid_a" || { cat "$out_a" >&2; fail "FR-03 the first removal should have succeeded"; }
grep -q '^removed$' "$out_a" || { cat "$out_a" >&2; fail "FR-03 the first removal changed nothing"; }
pass "FR-03 the first removal succeeds (one owner is left)"

[[ $status_b -ne 0 ]] || { cat "$out_b" >&2; fail "FR-03 the second removal must not succeed"; }
grep -q 'PT422: a restaurant must keep at least one owner' "$out_b" \
  || { cat "$out_b" >&2; fail "FR-03 the second removal failed, but not with the last-owner refusal"; }
pass "FR-03 the second removal is refused (PT422)"

(( waited_ms >= MIN_WAIT_MS )) || fail "FR-03 the second removal returned after ${waited_ms} ms: it did not wait, so the two did not overlap"
pass "FR-03 the second removal waited ${waited_ms} ms (the two really overlapped)"

left="$("${PSQL[@]}" -c "select string_agg(user_id::text, ',') from public.memberships
                          where restaurant_id = '$RESTAURANT_ID' and role = 'owner'")"
[[ "$left" == "$OWNER_1" ]] || fail "FR-03 expected owner 1 to remain, got '$left'"
pass "FR-03 the restaurant still has exactly one owner"
