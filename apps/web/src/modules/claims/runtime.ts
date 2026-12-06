/**
 * Wiring: builds the claim service and the customer route handlers from server-only env vars, lazily.
 *
 * Module:   claims
 * Serves:   FR-07, FR-08, FR-09, FR-13 · slice 03 items 2-4
 * Protects: fails closed. Without a strong CLAIM_SERVER_KEY or the database settings no claim is served:
 *           each customer request answers 503 and nothing is hashed with a weak key. The check runs on the
 *           first request rather than at process start, because `next build` and the database-free
 *           Playwright smoke test start the app without these variables.
 */
import { SYSTEM_CLOCK, createClaimService, type ClaimService } from "./claim-service";
import { createCustomerRoutes, type CustomerRoutes } from "./customer-routes";
import { CUSTOMER_SETTINGS } from "./settings";
import { createSupabaseClaimsRepository } from "./supabase-claims-repository";
import { createClaimHasher, readClaimServerKey } from "./tokens";

let service: ClaimService | null = null;
let routes: CustomerRoutes | null = null;

/** The claim service for this server process (built on first use; throws while misconfigured). */
export function getClaimService(): ClaimService {
  service ??= createClaimService({
    hasher: createClaimHasher(readClaimServerKey(process.env)),
    repository: createSupabaseClaimsRepository(process.env),
    settings: CUSTOMER_SETTINGS,
    clock: SYSTEM_CLOCK,
  });
  return service;
}

/** The customer route handlers used by the files under app/api/customer. */
export function getCustomerRoutes(): CustomerRoutes {
  routes ??= createCustomerRoutes(getClaimService, CUSTOMER_SETTINGS);
  return routes;
}
