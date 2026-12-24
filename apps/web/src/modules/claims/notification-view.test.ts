/**
 * Tests for the notification area's state: every state of slice 06b, from browser facts and the server's answer.
 *
 * Module:   claims
 * Serves:   FR-12, FR-13 (the page keeps working), AT-07, AT-08 · ADR-0007 §4 and §6 (iPhone only from the Home Screen
 *           app, detect by feature, ask only after a tap) · slice 06b items 6 and 7
 */
import { describe, expect, it } from "vitest";
import type { PushState } from "./push-service";
import {
  decideNotificationEnvironment,
  decideNotificationView,
  readNotificationFacts,
  saysKeepPageOpen,
  type NotificationFacts,
  type NotificationViewInput,
} from "./notification-view";

const ANDROID: NotificationFacts = {
  navigatorStandalone: undefined,
  displayModeStandalone: false,
  maxTouchPoints: 5,
  hasPushManager: true,
  notificationPermission: "default",
  hasServiceWorker: true,
};
const IPHONE_TAB: NotificationFacts = { ...ANDROID, navigatorStandalone: false, hasPushManager: false, notificationPermission: null };
const IPHONE_APP: NotificationFacts = { ...ANDROID, navigatorStandalone: true, displayModeStandalone: true };

const ON: PushState = { configured: true, vapidPublicKey: `B${"v".repeat(86)}`, subscribed: false };
const OFF: PushState = { configured: false, subscribed: false };
const BASE: NotificationViewInput = { isConfigured: ON.configured, isSubscribed: false, status: "preparing", environment: "default", activity: "idle" };

describe("AT-08 notification environment, decided by feature", () => {
  it.each([
    ["Android browser, not asked yet", ANDROID, "default"],
    ["Android browser, allowed", { ...ANDROID, notificationPermission: "granted" }, "granted"],
    ["Android browser, blocked", { ...ANDROID, notificationPermission: "denied" }, "denied"],
    ["iPhone Safari tab", IPHONE_TAB, "iphone-needs-home-screen"],
    ["iPhone Home Screen app", IPHONE_APP, "default"],
    ["iPhone Home Screen app on an iOS without web push", { ...IPHONE_APP, hasPushManager: false, notificationPermission: null }, "unsupported"],
    ["no service worker (private mode, in-app browser)", { ...ANDROID, hasServiceWorker: false }, "unsupported"],
    ["no PushManager", { ...ANDROID, hasPushManager: false }, "unsupported"],
    ["no Notification API", { ...ANDROID, notificationPermission: null }, "unsupported"],
  ] as const)("%s", (_label, facts, expected) => {
    expect(decideNotificationEnvironment(facts)).toBe(expected);
  });

  it("reads the service worker fact from the window along with the install facts", () => {
    const win = {
      navigator: { maxTouchPoints: 5, serviceWorker: {} },
      matchMedia: () => ({ matches: false }),
      PushManager: function PushManager() {},
      Notification: { permission: "default" as const },
    };
    expect(readNotificationFacts(win)).toEqual(ANDROID);
    expect(readNotificationFacts({ ...win, navigator: { maxTouchPoints: 5 } }).hasServiceWorker).toBe(false);
  });
});

describe("FR-12 / AT-08 notification area state", () => {
  it("is hidden when the server does not send notifications, whatever the browser says", () => {
    for (const environment of ["default", "granted", "denied", "unsupported", "iphone-needs-home-screen"] as const) {
      expect(decideNotificationView({ ...BASE, isConfigured: OFF.configured, environment })).toBe("hidden");
    }
  });

  it("is hidden until the browser facts are known (server render)", () => {
    expect(decideNotificationView({ ...BASE, environment: null })).toBe("hidden");
  });

  it("is offered only while the customer still waits: READY and closed orders have nothing left to announce", () => {
    expect(decideNotificationView({ ...BASE, status: "new" })).toBe("can-ask");
    expect(decideNotificationView({ ...BASE, status: "preparing" })).toBe("can-ask");
    for (const status of ["ready", "collected", "cancelled"] as const) {
      expect(decideNotificationView({ ...BASE, status })).toBe("hidden");
    }
  });

  it.each([
    ["can-ask before the customer taps", {}, "can-ask"],
    ["can-ask when permission was given for an earlier order but this order has no subscription", { environment: "granted" }, "can-ask"],
    ["asking while the phone asks and the page subscribes", { activity: "asking" }, "asking"],
    ["subscribed only when the permission AND the server say so", { environment: "granted", isSubscribed: true }, "subscribed"],
    ["can-ask when the permission was reset after subscribing", { environment: "default", isSubscribed: true }, "can-ask"],
    ["denied (AT-08), even if the server still has a subscription", { environment: "denied", isSubscribed: true }, "denied"],
    ["error after the retry failed too", { environment: "granted", activity: "failed" }, "error"],
    ["unsupported", { environment: "unsupported" }, "unsupported"],
    ["iPhone Safari tab: install first", { environment: "iphone-needs-home-screen" }, "iphone-needs-home-screen"],
  ] as const)("%s", (_label, change, expected) => {
    expect(decideNotificationView({ ...BASE, ...change })).toBe(expected);
  });

  it("AT-07 / AT-08 the 'keep this page open' line stays unless the state's own text already covers it", () => {
    for (const view of ["hidden", "can-ask", "asking", "iphone-needs-home-screen"] as const) expect(saysKeepPageOpen(view), view).toBe(false);
    for (const view of ["subscribed", "denied", "unsupported", "error"] as const) expect(saysKeepPageOpen(view), view).toBe(true);
  });
});
