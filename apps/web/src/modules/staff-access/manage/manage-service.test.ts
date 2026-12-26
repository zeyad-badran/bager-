/**
 * The management service: server-side role checks before any write, and what each database refusal means.
 *
 * Module:   staff-access (manage)
 * Serves:   FR-01, FR-02, FR-03, AT-02, AT-11 · slice 07b ("Server code checks the role, and RLS checks again")
 */
import assert from "node:assert/strict";
import { describe, it } from "vitest";
import type { StaffRole } from "../../identity";
import type { StaffContext } from "../staff-context";
import type { BranchInput } from "./branch-form";
import { ManageRepositoryError, createManageService, type ManageRepository } from "./manage-service";

const R = "10000000-0000-4000-8000-000000000001";
const OTHER = "10000000-0000-4000-8000-000000000002";
const B1 = "20000000-0000-4000-8000-000000000001";
const B2 = "20000000-0000-4000-8000-000000000002";
const M1 = "40000000-0000-4000-8000-000000000001";
const INPUT: BranchInput = { name: "New", displayName: null, timeZone: "Asia/Amman", locale: "en", isActive: true };

function contextFor(role: StaffRole | null, branchId: string | null = null): StaffContext {
  const memberships = role === null ? [] : [{ restaurantId: R, branchId, role, restaurantName: "Alpha" }];
  const branches = [B1, B2].filter((id) => role !== null && (branchId === null || branchId === id));
  return {
    user: { id: "u", email: "u@example.test" }, displayName: "U", preferredLocale: null, memberships,
    branches: branches.map((id) => ({ id, restaurantId: R, name: id, isActive: true, timeZone: "UTC", restaurantName: "Alpha", roles: role ? [role] : [] })),
  };
}

/** A repository that records every call; `fail` makes writes raise that SQLSTATE, `hit` is what updates report. */
function setup(context: StaffContext | null, options: { fail?: string; hit?: boolean } = {}) {
  const calls: string[] = [];
  const write = async <T>(name: string, value: T): Promise<T> => {
    calls.push(name);
    if (options.fail) throw new ManageRepositoryError(options.fail, name);
    return value;
  };
  const hit = options.hit ?? true;
  const repository: ManageRepository = {
    canCreateRestaurant: async () => true,
    createRestaurant: () => write("createRestaurant", R),
    listBranches: async () => [],
    createBranch: () => write("createBranch", "new-branch"),
    updateBranch: () => write("updateBranch", hit),
    listStaff: () => write("listStaff", []),
    addStaff: () => write("addStaff", "added" as const),
    updateMembership: () => write("updateMembership", hit),
    deleteMembership: () => write("deleteMembership", hit),
  };
  return { calls, service: createManageService({ getContext: async () => context, getRepository: async () => repository }) };
}

