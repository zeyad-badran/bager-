/**
 * Status-page presentation helpers: status -> words, icon and tone; clock time in the branch time zone;
 * document title; device labels. PURE, so both the server page and the client component can use them.
 *
 * Module:   claims
 * Serves:   FR-13 (status in words + icon + colour, colour never the only signal; "Ready since" in the branch
 *           time zone and the customer's locale), FR-12 (in-page READY alert title), FR-09 (device labels), FR-18
 *           · blueprint §8.2 (UTC stored, rendered at the edge) · slice 03 item 4
 */
import type { OrderStatus } from "../orders";
import { formatMessage, translate, type Locale, type MessageKey } from "../shared";
import type { CustomerDeviceView } from "./claim-service";

/** Visual family of a status. Each maps to colours with AA contrast in components/OrderStatus.tsx. */
export type StatusTone = "received" | "progress" | "ready" | "done" | "cancelled";
/** lucide-react icon names used by the status card. */
export type StatusIcon = "clock" | "chef-hat" | "circle-check" | "package-check" | "circle-x";

export interface StatusPresentation {
  readonly titleKey: MessageKey;
  readonly detailKey: MessageKey;
  readonly icon: StatusIcon;
  readonly tone: StatusTone;
}

/** One entry per order status (blueprint §5.1). Words + icon + tone: colour is never the only signal. */
export const STATUS_PRESENTATION: Readonly<Record<OrderStatus, StatusPresentation>> = {
  new: { titleKey: "customer.status.new", detailKey: "customer.status.newDetail", icon: "clock", tone: "received" },
  preparing: { titleKey: "customer.status.preparing", detailKey: "customer.status.preparingDetail", icon: "chef-hat", tone: "progress" },
  ready: { titleKey: "customer.status.ready", detailKey: "customer.status.readyDetail", icon: "circle-check", tone: "ready" },
  collected: { titleKey: "customer.status.collected", detailKey: "customer.status.collectedDetail", icon: "package-check", tone: "done" },
  cancelled: { titleKey: "customer.status.cancelled", detailKey: "customer.status.cancelledDetail", icon: "circle-x", tone: "cancelled" },
};

/** Fallback when a branch carries a zone this runtime does not know (the database checks zones on write). */
const FALLBACK_TIME_ZONE = "UTC";

/** "2:32 PM" / "٢:٣٢ م": a UTC instant as wall-clock time in the branch's zone, formatted for the customer's locale. */
export function formatClockTime(isoUtc: string, locale: Locale, timeZone: string): string {
  const options: Intl.DateTimeFormatOptions = { hour: "numeric", minute: "2-digit" };
  const instant = new Date(isoUtc);
  try {
    return new Intl.DateTimeFormat(locale, { ...options, timeZone }).format(instant);
  } catch {
    return new Intl.DateTimeFormat(locale, { ...options, timeZone: FALLBACK_TIME_ZONE }).format(instant);
  }
}

/** The tab title: "Order 42", or "Ready: order 42" so a READY order is visible from another tab. */
export function documentTitle(locale: Locale, status: OrderStatus, ticketNumber: string): string {
  return formatMessage(locale, status === "ready" ? "customer.order.titleReady" : "customer.order.title", { number: ticketNumber });
}

/** "This phone" and "Other phone 1, 2, …" in list order. Labels never contain ids or order numbers. */
export function deviceLabels(
  devices: readonly CustomerDeviceView[],
  locale: Locale,
): { id: string; label: string; isThisDevice: boolean }[] {
  let other = 0;
  return devices.map((device) => {
    if (device.isThisDevice) return { id: device.id, label: translate(locale, "customer.devices.thisPhone"), isThisDevice: true };
    other += 1;
    return { id: device.id, label: formatMessage(locale, "customer.devices.otherPhone", { n: other }), isThisDevice: false };
  });
}
