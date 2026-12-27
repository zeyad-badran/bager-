#!/usr/bin/env bash
# =============================================================================
# FR-06: a founder pauses a restaurant at the same moment as staff add an order, over TWO
# database connections. Whoever takes the restaurant row first wins; the other waits:
#   1. order first  -> the pause waits; the order is kept and stays open; the pause then holds.
#   2. pause first  -> the order waits and is refused (PT423); nothing is written.
# So once founder_pause_restaurant() has returned, no new order can appear any more.
#
# Serves:   FR-01, FR-06 · slice 08a (founder_pause_restaurant, create_manual_order)
# How the race is forced: the first session keeps its transaction open for 3 s, the second starts 1 s later.
# Leaves behind: the fixture's audit rows (audit_logs is append-only by design).
#
# Usage:    DB_URL=postgresql://... bash supabase/tests/concurrency/fr06_pause_meets_new_order.sh
#           (called by scripts/test-db.sh after the SQL tests; needs tests/support/10_helpers.sql)
# =============================================================================
set -euo pipefail

: "${DB_URL:?DB_URL must point at the test database}"
PSQL=(psql -X -q -tA -v ON_ERROR_STOP=1 "$DB_URL")

IFS='|' read -r FOUNDER CASHIER R1 R2 B1 B2 \
  <<<"$("${PSQL[@]}" -c "select gen_random_uuid(), gen_random_uuid(), gen_random_uuid(), gen_random_uuid(), gen_random_uuid(), gen_random_uuid()")"
HOLD_LOCK_SECONDS=3
START_GAP_SECONDS=1
MIN_WAIT_MS=900      # the second session must have waited about START_GAP..HOLD

out_a="$(mktemp)"; out_b="$(mktemp)"
fail() { echo "   FAIL: $*" >&2; cat "$out_a" "$out_b" >&2; exit 1; }
pass() { echo "   PASS: $*"; }

cleanup() {
  "${PSQL[@]}" -c "delete from private.restaurant_pauses where restaurant_id in ('$R1', '$R2')" \
               -c "delete from public.orders where restaurant_id in ('$R1', '$R2')" \
               -c "delete from public.restaurants where id in ('$R1', '$R2')" \
               -c "delete from auth.users where id in ('$FOUNDER', '$CASHIER')" >/dev/null
  rm -f "$out_a" "$out_b"
}
trap cleanup EXIT

"${PSQL[@]}" -c "insert into auth.users (id, email, aud, role) values
                   ('$FOUNDER', 'race-$FOUNDER@example.test', 'authenticated', 'authenticated'),
                   ('$CASHIER', 'race-$CASHIER@example.test', 'authenticated', 'authenticated')" \
             -c "insert into private.platform_admins (user_id) values ('$FOUNDER')" \
             -c "insert into public.restaurants (id, name) values ('$R1', 'Order First'), ('$R2', 'Pause First')" \
             -c "insert into public.branches (id, restaurant_id, name) values ('$B1', '$R1', 'One'), ('$B2', '$R2', 'Two')" \
             -c "insert into public.memberships (restaurant_id, branch_id, user_id, role) values
                   ('$R1', '$B1', '$CASHIER', 'cashier'), ('$R2', '$B2', '$CASHIER', 'cashier')" >/dev/null

# run_as <user> <seconds to keep the transaction open> <statement>
run_as() {
  psql -X -q -tA -v ON_ERROR_STOP=1 "$DB_URL" <<SQL
\set VERBOSITY verbose
begin;
select tests.login_as('$1');
$3;
select pg_sleep($2);
commit;
SQL
}

# race <first user> <first statement> <second user> <second statement>: sets status_b and waited_ms
race() {
  run_as "$1" "$HOLD_LOCK_SECONDS" "$2" >"$out_a" 2>&1 &
  local pid_a=$! start_ms
  sleep "$START_GAP_SECONDS"
  start_ms=$(date +%s%3N)
  status_b=0
  run_as "$3" 0 "$4" >"$out_b" 2>&1 || status_b=$?
  waited_ms=$(( $(date +%s%3N) - start_ms ))
  wait "$pid_a" || fail "FR-06 the first session should have succeeded"
  (( waited_ms >= MIN_WAIT_MS )) || fail "FR-06 the second session returned after ${waited_ms} ms: the two did not overlap"
}

# state <restaurant>: "<number of orders>|<open pauses>"
state() {
  "${PSQL[@]}" -c "select (select count(*) from public.orders where restaurant_id = '$1' and status = 'new'),
                          (select count(*) from private.restaurant_pauses where restaurant_id = '$1' and resumed_at is null)"
}

race "$CASHIER" "select status from public.create_manual_order('$B1', '1')" \
     "$FOUNDER" "select public.founder_pause_restaurant('$R1')"
[[ $status_b -eq 0 && "$(state "$R1")" == "1|1" ]] || fail "FR-06 order first: expected one open order and one pause, got $(state "$R1")"
pass "FR-06 order first: the pause waited ${waited_ms} ms, the order is kept, the restaurant is paused"
if run_as "$CASHIER" 0 "select status from public.create_manual_order('$B1', '2')" >"$out_b" 2>&1; then fail "FR-06 an order after the pause must be refused"; fi
grep -q 'PT423: restaurant is paused' "$out_b" || fail "FR-06 refused, but not as paused"
pass "FR-06 the next order is refused (PT423)"

race "$FOUNDER" "select public.founder_pause_restaurant('$R2')" \
     "$CASHIER" "select status from public.create_manual_order('$B2', '1')"
[[ $status_b -ne 0 ]] && grep -q 'PT423: restaurant is paused' "$out_b" || fail "FR-06 pause first: the order must be refused as paused"
[[ "$(state "$R2")" == "0|1" ]] || fail "FR-06 pause first: expected no order and one pause, got $(state "$R2")"
pass "FR-06 pause first: the order waited ${waited_ms} ms and was refused (PT423); nothing was written"
