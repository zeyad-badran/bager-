/**
 * Public API of the `claims` module: customer claim, signed session, status read and devices.
 *
 * Module:   claims
 * Serves:   FR-07, FR-08, FR-09, FR-13, AT-03, AT-04, AT-08 · ADR-0006, ADR-0007 · slice 03
 * Rule:     other modules and app routes import from here (`@/modules/claims`), never from files inside it.
 *           SECURITY: the Supabase client and the service-role key never leave supabase-claims-repository.ts.
 */
export { CUSTOMER_SETTINGS, type CustomerSettings } from "./settings";
export {
  normalizeTicketNumber,
  type BranchIdentity,
  type ClaimAnswer,
  type ClaimService,
  type CustomerDeviceView,
  type CustomerOrderBody,
} from "./claim-service";
export { DEVICE_COOKIE, SESSION_COOKIE, type CustomerRoutes } from "./customer-routes";
export { getClaimService, getCustomerRoutes } from "./runtime";
