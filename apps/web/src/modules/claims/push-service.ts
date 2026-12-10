/**
 * Customer push service: the push state the status page reads, subscribe and unsubscribe (rules only).
 *
 * Module:   claims
 * Serves:   FR-12, FR-09 (push is per phone), AT-08 (saying no changes nothing else), AT-11 · ADR-0006 (only the
 *           session token's HMAC reaches the database) · ADR-0004 · slice 06a item 3
 * Protects: the VAPID PUBLIC key is the only push key the web app ever reads (the private key lives only in the Edge
 *           Function's secrets). Push is "configured" only when that public key is set and well formed.
 */
import type { PushSubscriptionInput } from "./push-subscription";
import type { CustomerSettings } from "./settings";
import { isWellFormedToken, type ClaimHasher } from "./tokens";

export type { PushSubscriptionInput } from "./push-subscription";

/** The three push functions of migration 20261210100400. Implementations throw on database errors. */
export interface PushRepository {
  savePushSubscription(tokenHash: Buffer, input: PushSubscriptionInput, allowedHosts: readonly string[]): Promise<boolean>;
  removePushSubscription(tokenHash: Buffer): Promise<boolean>;
  hasPushSubscription(tokenHash: Buffer): Promise<boolean>;
}

/** What GET /api/customer/order returns as `push` (the page decides from it whether to show notification wording). */
export type PushState =
  | { readonly configured: false; readonly subscribed: false }
  | { readonly configured: true; readonly vapidPublicKey: string; readonly subscribed: boolean };

/** base64url of a 65-byte uncompressed P-256 public key (RFC 8292 applicationServerKey). */
const VAPID_PUBLIC_KEY_SHAPE = /^B[A-Za-z0-9_-]{86}$/;
const NOT_CONFIGURED: PushState = Object.freeze({ configured: false, subscribed: false });

/** The VAPID public key from server-only env, or null (push not configured) when missing or malformed. */
export function readVapidPublicKey(env: Readonly<Record<string, string | undefined>>): string | null {
  const key = env.VAPID_PUBLIC_KEY?.trim();
  return key !== undefined && VAPID_PUBLIC_KEY_SHAPE.test(key) ? key : null;
}

/** Fold the push state into the order ETag, so a change of "subscribed" is never hidden behind a 304. */
export function withPushEtag(etag: string, push: PushState): string {
  return `${etag.slice(0, -1)}-p${push.configured ? 1 : 0}${push.subscribed ? 1 : 0}"`;
}

/** Dependencies of the push service. */
export interface PushServiceDependencies {
  readonly repository: PushRepository;
  readonly hasher: ClaimHasher;
  readonly settings: CustomerSettings;
  readonly vapidPublicKey: string | null;
}

/** Build the push service (dependency injection keeps it testable). */
export function createPushService({ repository, hasher, settings, vapidPublicKey }: PushServiceDependencies) {
  const sessionHash = (token: string | null) => (isWellFormedToken(token) ? hasher.hashSessionToken(token) : null);

  return {
    /** true when this server can send notifications (a VAPID public key is configured). */
    isConfigured(): boolean {
      return vapidPublicKey !== null;
    },

    /** FR-12: the `push` part of the status read. No database call when push is not configured. */
    async state(token: string | null): Promise<PushState> {
      if (vapidPublicKey === null) return NOT_CONFIGURED;
      const tokenHash = sessionHash(token);
      const subscribed = tokenHash === null ? false : await repository.hasPushSubscription(tokenHash);
      return { configured: true, vapidPublicKey, subscribed };
    },

    /** FR-12: save this phone's subscription. False, identically, for every refusal (no session, ended, closed order). */
    async subscribe(token: string | null, input: PushSubscriptionInput): Promise<boolean> {
      const tokenHash = sessionHash(token);
      if (vapidPublicKey === null || tokenHash === null) return false;
      return repository.savePushSubscription(tokenHash, input, settings.pushHostAllowlist);
    },

    /** AT-08: turn notifications off on this phone. Allowed even when push is not configured (cleanup). */
    async unsubscribe(token: string | null): Promise<boolean> {
      const tokenHash = sessionHash(token);
      return tokenHash === null ? false : repository.removePushSubscription(tokenHash);
    },
  };
}

export type PushService = ReturnType<typeof createPushService>;
