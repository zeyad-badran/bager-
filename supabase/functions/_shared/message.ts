/**
 * Builds the READY push message: encrypted payload content, Topic (= tag), TTL and urgency.
 *
 * Module:   notifications (supabase/functions/_shared, pure TypeScript: Web Crypto only)
 * Serves:   FR-12, FR-18, AT-05 (a duplicate send collapses into one notification on the phone), AT-07
 *           · RFC 8030 §5.2-5.4 (TTL, Urgency, Topic) · ADR-0004 · slice 06a item 2 (payload)
 * Protects: the payload holds only what the notification shows (title, body, tag, url, ticket number): no customer
 *           data exists to include. The Topic is a hash, so the push service never sees the order id.
 */
import type { PushSettings, PushUrgency } from "./settings.ts";
import { NOTIFICATION_WORDING, type NotificationLocale } from "./wording.ts";

/** Web Push allows 4096 bytes of ciphertext; encryption adds about 100 bytes, so the plaintext stays well under. */
export const MAX_PAYLOAD_BYTES = 3_000;
/** Where a tap on the notification leads (the customer status page). */
const ORDER_PAGE_PATH = "/order";
/** 18 bytes = 24 base64url characters: within RFC 8030's 32-character Topic limit. */
const TOPIC_BYTES = 18;
const MS_PER_SECOND = 1_000;

/** What the sender needs besides the subscription keys. */
export interface NotificationMessage {
  readonly payload: string;
  readonly topic: string;
  readonly ttlSeconds: number;
  readonly urgency: PushUrgency;
}

/** The delivery facts the message is built from. */
export interface ReadyMessageInput {
  readonly orderId: string;
  readonly ticketNumber: string;
  readonly locale: NotificationLocale;
}

function base64Url(bytes: Uint8Array): string {
  let binary = "";
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

/**
 * AT-05: the same order always gives the same Topic, so the push service replaces an undelivered duplicate and the
 * phone shows one notification (the same value is the notification `tag`).
 */
export async function topicForOrder(orderId: string): Promise<string> {
  const digest = new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(`order-ready:${orderId}`)));
  return base64Url(digest.slice(0, TOPIC_BYTES));
}

/**
 * The READY message for one delivery.
 * @throws Error when the payload would exceed MAX_PAYLOAD_BYTES (impossible with a valid ticket number).
 */
export async function buildReadyMessage(input: ReadyMessageInput, settings: PushSettings): Promise<NotificationMessage> {
  const topic = await topicForOrder(input.orderId);
  const wording = NOTIFICATION_WORDING[input.locale];
  const payload = JSON.stringify({
    tag: topic,
    title: wording.title,
    body: wording.body(input.ticketNumber),
    url: ORDER_PAGE_PATH,
    orderRef: input.ticketNumber,
  });
  if (new TextEncoder().encode(payload).length > MAX_PAYLOAD_BYTES) throw new Error("notification payload too large");
  return { payload, topic, ttlSeconds: Math.round(settings.pushTtlMs / MS_PER_SECOND), urgency: settings.urgency };
}
