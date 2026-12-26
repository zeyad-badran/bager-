/**
 * Management service: create the restaurant, add and edit branches, and manage staff, for the signed-in person.
 *
 * Module:   staff-access (manage)
 * Serves:   FR-01, FR-02, FR-03, AT-02, AT-11 · slice 07b ("Server code checks the role, and RLS checks again")
 * Protects: SECURITY: every operation loads the person's own context and checks their role BEFORE the repository is called.
 *           "Not yours" and "does not exist" are the same answer. A write that changed no row (RLS hid it, or it is
 *           gone) is "not found", never a silent success.
 */
import type { StaffRole } from "../../identity";
import type { StaffContext } from "../staff-context";
import type { BranchInput } from "./branch-form";
import { manageAccess, type ManageAccess } from "./manage-access";
import type { AddStaffInput, RoleInput } from "./staff-form";
import { isUuid } from "./uuid";

/** A database refusal; `sqlState` is the code the function, policy or constraint raised. */
export class ManageRepositoryError extends Error {
  constructor(readonly sqlState: string, operation: string) {
    super(`${operation} failed (${sqlState})`);
    this.name = "ManageRepositoryError";
  }
}

export interface ManagedBranch extends BranchInput {
  readonly id: string;
}

export interface StaffMember {
  readonly membershipId: string;
  readonly email: string;
  readonly displayName: string | null;
  readonly role: StaffRole;
  readonly branchId: string | null;
}

export type AddStaffOutcome = "added" | "already_member" | "no_account";

/** Reads and writes under the person's own session (RLS applies). `false` from an update or delete = no row changed. */
export interface ManageRepository {
  canCreateRestaurant(): Promise<boolean>;
  createRestaurant(name: string): Promise<string>;
  listBranches(restaurantId: string): Promise<readonly ManagedBranch[]>;
  createBranch(restaurantId: string, input: BranchInput): Promise<string>;
  updateBranch(restaurantId: string, branchId: string, input: BranchInput): Promise<boolean>;
  listStaff(restaurantId: string): Promise<readonly StaffMember[]>;
  addStaff(restaurantId: string, input: AddStaffInput): Promise<AddStaffOutcome>;
  updateMembership(restaurantId: string, membershipId: string, input: RoleInput): Promise<boolean>;
  deleteMembership(restaurantId: string, membershipId: string): Promise<boolean>;
}

export type RejectionCode = "NOT_ALLOWED" | "INVALID_INPUT" | "LAST_OWNER" | "ALREADY_MEMBER";

export type ManageResult<T> =
  | { readonly kind: "ok"; readonly value: T }
  | { readonly kind: "signed-out" }
  | { readonly kind: "not-found" }
  | { readonly kind: "rejected"; readonly code: RejectionCode };

const NOT_FOUND = { kind: "not-found" } as const;
const NOT_ALLOWED = { kind: "rejected", code: "NOT_ALLOWED" } as const;

/** SQLSTATEs that are a business answer. Anything else is an outage or a bug and is thrown. */
const REJECTIONS: Readonly<Record<string, RejectionCode>> = {
  "42501": "NOT_ALLOWED", // role refused by a function or policy; for create_restaurant: no open invitation
  "22023": "INVALID_INPUT", // unknown time zone
  "23514": "INVALID_INPUT", // a check constraint (name length, locale format)
  "23503": "INVALID_INPUT", // the branch was deleted meanwhile
  "23505": "ALREADY_MEMBER", // memberships_*_unique: this person already has a role in that place
  PT422: "LAST_OWNER", // private.guard_last_owner (migration 20261226100300)
};

async function attempt<T>(work: () => Promise<T>): Promise<ManageResult<T>> {
  try {
    return { kind: "ok", value: await work() };
  } catch (error) {
    const code = error instanceof ManageRepositoryError ? REJECTIONS[error.sqlState] : undefined;
    if (code === undefined) throw error;
    return { kind: "rejected", code };
  }
}

/** An update or delete that touched no row is "not found". */
async function attemptChange(work: () => Promise<boolean>): Promise<ManageResult<true>> {
  const result = await attempt(work);
  if (result.kind !== "ok") return result;
  return result.value ? { kind: "ok", value: true } : NOT_FOUND;
}

export interface ManageDependencies {
  readonly getContext: () => Promise<StaffContext | null>;
  readonly getRepository: () => Promise<ManageRepository>;
}

export function createManageService({ getContext, getRepository }: ManageDependencies) {
  /** Load the person's access to `restaurantId`, then run `work`. */
  async function withAccess<T>(restaurantId: string, work: (access: ManageAccess, repository: ManageRepository) => Promise<ManageResult<T>>): Promise<ManageResult<T>> {
    const context = await getContext();
    if (context === null) return { kind: "signed-out" };
    const access = manageAccess(context, restaurantId);
    return access === null ? NOT_FOUND : work(access, await getRepository());
  }

  const hasBranch = (access: ManageAccess, branchId: string | null) => branchId === null || access.branches.some((b) => b.id === branchId);

  return {
    /** FR-01: uses up the caller's invitation. No role to check yet: create_restaurant() decides by the invitation. */
    async createRestaurant(name: string): Promise<ManageResult<string>> {
      if ((await getContext()) === null) return { kind: "signed-out" };
      const repository = await getRepository();
      return attempt(() => repository.createRestaurant(name));
    },

    createBranch(restaurantId: string, input: BranchInput) {
      return withAccess(restaurantId, async (access, repository) => {
        if (!access.canAddBranch) return NOT_ALLOWED;
        return attempt(async () => ({ branchId: await repository.createBranch(restaurantId, input), isFirst: access.branches.length === 0 }));
      });
    },

    updateBranch(restaurantId: string, branchId: string, input: BranchInput) {
      return withAccess(restaurantId, async (access, repository) => {
        if (!hasBranch(access, branchId)) return NOT_FOUND;
        return attemptChange(() => repository.updateBranch(restaurantId, branchId, input));
      });
    },

    listStaff(restaurantId: string) {
      return withAccess(restaurantId, (_access, repository) => attempt(() => repository.listStaff(restaurantId)));
    },

    addStaff(restaurantId: string, input: AddStaffInput) {
      return withAccess(restaurantId, async (access, repository) => {
        if (!access.canManageStaff) return NOT_ALLOWED;
        if (!hasBranch(access, input.branchId)) return NOT_FOUND;
        return attempt(() => repository.addStaff(restaurantId, input));
      });
    },

    changeStaff(restaurantId: string, membershipId: string, input: RoleInput) {
      return withAccess(restaurantId, async (access, repository) => {
        if (!access.canManageStaff) return NOT_ALLOWED;
        if (!isUuid(membershipId) || !hasBranch(access, input.branchId)) return NOT_FOUND;
        return attemptChange(() => repository.updateMembership(restaurantId, membershipId, input));
      });
    },

    removeStaff(restaurantId: string, membershipId: string) {
      return withAccess(restaurantId, async (access, repository) => {
        if (!access.canManageStaff) return NOT_ALLOWED;
        if (!isUuid(membershipId)) return NOT_FOUND;
        return attemptChange(() => repository.deleteMembership(restaurantId, membershipId));
      });
    },
  };
}

export type ManageService = ReturnType<typeof createManageService>;
