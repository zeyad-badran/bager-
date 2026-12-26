/**
 * Public API of the `staff-access` module: who the staff member is, which branches they may open, sign-in/out.
 *
 * Module:   staff-access
 * Serves:   FR-02, FR-03, AT-02, AT-11, FR-18 · slice 04 · FR-11 (queue board), FR-06, FR-10, AT-09 slice 05
 *           · FR-01, FR-07 restaurant setup and management screens, slice 07b (manage/)
 * Rule:     other code imports from here, never from files inside it. Customer code never imports this module
 *           (scripts/check-module-boundaries.mjs, rule USER-CLIENT).
 */
export { getBoardActionRoutes, getBoardRoutes, getBoardService, getManageRepository, getManageService, getStaffContext } from "./runtime";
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
// Restaurant setup and management (slice 07b)
export { manageAccess, manageableRestaurants, type ManageAccess } from "./manage/manage-access";
export { MANAGE_PATHS } from "./manage/manage-paths";
export { DEFAULT_TIME_ZONE, timeZoneGroups } from "./manage/branch-form";
export { branchEntryUrl, readPublicBaseUrl } from "./manage/public-base-url";
export { CreateRestaurantForm } from "./manage/components/CreateRestaurantForm";
export { BranchForm } from "./manage/components/BranchForm";
export { BranchList } from "./manage/components/BranchList";
export { ManageHeader } from "./manage/components/ManageHeader";
export { NextSteps } from "./manage/components/NextSteps";
export { PasswordForm } from "./manage/components/PasswordForm";
export { PrintButton } from "./manage/components/PrintButton";
export { QrSheet } from "./manage/components/QrSheet";
export { StaffPanel } from "./manage/components/StaffPanel";
export { ACTION_LINK } from "./manage/components/styles";
