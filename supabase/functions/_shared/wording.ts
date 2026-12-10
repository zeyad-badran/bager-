/**
 * Notification text per locale (English and Arabic).
 *
 * Module:   notifications (supabase/functions/_shared, pure TypeScript)
 * Serves:   FR-12, FR-18 (English and Arabic) · ADR-0007 §4 (say "ready"; never promise ring, buzz, vibration or alarm;
 *           never claim "delivered" or "seen") · slice 06a item 2 (payload)
 * Protects: the wording rule is scanned by message.test.ts. The Arabic text is a candidate for review by a native
 *           speaker, like the rest of the app's Arabic (docs/manual-test-notifications.md).
 */

/** Locales a subscription can carry (push_subscriptions_locale_valid). */
export type NotificationLocale = "en" | "ar";

interface Wording {
  readonly title: string;
  readonly body: (ticketNumber: string) => string;
}

/** The READY notification in each locale. The ticket number is the customer's own (from the encrypted payload only). */
export const NOTIFICATION_WORDING: Readonly<Record<NotificationLocale, Wording>> = Object.freeze({
  en: { title: "Your order is ready", body: (ticket: string) => `Order ${ticket} is ready for pickup` },
  ar: { title: "طلبك جاهز", body: (ticket: string) => `الطلب ${ticket} جاهز للاستلام` },
});
