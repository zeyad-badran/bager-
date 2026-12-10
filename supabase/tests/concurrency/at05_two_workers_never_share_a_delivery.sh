#!/usr/bin/env bash
# =============================================================================
# AT-05 / AT-07 (worker safety): two dispatcher runs claim deliveries at the same moment, over TWO
# database connections. They never get the same delivery (FOR UPDATE SKIP LOCKED), and the second
# one does not wait for the first: it skips the locked rows and takes the others.
#
# Serves:   AT-05, AT-07, FR-12 · blueprint §7.4 ("workers are safe to run twice") · ADR-0004
# How the overlap is forced (no timing luck):
#   worker A  begin -> claim_notification_batch(limit 2) -> holds its transaction 3 s -> commit
#   worker B  starts 1 s later -> claim_notification_batch(limit 10) -> commit
#   B must return the remaining 3 deliveries (5 in total), none of A's, and in well under A's hold time.
# Fixture:  a committed READY order in Alpha Downtown with 5 subscribed phones; removed at the end.
# Usage:    DB_URL=postgresql://... bash supabase/tests/concurrency/at05_two_workers_never_share_a_delivery.sh
# =============================================================================
set -euo pipefail

: "${DB_URL:?DB_URL must point at the test database}"
PSQL=(psql -X -q -tA -v ON_ERROR_STOP=1 "$DB_URL")

ORDER_ID="$("${PSQL[@]}" -c "select gen_random_uuid()")"
TICKET="W$(date +%s%N | tail -c 7)"
RESTAURANT="10000000-0000-4000-8000-000000000001"
BRANCH="20000000-0000-4000-8000-000000000001"
PHONES=5
A_LIMIT=2
HOLD_SECONDS=3
START_GAP_SECONDS=1
MAX_B_MS=1500   # B must not wait for A's 3 s hold

fail() { echo "   FAIL: $*" >&2; exit 1; }
pass() { echo "   PASS: $*"; }

cleanup() {
  "${PSQL[@]}" -c "delete from public.outbox_events where order_id = '$ORDER_ID'" \
               -c "delete from public.orders where id = '$ORDER_ID'" >/dev/null
}
trap cleanup EXIT

# Fixture: an open order, five phones that claim and subscribe, then READY (all committed).
"${PSQL[@]}" >/dev/null <<SQL
insert into public.orders (id, restaurant_id, branch_id, ticket_number, status, version)
values ('$ORDER_ID', '$RESTAURANT', '$BRANCH', '$TICKET', 'preparing', 2);
begin;
select tests.login_as_service_role();
select tests.claim('$BRANCH', '$TICKET', '$ORDER_ID-tok-' || i, '$ORDER_ID-dev-' || i, '$ORDER_ID-ip-' || i)
  from generate_series(1, $PHONES) i;
select tests.subscribe('$ORDER_ID-tok-' || i) from generate_series(1, $PHONES) i;
commit;
begin;
select tests.login_as('00000000-0000-4000-8000-000000000004');
select public.transition_order('$ORDER_ID', 2, 'ready');
commit;
SQL

out_a="$(mktemp)"; out_b="$(mktemp)"

# Fan the event out first (one ordinary batch), committed, then put its deliveries back in the queue,
# so both workers race only for the five queued deliveries.
"${PSQL[@]}" >/dev/null <<SQL
begin;
select tests.login_as_service_role();
select count(*) from public.claim_notification_batch(20, 60, 6, 600);
commit;
update public.notification_deliveries set status = 'queued', attempts = 0, lease_until = null
 where order_id = '$ORDER_ID';
SQL

psql -X -q -tA -v ON_ERROR_STOP=1 "$DB_URL" >"$out_a" 2>&1 <<SQL &
begin;
select tests.login_as_service_role();
select delivery_id from public.claim_notification_batch($A_LIMIT, 60, 6, 600) where order_id = '$ORDER_ID';
select pg_sleep($HOLD_SECONDS);
commit;
SQL
pid_a=$!

sleep "$START_GAP_SECONDS"
start_ms=$(date +%s%3N)
psql -X -q -tA -v ON_ERROR_STOP=1 "$DB_URL" >"$out_b" 2>&1 <<SQL
begin;
select tests.login_as_service_role();
select delivery_id from public.claim_notification_batch(10, 60, 6, 600) where order_id = '$ORDER_ID';
commit;
SQL
b_ms=$(( $(date +%s%3N) - start_ms ))
wait "$pid_a" || { cat "$out_a" >&2; fail "worker A failed"; }

ids_a="$(grep -E '^[0-9a-f-]{36}$' "$out_a" | sort)"
ids_b="$(grep -E '^[0-9a-f-]{36}$' "$out_b" | sort)"
count_a=$(grep -c . <<<"$ids_a" || true)
count_b=$(grep -c . <<<"$ids_b" || true)
shared=$(comm -12 <(echo "$ids_a") <(echo "$ids_b") | grep -c . || true)

[[ $count_a -eq $A_LIMIT ]] || { cat "$out_a" >&2; fail "AT-05 worker A should claim $A_LIMIT deliveries, got $count_a"; }
[[ $count_b -eq $((PHONES - A_LIMIT)) ]] || { cat "$out_b" >&2; fail "AT-05 worker B should claim $((PHONES - A_LIMIT)), got $count_b"; }
pass "AT-05 worker A claimed $count_a and worker B claimed $count_b of the $PHONES deliveries"
[[ $shared -eq 0 ]] || fail "AT-05 $shared delivery(ies) were claimed by both workers"
pass "AT-05 no delivery was claimed by both workers (FOR UPDATE SKIP LOCKED)"
(( b_ms < MAX_B_MS )) || fail "AT-05 worker B took ${b_ms} ms: it waited for A's locks instead of skipping them"
pass "AT-05 worker B did not wait for worker A (${b_ms} ms while A held its rows ${HOLD_SECONDS} s)"

attempts="$("${PSQL[@]}" -c "select string_agg(distinct status || ':' || attempts, ',') from public.notification_deliveries
                             where order_id = '$ORDER_ID'")"
[[ "$attempts" == "sending:1" ]] || fail "AT-05 every delivery should be sending with attempt 1, got '$attempts'"
pass "AT-05 every delivery was claimed exactly once (sending, attempt 1)"

rm -f "$out_a" "$out_b"
