/**
 * Tests for the customer push service: the push state the status page reads, subscribe and unsubscribe.
 *
 * Module:   claims
 * Serves:   FR-12, FR-09 (push is per phone), AT-08, AT-11 · ADR-0006 (only hashes reach the database)
 *           · slice 06a item 3
 */
import { randomBytes } from "node:crypto";
import { describe, expect, it } from "vitest";
import { createPushService, readVapidPublicKey, withPushEtag, type PushRepository } from "./push-service";
import { CUSTOMER_SETTINGS } from "./settings";
import { createClaimHasher, createRandomToken } from "./tokens";

const hasher = createClaimHasher(randomBytes(32));
const TOKEN = createRandomToken();
const VAPID = `B${"v".repeat(86)}`;
const INPUT = { endpoint: "https://fcm.googleapis.com/fcm/send/a", p256dh: `B${"x".repeat(86)}`, auth: "a".repeat(22), locale: "en" as const };

function fakeRepository(answers: { save?: boolean; remove?: boolean; has?: boolean } = {}) {
  const calls: { method: string; args: unknown[] }[] = [];
  const repository: PushRepository = {
    async savePushSubscription(...args) {
      calls.push({ method: "save", args });
      return answers.save ?? true;
    },
    async removePushSubscription(...args) {
      calls.push({ method: "remove", args });
      return answers.remove ?? true;
    },
    async hasPushSubscription(...args) {
      calls.push({ method: "has", args });
      return answers.has ?? false;
    },
  };
  return { repository, calls };
}

describe("FR-12 push state for the status page", () => {
  it("not configured (no VAPID public key): configured false, no key, nothing asked of the database", async () => {
    const { repository, calls } = fakeRepository();
    const service = createPushService({ repository, hasher, settings: CUSTOMER_SETTINGS, vapidPublicKey: null });
    expect(await service.state(TOKEN)).toEqual({ configured: false, subscribed: false });
    expect(calls).toEqual([]);
  });

  it("configured: the public key and whether this phone is subscribed", async () => {
    const { repository, calls } = fakeRepository({ has: true });
    const service = createPushService({ repository, hasher, settings: CUSTOMER_SETTINGS, vapidPublicKey: VAPID });
    expect(await service.state(TOKEN)).toEqual({ configured: true, vapidPublicKey: VAPID, subscribed: true });
    expect(calls).toEqual([{ method: "has", args: [hasher.hashSessionToken(TOKEN)] }]);
  });

  it("a malformed token is simply not subscribed (no database call)", async () => {
    const { repository, calls } = fakeRepository({ has: true });
    const service = createPushService({ repository, hasher, settings: CUSTOMER_SETTINGS, vapidPublicKey: VAPID });
    expect((await service.state("bad")).subscribed).toBe(false);
    expect(calls).toEqual([]);
  });

  it("the ETag changes when the push state changes, so a 304 never hides it", () => {
    const etag = '"2-preparing-0"';
    expect(withPushEtag(etag, { configured: false, subscribed: false })).toBe('"2-preparing-0-p00"');
    expect(withPushEtag(etag, { configured: true, vapidPublicKey: VAPID, subscribed: false })).toBe('"2-preparing-0-p10"');
    expect(withPushEtag(etag, { configured: true, vapidPublicKey: VAPID, subscribed: true })).toBe('"2-preparing-0-p11"');
  });
});

describe("FR-12 subscribe and unsubscribe", () => {
  it("subscribe passes only the token HASH, the subscription and the allowlist setting", async () => {
    const { repository, calls } = fakeRepository();
    const service = createPushService({ repository, hasher, settings: CUSTOMER_SETTINGS, vapidPublicKey: VAPID });
    expect(await service.subscribe(TOKEN, INPUT)).toBe(true);
    expect(calls).toEqual([
      { method: "save", args: [hasher.hashSessionToken(TOKEN), INPUT, CUSTOMER_SETTINGS.pushHostAllowlist] },
    ]);
    expect(JSON.stringify(calls)).not.toContain(TOKEN);
  });

  it("a refused save (no session, ended, closed order) is false; a malformed token never reaches the database", async () => {
    const refused = fakeRepository({ save: false });
    const service = createPushService({ repository: refused.repository, hasher, settings: CUSTOMER_SETTINGS, vapidPublicKey: VAPID });
    expect(await service.subscribe(TOKEN, INPUT)).toBe(false);
    expect(await service.subscribe("bad", INPUT)).toBe(false);
    expect(refused.calls).toHaveLength(1);
  });

  it("subscribing is refused while push is not configured", async () => {
    const { repository, calls } = fakeRepository();
    const service = createPushService({ repository, hasher, settings: CUSTOMER_SETTINGS, vapidPublicKey: null });
    expect(await service.subscribe(TOKEN, INPUT)).toBe(false);
    expect(calls).toEqual([]);
  });

  it("AT-08 unsubscribe works even when push is not configured (cleanup is always allowed)", async () => {
    const { repository, calls } = fakeRepository();
    const service = createPushService({ repository, hasher, settings: CUSTOMER_SETTINGS, vapidPublicKey: null });
    expect(await service.unsubscribe(TOKEN)).toBe(true);
    expect(calls).toEqual([{ method: "remove", args: [hasher.hashSessionToken(TOKEN)] }]);
    expect(await service.unsubscribe(null)).toBe(false);
  });
});

describe("FR-12 VAPID public key from the environment", () => {
  it("accepts a well-formed public key (base64url of a 65-byte point)", () => {
    expect(readVapidPublicKey({ VAPID_PUBLIC_KEY: VAPID })).toBe(VAPID);
  });

  it("treats a missing or malformed key as 'not configured'", () => {
    expect(readVapidPublicKey({})).toBeNull();
    expect(readVapidPublicKey({ VAPID_PUBLIC_KEY: "" })).toBeNull();
    expect(readVapidPublicKey({ VAPID_PUBLIC_KEY: "not-a-key" })).toBeNull();
  });

  it("never reads a private key", () => {
    expect(readVapidPublicKey({ VAPID_PRIVATE_KEY: VAPID })).toBeNull();
  });
});