describe("AT-11 the role is checked in server code before any write", () => {
  const writes = (service: ReturnType<typeof setup>["service"], restaurantId = R) => [
    service.createBranch(restaurantId, INPUT),
    service.updateBranch(restaurantId, B1, INPUT),
    service.addStaff(restaurantId, { email: "x@example.test", role: "cashier", branchId: B1 }),
    service.changeStaff(restaurantId, M1, { role: "cashier", branchId: B1 }),
    service.removeStaff(restaurantId, M1),
    service.listStaff(restaurantId),
  ];

  it("signed out: nothing is called", async () => {
    const { calls, service } = setup(null);
    for (const result of await Promise.all(writes(service))) assert.equal(result.kind, "signed-out");
    assert.equal((await service.createRestaurant("X")).kind, "signed-out");
    assert.deepEqual(calls, []);
  });

  it("cashier, kitchen, auditor and stranger, and an owner aiming at another restaurant: not found, nothing is called", async () => {
    for (const role of ["cashier", "kitchen", "auditor", null] as const) {
      const { calls, service } = setup(contextFor(role));
      for (const result of await Promise.all(writes(service))) assert.equal(result.kind, "not-found", String(role));
      assert.deepEqual(calls, []);
    }
    const owner = setup(contextFor("owner"));
    for (const result of await Promise.all(writes(owner.service, OTHER))) assert.equal(result.kind, "not-found");
    assert.deepEqual(owner.calls, []);
  });

  it("manager: reads the staff list and edits branches, but every staff change is refused before the database", async () => {
    const { calls, service } = setup(contextFor("manager"));
    const refused = { kind: "rejected", code: "NOT_ALLOWED" };
    assert.deepEqual(await service.addStaff(R, { email: "x@example.test", role: "cashier", branchId: B1 }), refused);
    assert.deepEqual(await service.changeStaff(R, M1, { role: "owner", branchId: null }), refused);
    assert.deepEqual(await service.removeStaff(R, M1), refused);
    assert.deepEqual(calls, []);
    assert.equal((await service.listStaff(R)).kind, "ok");
    assert.equal((await service.updateBranch(R, B2, INPUT)).kind, "ok");
  });

  it("branch manager: only their own branch, and no new ones", async () => {
    const { calls, service } = setup(contextFor("manager", B1));
    assert.equal((await service.updateBranch(R, B2, INPUT)).kind, "not-found");
    assert.deepEqual(await service.createBranch(R, INPUT), { kind: "rejected", code: "NOT_ALLOWED" });
    assert.deepEqual(calls, []);
    assert.equal((await service.updateBranch(R, B1, INPUT)).kind, "ok");
  });

  it("a branch that is not this restaurant's is refused for a role, and a malformed membership id is not found", async () => {
    const { calls, service } = setup(contextFor("owner"));
    assert.equal((await service.addStaff(R, { email: "x@example.test", role: "cashier", branchId: "20000000-0000-4000-8000-0000000000ff" })).kind, "not-found");
    assert.equal((await service.removeStaff(R, "1 or 1=1")).kind, "not-found");
    assert.deepEqual(calls, []);
  });
});

describe("FR-01, FR-03 what the database answers", () => {
  it("RLS changed no row: not found, never a silent success", async () => {
    const { service } = setup(contextFor("owner"), { hit: false });
    assert.equal((await service.updateBranch(R, B1, INPUT)).kind, "not-found");
    assert.equal((await service.changeStaff(R, M1, { role: "cashier", branchId: B1 })).kind, "not-found");
    assert.equal((await service.removeStaff(R, M1)).kind, "not-found");
  });

  it("PT422 on a membership is the last owner; 23505 is a role the person already has there", async () => {
    const last = setup(contextFor("owner"), { fail: "PT422" }).service;
    assert.deepEqual(await last.removeStaff(R, M1), { kind: "rejected", code: "LAST_OWNER" });
    assert.deepEqual(await last.changeStaff(R, M1, { role: "manager", branchId: null }), { kind: "rejected", code: "LAST_OWNER" });
    const twice = setup(contextFor("owner"), { fail: "23505" }).service;
    assert.deepEqual(await twice.changeStaff(R, M1, { role: "cashier", branchId: B1 }), { kind: "rejected", code: "ALREADY_MEMBER" });
  });

  it("42501 is 'not allowed', input codes are 'invalid', anything else is an outage and is thrown", async () => {
    assert.deepEqual(await setup(contextFor(null), { fail: "42501" }).service.createRestaurant("X"), { kind: "rejected", code: "NOT_ALLOWED" });
    assert.deepEqual(await setup(contextFor(null), { fail: "23514" }).service.createRestaurant("X"), { kind: "rejected", code: "INVALID_INPUT" });
    assert.deepEqual(await setup(contextFor("owner"), { fail: "22023" }).service.createBranch(R, INPUT), { kind: "rejected", code: "INVALID_INPUT" });
    await assert.rejects(setup(contextFor("owner"), { fail: "57014" }).service.createBranch(R, INPUT), ManageRepositoryError);
  });

  it("says whether a new branch is the restaurant's first (the next steps are shown then)", async () => {
    const empty: StaffContext = { ...contextFor("owner"), branches: [] };
    assert.deepEqual(await setup(empty).service.createBranch(R, INPUT), { kind: "ok", value: { branchId: "new-branch", isFirst: true } });
    assert.deepEqual(await setup(contextFor("owner")).service.createBranch(R, INPUT), { kind: "ok", value: { branchId: "new-branch", isFirst: false } });
  });
});
