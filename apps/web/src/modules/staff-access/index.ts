/**
 * Public API of the `staff-access` module: who the staff member is, which branches they may open, sign-in/out.
 *
 * Module:   staff-access
 * Serves:   FR-02, FR-03, AT-02, AT-11, FR-18 · slice 04
 * Rule:     other code imports from here, never from files inside it. Customer code never imports this module
 *           (scripts/check-module-boundaries.mjs, rule USER-CLIENT).
 */
export { getStaffContext } from "./runtime";
export { findAccessibleBranch, type AccessibleBranch, type StaffContext } from "./staff-context";
export { STAFF_PATHS, STAFF_UNAUTHORIZED_BODY, decideStaffRoute, type StaffRouteDecision } from "./staff-route-rule";
export { refreshStaffSession } from "./supabase-user-client";
// UI
export { SignInForm } from "./components/SignInForm";
export { BranchPicker, roleLabel } from "./components/BranchPicker";
export { StaffMessage, StaffShell } from "./components/StaffShell";
