/**
 * The status read plus the push state and the phones that follow the order: one answer shared by GET /api/customer/order and the first paint of /order.
 *
 * Module:   claims
 * Serves:   FR-13, FR-12, AT-07 (a push problem never hides the order), AT-08, FR-09 (a phone that joins or leaves shows on the open page), AT-04
 *           · ADR-0007 §1 (carried by the existing poll: no second request) · slice 06a item 3, slice 06b item 6
 */
import { createHash } from "node:crypto";
import type { ClaimService, CustomerDeviceView, CustomerOrderBody } from "./claim-service";
import { logFailure } from "./customer-http";
import { withPushEtag, type PushService, type PushState } from "./push-service";

/** What the page receives: the order, whether this phone can be or is notified, and the phones that follow the order. */
export type CustomerOrderPageBody = CustomerOrderBody & {
  readonly push: PushState;
  /** null: could not be read this time (the next poll tries again). */
  readonly devices: readonly CustomerDeviceView[] | null;
};

const PUSH_OFF: PushState = Object.freeze({ configured: false, subscribed: false });
/** Enough of a SHA-256 to tell two device lists of one order apart. */
const DEVICES_TAG_LENGTH = 12;

/** Fold the phones into the ETag, so one joining or leaving is never hidden behind a 304. */
function withDevicesEtag(etag: string, devices: readonly CustomerDeviceView[] | null): string {
  const ids = devices?.map((device) => device.id).join(",") ?? "unread";
  return `${etag.slice(0, -1)}-d${createHash("sha256").update(ids).digest("base64url").slice(0, DEVICES_TAG_LENGTH)}"`;
}

/** The value, or the fallback when it cannot be read (logged by name only). */
function readOr<T>(name: string, read: Promise<T>, fallback: T): Promise<T> {
  return read.catch((error: unknown) => {
    logFailure(name, error);
    return fallback;
  });
}

/**
 * The caller's order with its push state and phones under one ETag, or null when the session does not resolve. When only
 * the push state or the phones cannot be read, the order is still returned: without notifications, or without the list.
 */
export async function readOrderWithPush(
  claims: Pick<ClaimService, "readOrder" | "listDevices">,
  push: Pick<PushService, "state">,
  token: string | null,
): Promise<{ body: CustomerOrderPageBody; etag: string } | null> {
  const order = await claims.readOrder(token);
  if (order === null) return null;
  const [pushState, devices] = await Promise.all([
    readOr("order-push-state", push.state(token), PUSH_OFF),
    readOr("order-devices", claims.listDevices(token), null),
  ]);
  return { body: { ...order.body, push: pushState, devices }, etag: withDevicesEtag(withPushEtag(order.etag, pushState), devices) };
}
