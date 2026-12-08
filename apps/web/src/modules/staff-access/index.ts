/**
 * Public API of the `staff-access` module: who the staff member is, which branches they may open, sign-in/out.
 *
 * Module:   staff-access
 * Serves:   FR-02, FR-03, AT-02, AT-11, FR-18 · slice 04 · FR-11 (queue board), FR-06, FR-10, AT-09 slice 05
 * Rule:     other code imports from here, never from files inside it. Customer code never imports this module
 *           (scripts/check-module-boundaries.mjs, rule USER-CLIENT).
 */
export { getBoardActionRoutes, getBoardRoutes, getBoardService, getStaffContext } from "./runtime";
export { boardAccess, type BoardAccess } from "./board-access";
export { findAccessibleBranch, type AccessibleBranch, type StaffContext } from "./staff-context";
export { STAFF_PATHS, STAFF_UNAUTHORIZED_BODY, decideStaffRoute, type StaffRouteDecision } from "./staff-route-rule";
export { refreshStaffSession } from "./supabase-user-client";
// UI
export { SignInForm } from "./components/SignInForm";
export { BranchPicker, roleLabel } from "./components/BranchPicker";
export { StaffMessage, StaffShell } from "./components/StaffShell";
export { BoardHeader } from "./components/BoardHeader";
export { QueueBoard } from "./components/QueueBoard";
