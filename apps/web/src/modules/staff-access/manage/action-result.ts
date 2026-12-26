/**
 * Turn a management service answer into what the form shows.
 *
 * Module:   staff-access (manage)
 * Serves:   FR-01, FR-02, FR-03, AT-11 · slice 07b
 * Protects: an outage becomes the general error and one log line (error class only); it is never shown as success or as
 *           "no access".
 */
import type { MessageKey } from "../../shared";
import { logFailure } from "../staff-http";
import { formError, type FormState } from "./form-result";
import type { ManageResult, RejectionCode } from "./manage-service";

const REJECTION_KEYS: Readonly<Record<RejectionCode, MessageKey>> = {
  NOT_ALLOWED: "staff.manage.error.notAllowed",
  INVALID_INPUT: "staff.manage.error.invalid",
  LAST_OWNER: "staff.manage.error.lastOwner",
  ALREADY_MEMBER: "staff.manage.error.alreadyMember",
};

export type ActionOutcome<T> = { readonly kind: "ok"; readonly value: T } | { readonly kind: "signed-out" } | { readonly kind: "failed"; readonly state: FormState };

/** Run a service call. The caller redirects on "signed-out" (redirect() throws, so it must stay outside this catch). */
export async function outcomeOf<T>(operation: string, work: () => Promise<ManageResult<T>>): Promise<ActionOutcome<T>> {
  let result: ManageResult<T>;
  try {
    result = await work();
  } catch (error) {
    logFailure(operation, error);
    return { kind: "failed", state: formError("common.error") };
  }
  if (result.kind === "ok" || result.kind === "signed-out") return result;
  return { kind: "failed", state: formError(result.kind === "not-found" ? "staff.manage.error.gone" : REJECTION_KEYS[result.code]) };
}
