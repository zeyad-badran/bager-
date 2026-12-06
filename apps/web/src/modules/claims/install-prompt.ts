/**
 * Install-prompt decision: should the page show iPhone install steps, offer notifications, or nothing?
 * PURE: the browser facts are read by `readInstallFacts` and decided by `decideInstallPrompt`.
 *
 * Module:   claims
 * Serves:   FR-12 (notification readiness), AT-08 · ADR-0007 §4 (iPhone Web Push works only from the Home
 *           Screen app; Android needs no install), §6 (install prompt rules) · slice 03 item 2
 * Protects: detection by FEATURE, never by iOS version: the user agent said iOS 18_7 on an iOS 26.7.3 phone.
 *           The user agent is not read at all.
 */

/** What the page should offer. */
export type InstallPromptDecision =
  | "not-needed" //         notifications already allowed
  | "show-install-steps" // iPhone/iPad in a Safari tab: add to Home Screen first (push works only there)
  | "can-ask-permission" // push available; ask only after the customer taps a button (ADR-0007 §6)
  | "permission-denied" //  the customer said no: the page keeps updating while open (AT-08)
  | "unsupported"; //       no Push API here

/** The browser facts the decision needs. */
export interface InstallFacts {
  /** `navigator.standalone`: exists only in Safari on iPhone/iPad (and macOS, where there is no touch). */
  readonly navigatorStandalone: boolean | undefined;
  /** `matchMedia("(display-mode: standalone)")`: the page runs as an installed app. */
  readonly displayModeStandalone: boolean;
  readonly maxTouchPoints: number;
  readonly hasPushManager: boolean;
  /** `Notification.permission`, or null when the Notification API does not exist (iPhone Safari tab). */
  readonly notificationPermission: NotificationPermission | null;
}

/** The parts of `window` that readInstallFacts looks at (structural, so tests can pass a fake). */
export interface InstallWindow {
  readonly navigator: { standalone?: boolean; maxTouchPoints: number; userAgent?: string };
  readonly matchMedia: (query: string) => { matches: boolean };
  readonly PushManager?: unknown;
  readonly Notification?: { permission: NotificationPermission };
}

/** Read the facts from a browser window. Never reads the user agent. */
export function readInstallFacts(win: InstallWindow): InstallFacts {
  return {
    navigatorStandalone: "standalone" in win.navigator ? win.navigator.standalone : undefined,
    displayModeStandalone: win.matchMedia("(display-mode: standalone)").matches,
    maxTouchPoints: win.navigator.maxTouchPoints,
    hasPushManager: win.PushManager !== undefined,
    notificationPermission: win.Notification?.permission ?? null,
  };
}

/**
 * Decide what to offer (ADR-0007 §6). An iPhone/iPad is recognised by `navigator.standalone` existing
 * together with touch; it is "installed" when standalone is true or display-mode is standalone.
 */
export function decideInstallPrompt(facts: InstallFacts): InstallPromptDecision {
  const isAppleTouchDevice = facts.navigatorStandalone !== undefined && facts.maxTouchPoints > 0;
  const isInstalled = facts.navigatorStandalone === true || facts.displayModeStandalone;
  if (isAppleTouchDevice && !isInstalled) return "show-install-steps";
  if (!facts.hasPushManager || facts.notificationPermission === null) return "unsupported";
  if (facts.notificationPermission === "granted") return "not-needed";
  if (facts.notificationPermission === "denied") return "permission-denied";
  return "can-ask-permission";
}
