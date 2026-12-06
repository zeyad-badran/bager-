/**
 * Tests for the install-prompt decision: every outcome, detected by feature, never by iOS version.
 *
 * Module:   claims
 * Serves:   FR-12 (notification readiness), AT-08 · ADR-0007 §4 and §6 (iPhone push only from the Home Screen
 *           app; detect by feature: the user agent said iOS 18_7 on an iOS 26.7.3 phone) · slice 03 item 2
 */
import assert from "node:assert/strict";
import { describe, it } from "vitest";
import { decideInstallPrompt, readInstallFacts, type InstallFacts, type InstallWindow } from "./install-prompt";

const androidChrome: InstallFacts = {
  navigatorStandalone: undefined,
  displayModeStandalone: false,
  maxTouchPoints: 5,
  hasPushManager: true,
  notificationPermission: "default",
};
const iphoneSafariTab: InstallFacts = {
  navigatorStandalone: false,
  displayModeStandalone: false,
  maxTouchPoints: 5,
  hasPushManager: false,
  notificationPermission: null,
};
const iphoneHomeScreenApp: InstallFacts = {
  ...iphoneSafariTab,
  navigatorStandalone: true,
  displayModeStandalone: true,
  hasPushManager: true,
  notificationPermission: "default",
};

describe("ADR-0007 §6 install prompt decision", () => {
  it("iPhone or iPad in a Safari tab: show the three install steps", () => {
    assert.equal(decideInstallPrompt(iphoneSafariTab), "show-install-steps");
  });

  it("iPad (reports a desktop platform, but has navigator.standalone and touch): install steps too", () => {
    assert.equal(decideInstallPrompt({ ...iphoneSafariTab, maxTouchPoints: 5 }), "show-install-steps");
  });

  it("the iPhone Home Screen app with push and permission not asked yet: can ask (after a tap)", () => {
    assert.equal(decideInstallPrompt(iphoneHomeScreenApp), "can-ask-permission");
  });

  it("Android: no install step, can ask permission in the browser", () => {
    assert.equal(decideInstallPrompt(androidChrome), "can-ask-permission");
  });

  it("permission already granted: not needed", () => {
    assert.equal(decideInstallPrompt({ ...androidChrome, notificationPermission: "granted" }), "not-needed");
  });

  it("AT-08 permission denied: say so (the page keeps updating while open)", () => {
    assert.equal(decideInstallPrompt({ ...androidChrome, notificationPermission: "denied" }), "permission-denied");
  });

  it("a browser without Push or Notification support: unsupported", () => {
    assert.equal(decideInstallPrompt({ ...androidChrome, hasPushManager: false }), "unsupported");
    assert.equal(decideInstallPrompt({ ...androidChrome, notificationPermission: null }), "unsupported");
  });

  it("macOS Safari (navigator.standalone exists but no touch) is not told to add to Home Screen", () => {
    assert.equal(decideInstallPrompt({ ...androidChrome, navigatorStandalone: false, maxTouchPoints: 0 }), "can-ask-permission");
  });

  it("an installed app on Android/desktop (display-mode standalone) is never told to install", () => {
    assert.notEqual(decideInstallPrompt({ ...androidChrome, displayModeStandalone: true }), "show-install-steps");
  });
});

describe("ADR-0007 §6 facts are read by feature, not by user agent", () => {
  function fakeWindow(overrides: { standalone?: boolean; touch?: number; push?: boolean; permission?: NotificationPermission; displayStandalone?: boolean; userAgent: string }): InstallWindow {
    const navigator: InstallWindow["navigator"] = { maxTouchPoints: overrides.touch ?? 0, userAgent: overrides.userAgent };
    if (overrides.standalone !== undefined) navigator.standalone = overrides.standalone;
    return {
      navigator,
      matchMedia: (query: string) => ({ matches: query === "(display-mode: standalone)" && Boolean(overrides.displayStandalone) }),
      ...(overrides.push ? { PushManager: function PushManager() {} } : {}),
      ...(overrides.permission ? { Notification: { permission: overrides.permission } } : {}),
    };
  }

  it("the same iPhone facts give the same answer whatever iOS version the user agent claims", () => {
    const answers = ["iPhone; CPU iPhone OS 18_7 like Mac OS X", "iPhone; CPU iPhone OS 26_7_3 like Mac OS X", "Mozilla/5.0 (Macintosh)", ""].map(
      (userAgent) => decideInstallPrompt(readInstallFacts(fakeWindow({ standalone: false, touch: 5, userAgent }))),
    );
    assert.deepEqual(new Set(answers), new Set(["show-install-steps"]));
  });

  it("an Android user agent with iPhone-like features is still treated by its features", () => {
    const facts = readInstallFacts(fakeWindow({ standalone: false, touch: 5, userAgent: "Linux; Android 10" }));
    assert.equal(decideInstallPrompt(facts), "show-install-steps");
  });

  it("reads PushManager, Notification.permission and display-mode from the window", () => {
    const facts = readInstallFacts(fakeWindow({ touch: 5, push: true, permission: "denied", displayStandalone: true, userAgent: "x" }));
    assert.deepEqual(facts, {
      navigatorStandalone: undefined,
      displayModeStandalone: true,
      maxTouchPoints: 5,
      hasPushManager: true,
      notificationPermission: "denied",
    });
  });
});
