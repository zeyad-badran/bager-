/**
 * React hook of the notification area: joins the server's push state, the browser's permission and the customer's taps
 * into one view (decided by notification-view.ts), and registers the service worker.
 *
 * Module:   claims
 * Serves:   FR-12, FR-09, AT-07, AT-08 · ADR-0007 §6 (permission only after a tap) · slice 06b item 6
 * Protects: permission is requested only inside `turnOn`, which only a button calls. Loading the page registers the worker
 *           (no question to the customer) and nothing more, and not even that when `push.configured` is false.
 */
"use client";

import { useCallback, useEffect, useState, useSyncExternalStore } from "react";
import type { Locale } from "../../shared";
import {
  decideNotificationEnvironment,
  decideNotificationView,
  isWaitingForReady,
  readNotificationFacts,
  type NotificationActivity,
  type NotificationEnvironment,
} from "../notification-view";
import type { CustomerOrderPageBody } from "../order-with-push";
import { browserPushDeps, registerWorker, turnOffNotifications, turnOnNotifications } from "../push-client";

/** The permission can change in the browser's settings while the page is in the background. */
function subscribeToEnvironment(onChange: () => void): () => void {
  document.addEventListener("visibilitychange", onChange);
  window.addEventListener("focus", onChange);
  return () => {
    document.removeEventListener("visibilitychange", onChange);
    window.removeEventListener("focus", onChange);
  };
}
const readEnvironment = (): NotificationEnvironment => decideNotificationEnvironment(readNotificationFacts(window));
const unknownOnServer = (): null => null;

async function hasBrowserSubscription(): Promise<boolean> {
  const registration = await registerWorker();
  return (await registration.pushManager.getSubscription()) !== null;
}

export function useNotifications(order: CustomerOrderPageBody, locale: Locale) {
  const { push, status } = order;
  const environment = useSyncExternalStore<NotificationEnvironment | null>(subscribeToEnvironment, readEnvironment, unknownOnServer);
  const [activity, setActivity] = useState<NotificationActivity>("idle");
  const [failedAction, setFailedAction] = useState<"on" | "off">("on");
  const [isTurningOff, setIsTurningOff] = useState(false);
  /** What this page knows before the server's next answer does (null: nothing newer than the server). */
  const [localSubscribed, setLocalSubscribed] = useState<boolean | null>(null);
  if (localSubscribed !== null && localSubscribed === push.subscribed) setLocalSubscribed(null); // the server caught up
  const isSubscribed = localSubscribed ?? push.subscribed;

  const canReceive = push.configured && (environment === "default" || environment === "granted");
  const needsWorker = canReceive && isWaitingForReady(status);
  const isSavedOnServer = push.subscribed;
  useEffect(() => {
    if (!needsWorker) return;
    let isActive = true;
    hasBrowserSubscription()
      .then((exists) => {
        // The browser dropped its subscription (for example its site data was cleared): offer the button again.
        if (isActive && isSavedOnServer && !exists) setLocalSubscribed(false);
      })
      .catch(() => undefined); // turning on registers again and reports a failure then
    return () => {
      isActive = false;
    };
  }, [needsWorker, isSavedOnServer]);

  const turnOn = useCallback(async () => {
    if (!push.configured) return;
    setActivity("asking");
    const result = await turnOnNotifications(browserPushDeps(), { vapidPublicKey: push.vapidPublicKey, locale });
    if (result === "subscribed") setLocalSubscribed(true);
    if (result === "failed") setFailedAction("on");
    setActivity(result === "failed" ? "failed" : "idle");
  }, [push, locale]);

  const turnOff = useCallback(async () => {
    setIsTurningOff(true);
    const isOff = await turnOffNotifications(browserPushDeps());
    if (isOff) setLocalSubscribed(false);
    else setFailedAction("off");
    setActivity(isOff ? "idle" : "failed");
    setIsTurningOff(false);
  }, []);

  /** Best effort before "Stop following on this phone": afterwards the session cookie is gone. */
  const stopBeforeLeaving = useCallback(async () => {
    if (canReceive && isSubscribed) await turnOffNotifications(browserPushDeps());
  }, [canReceive, isSubscribed]);

  return {
    view: decideNotificationView({ isConfigured: push.configured, isSubscribed, status, environment, activity }),
    isBusy: activity === "asking" || isTurningOff,
    turnOn,
    turnOff,
    retry: failedAction === "on" ? turnOn : turnOff,
    stopBeforeLeaving,
  };
}
