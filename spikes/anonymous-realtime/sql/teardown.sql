-- Purpose:   Removes the LOCAL-ONLY anonymous-realtime spike objects from a local Supabase stack. Not a migration.
-- Serves:    FR-13 (evidence only) · undo of sql/setup.sql
-- Depends on: sql/setup.sql having been applied (safe to run if it was not).
-- Not included: nothing outside the spike schema and its one realtime.messages policy is touched.
-- Rollback:  re-run sql/setup.sql.

drop policy if exists spike_customer_receives_own_order on realtime.messages;
drop schema if exists spike_realtime cascade;
