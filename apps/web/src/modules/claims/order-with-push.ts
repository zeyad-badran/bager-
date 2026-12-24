/**
 * The status read plus the push state: one answer shared by GET /api/customer/order and the first paint of /order.
 *
 * Module:   claims
 * Serves:   FR-13, FR-12, AT-07 (a push problem never hides the order), AT-08 · slice 06a item 3, slice 06b item 6
 */
import type { ClaimService, CustomerOrderBody } from "./claim-service";
import { logFailure } from "./customer-http";
import { withPushEtag, type PushService, type PushState } from "./push-service";

/** What the page receives: the order, and whether this phone can be or is notified. */
export type CustomerOrderPageBody = CustomerOrderBody & { readonly push: PushState };

const PUSH_OFF: PushState = Object.freeze({ configured: false, subscribed: false });

/**
 * The caller's order with its push state and one ETag over both, or null when the session does not resolve. When only
 * the push state cannot be read, the order is still returned, as if notifications were not configured.
 */
export async function readOrderWithPush(
  claims: Pick<ClaimService, "readOrder">,
  push: Pick<PushService, "state">,
  token: string | null,
): Promise<{ body: CustomerOrderPageBody; etag: string } | null> {
  const order = await claims.readOrder(token);
  if (order === null) return null;
  const pushState = await push.state(token).catch((error: unknown) => {
    logFailure("order-push-state", error);
    return PUSH_OFF;
  });
  return { body: { ...order.body, push: pushState }, etag: withPushEtag(order.etag, pushState) };
}
