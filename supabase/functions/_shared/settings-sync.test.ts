/**
 * Drift guard: the few settings that must also exist as SQL constants or in the web app stay identical.
 *
 * Module:   notifications (supabase/functions/_shared)
 * Serves:   FR-12, AT-11 (SSRF allowlist), AT-07 (sweep interval) · docs/code-style.md §3 (one source of numbers)
 *           · slice 06a items 1.1, 1.5, 2, 3
 * Protects: the table check (migration 20261210100000), the pg_cron schedule (migrations 20261210100600 and
 *           20261210100700), the idle sweep interval (migration 20261210100700), the
 *           customer routes (CUSTOMER_SETTINGS.pushHostAllowlist) and PUSH_SETTINGS never disagree.
 */
import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { CUSTOMER_SETTINGS } from "../../../apps/web/src/modules/claims/settings.ts";
import { PUSH_SETTINGS } from "./settings.ts";

const migrations = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../migrations");
const read = (name: string) => readFileSync(path.join(migrations, name), "utf8");

describe("FR-12 settings stay in sync across SQL, the Edge Function and the web app", () => {
  it("AT-11 the table's endpoint check lists exactly PUSH_SETTINGS.allowedPushHosts", () => {
    const sql = read("20261210100000_create_push_subscriptions.sql");
    const check = /push_subscriptions_endpoint_allowed check \(\s*private\.is_push_endpoint_allowed\(endpoint,\s*array\[([^\]]+)\]/.exec(sql);
    expect(check).not.toBeNull();
    const hosts = [...(check?.[1] ?? "").matchAll(/'([^']+)'/g)].map((m) => m[1]);
    expect(hosts).toEqual([...PUSH_SETTINGS.allowedPushHosts]);
  });

  it("AT-11 the customer routes validate against the same allowlist", () => {
    expect([...CUSTOMER_SETTINGS.pushHostAllowlist]).toEqual([...PUSH_SETTINGS.allowedPushHosts]);
  });

  it("AT-07 the pg_cron sweep runs at PUSH_SETTINGS.sweepIntervalSeconds", () => {
    const sql = read("20261210100600_create_dispatch_trigger_and_sweep.sql");
    const schedule = /cron\.schedule\('dispatch-notifications-sweep', '(\d+) seconds'/.exec(sql);
    expect(Number(schedule?.[1])).toBe(PUSH_SETTINGS.sweepIntervalSeconds);
  });

  it("AT-07 the rescheduled sweep keeps PUSH_SETTINGS.sweepIntervalSeconds and calls the checked entry point", () => {
    const sql = read("20261210100700_sweep_only_when_work_is_due.sql");
    const schedule = /cron\.schedule\('dispatch-notifications-sweep', '(\d+) seconds',\s*'select private\.run_notification_sweep\(\)'\)/.exec(sql);
    expect(Number(schedule?.[1])).toBe(PUSH_SETTINGS.sweepIntervalSeconds);
  });

  it("FR-12 the idle sweep interval default equals PUSH_SETTINGS.idleSweepIntervalSeconds", () => {
    const sql = read("20261210100700_sweep_only_when_work_is_due.sql");
    const idle = /idle_call_interval\s+interval\s+not null default interval '(\d+) seconds'/.exec(sql);
    expect(Number(idle?.[1])).toBe(PUSH_SETTINGS.idleSweepIntervalSeconds);
  });
});
