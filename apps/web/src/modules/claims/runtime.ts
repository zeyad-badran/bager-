/**
 * Wiring: builds the claim service and the customer route handlers from server-only env vars, lazily.
 *
 * Module:   claims
 * Serves:   FR-07, FR-08, FR-09, FR-12, FR-13 · slice 03 items 2-4, slice 06a item 3, slice 06b item 6
 * Protects: fails closed. Without a strong CLAIM_SERVER_KEY or the database settings no claim is served:
 *           each customer request answers 503 and nothing is hashed with a weak key. The check runs on the
 *           first request rather than at process start, because `next build` and the database-free
 *           Playwright smoke test start the app without these variables.
 */
import { SYSTEM_CLOCK, createClaimService, type ClaimService } from "./claim-service";
import { createCustomerRoutes, type CustomerRoutes } from "./customer-routes";
import { readOrderWithPush } from "./order-with-push";
import { createPushRoutes, type PushRoutes } from "./push-routes";
import { createPushService, readVapidPublicKey, type PushService } from "./push-service";
import { CUSTOMER_SETTINGS } from "./settings";
import { createSupabaseClaimsRepository } from "./supabase-claims-repository";
import { createClaimHasher, readClaimServerKey, type ClaimHasher } from "./tokens";

let wiring: { hasher: ClaimHasher; repository: ReturnType<typeof createSupabaseClaimsRepository> } | null = null;
let service: ClaimService | null = null;
let pushService: PushService | null = null;
let routes: CustomerRoutes | null = null;
let pushRoutes: PushRoutes | null = null;

/** The hasher and repository shared by the claim and push services (built on first use; throws while misconfigured). */
function getWiring() {
  wiring ??= {
    hasher: createClaimHasher(readClaimServerKey(process.env)),
    repository: createSupabaseClaimsRepository(process.env),
  };
  return wiring;
}

/** The claim service for this server process (built on first use; throws while misconfigured). */
export function getClaimService(): ClaimService {
  service ??= createClaimService({ ...getWiring(), settings: CUSTOMER_SETTINGS, clock: SYSTEM_CLOCK });
  return service;
}

/**
 * The push service (slice 06a). Push is "configured" only when VAPID_PUBLIC_KEY is set and well formed; the private
 * key is never read by the web app.
 */
export function getPushService(): PushService {
  pushService ??= createPushService({ ...getWiring(), settings: CUSTOMER_SETTINGS, vapidPublicKey: readVapidPublicKey(process.env) });
  return pushService;
}

/** Whether this server can send notifications. Needs no database settings, so pages may ask before anything else. */
export function isPushConfigured(): boolean {
  return readVapidPublicKey(process.env) !== null;
}

/** The order and push state behind a session token, for the first paint of /order (same answer as the status route). */
export function readCustomerOrder(token: string | null) {
  return readOrderWithPush(getClaimService(), getPushService(), token);
}

/** The customer route handlers used by the files under app/api/customer. */
export function getCustomerRoutes(): CustomerRoutes {
  routes ??= createCustomerRoutes(getClaimService, CUSTOMER_SETTINGS, getPushService);
  return routes;
}

/** The push route handlers used by the files under app/api/customer/push. */
export function getPushRoutes(): PushRoutes {
  pushRoutes ??= createPushRoutes(getPushService, CUSTOMER_SETTINGS);
  return pushRoutes;
}
