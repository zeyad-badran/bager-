/**
 * Notification area decision: what the status page says about notifications, from the server's push state, the browser's
 * facts and what the customer just did. PURE: no browser calls, so every state has a unit test.
 *
 * Module:   claims
 * Serves:   FR-12, FR-13, AT-07 (a failure is calm), AT-08 (saying no) · ADR-0007 §4 (iPhone only from the Home Screen app),
 *           §6 (ask only after a tap) · slice 06b item 6
 * Protects: nothing about notifications appears unless the server can send them (`push.configured`). Devices are told
 *           apart by feature (install-prompt.ts), never by user agent.
 */
import type { CustomerOrderBody } from "./claim-service";
import { decideInstallPrompt, readInstallFacts, type InstallFacts, type InstallWindow } from "./install-prompt";

/** What this browser allows right now. */
export type NotificationEnvironment = "unsupported" | "iphone-needs-home-screen" | "default" | "granted" | "denied";

/** What the page is doing after a tap. */
export type NotificationActivity = "idle" | "asking" | "failed";

/** The states of slice 06b item 6, plus "hidden" (no notification area at all). */
export type NotificationView =
  | "hidden"
  | "unsupported"
  | "iphone-needs-home-screen"
  | "can-ask"
  | "asking"
  | "subscribed"
  | "denied"
  | "error";

export interface NotificationFacts extends InstallFacts {
  readonly hasServiceWorker: boolean;
}

/** The parts of `window` that readNotificationFacts looks at. */
export interface NotificationWindow extends InstallWindow {
  readonly navigator: InstallWindow["navigator"] & { readonly serviceWorker?: unknown };
}

/** Read the facts from a browser window. */
export function readNotificationFacts(win: NotificationWindow): NotificationFacts {
  return { ...readInstallFacts(win), hasServiceWorker: win.navigator.serviceWorker !== undefined };
}

/** Which environment this is. The iPhone Safari tab comes first: it has no Push API, but installing helps. */
export function decideNotificationEnvironment(facts: NotificationFacts): NotificationEnvironment {
  const install = decideInstallPrompt(facts);
  if (install === "show-install-steps") return "iphone-needs-home-screen";
  if (install === "unsupported" || !facts.hasServiceWorker) return "unsupported";
  if (install === "permission-denied") return "denied";
  return install === "not-needed" ? "granted" : "default";
}

export interface NotificationViewInput {
  /** `push.configured`: this server can send notifications. */
  readonly isConfigured: boolean;
  /** This phone has a live subscription for this order. */
  readonly isSubscribed: boolean;
  readonly status: CustomerOrderBody["status"];
  /** null while rendering on the server, where the browser facts are unknown. */
  readonly environment: NotificationEnvironment | null;
  readonly activity: NotificationActivity;
}

/** Only an order that is not READY yet has a notification left to wait for. */
export function isWaitingForReady(status: CustomerOrderBody["status"]): boolean {
  return status === "new" || status === "preparing";
}

/** The state of the notification area. */
export function decideNotificationView({ isConfigured, isSubscribed, status, environment, activity }: NotificationViewInput): NotificationView {
  if (!isConfigured || environment === null || !isWaitingForReady(status)) return "hidden";
  // The browser's own answer wins over the server's: a blocked phone shows nothing, whatever was saved before.
  if (environment === "unsupported" || environment === "iphone-needs-home-screen" || environment === "denied") return environment;
  if (activity === "asking") return "asking";
  if (activity === "failed") return "error";
  return environment === "granted" && isSubscribed ? "subscribed" : "can-ask";
}

/** True when the state's own text already covers "keep this page open", so the page does not say it twice. */
export function saysKeepPageOpen(view: NotificationView): boolean {
  return view === "subscribed" || view === "denied" || view === "unsupported" || view === "error";
}
