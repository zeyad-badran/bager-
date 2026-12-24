/**
 * Turning notifications on and off in the browser: permission, service worker, push subscription, and telling our server.
 *
 * Module:   claims
 * Serves:   FR-12, FR-09 (per phone), AT-07 (failures are calm), AT-08 · ADR-0007 §6 (ask only after a tap) · slice 06b item 6
 * Protects: `turnOnNotifications` asks for permission before anything else, because browsers accept the question only
 *           inside the customer's tap. Nothing here logs the endpoint or the subscription keys.
 */
import type { Locale } from "../shared";

const SUBSCRIBE_PATH = "/api/customer/push/subscribe";
const UNSUBSCRIBE_PATH = "/api/customer/push/unsubscribe";
const WORKER_URL = "/sw.js";
/** First try plus one retry (slice 06b item 6: "retry once, then a calm message"). */
const MAX_ATTEMPTS = 2;
/** A worker that never becomes ready must not leave the page on "turning on". */
const WORKER_READY_TIMEOUT_MS = 10_000;
const BASE64_GROUP = 4;

/** The parts of the browser's PushSubscription used here. */
export interface PushClientSubscription {
  readonly options: { readonly applicationServerKey: ArrayBuffer | null };
  toJSON(): unknown;
  unsubscribe(): Promise<boolean>;
}

/** The parts of ServiceWorkerRegistration used here. */
export interface PushRegistration {
  readonly pushManager: {
    getSubscription(): Promise<PushClientSubscription | null>;
    subscribe(options: { userVisibleOnly: true; applicationServerKey: Uint8Array<ArrayBuffer> }): Promise<PushClientSubscription>;
  };
}

/** Browser and network pieces, injected so the flow is tested without a browser. */
export interface PushClientDeps {
  requestPermission(): Promise<NotificationPermission>;
  registration(): Promise<PushRegistration>;
  post(path: string, body: unknown): Promise<{ readonly ok: boolean; readonly status: number }>;
}

export type TurnOnResult = "subscribed" | "not-granted" | "failed";

/** The VAPID public key (base64url) as the bytes pushManager.subscribe() expects. */
export function applicationServerKeyBytes(key: string): Uint8Array<ArrayBuffer> {
  const base64 = key.replace(/-/g, "+").replace(/_/g, "/");
  const padded = base64.padEnd(Math.ceil(base64.length / BASE64_GROUP) * BASE64_GROUP, "=");
  return Uint8Array.from(atob(padded), (character) => character.charCodeAt(0));
}

function hasSameKey(subscription: PushClientSubscription, key: Uint8Array): boolean {
  const current = subscription.options.applicationServerKey;
  if (current === null) return false;
  const bytes = new Uint8Array(current);
  return bytes.length === key.length && bytes.every((byte, index) => byte === key[index]);
}

/** Subscribe this browser and save the subscription for the followed order. Throws on any failure. */
async function subscribeAndSave(deps: PushClientDeps, vapidPublicKey: string, locale: Locale): Promise<void> {
  const { pushManager } = await deps.registration();
  const applicationServerKey = applicationServerKeyBytes(vapidPublicKey);
  let subscription = await pushManager.getSubscription();
  if (subscription !== null && !hasSameKey(subscription, applicationServerKey)) {
    // Made with an older server key: the push service would refuse our messages, and subscribe() would throw.
    await subscription.unsubscribe();
    subscription = null;
  }
  subscription ??= await pushManager.subscribe({ userVisibleOnly: true, applicationServerKey });
  const answer = await deps.post(SUBSCRIBE_PATH, { subscription: subscription.toJSON(), locale });
  if (!answer.ok) throw new Error(`subscribe answered ${answer.status}`);
}

/** FR-12: call this directly from the tap handler. Never throws. */
export async function turnOnNotifications(
  deps: PushClientDeps,
  { vapidPublicKey, locale }: { vapidPublicKey: string; locale: Locale },
): Promise<TurnOnResult> {
  try {
    if ((await deps.requestPermission()) !== "granted") return "not-granted";
  } catch {
    return "failed";
  }
  for (let attempt = 1; attempt <= MAX_ATTEMPTS; attempt += 1) {
    try {
      await subscribeAndSave(deps, vapidPublicKey, locale);
      return "subscribed";
    } catch {
      // try once more; after the last attempt the page shows a calm message (AT-07)
    }
  }
  return "failed";
}

/**
 * FR-09 / AT-08: stop notifications on this phone, on the server and in the browser. Either one is enough to stop them,
 * so this is false only when both failed. Never throws.
 */
export async function turnOffNotifications(deps: PushClientDeps): Promise<boolean> {
  const server = deps.post(UNSUBSCRIBE_PATH, {}).then(
    // 401: the session has already ended, and ending it disabled the subscription.
    (answer) => answer.ok || answer.status === 401,
    () => false,
  );
  const browser = deps
    .registration()
    .then(({ pushManager }) => pushManager.getSubscription())
    .then((subscription) => subscription !== null && subscription.unsubscribe())
    .catch(() => false);
  const [isOffOnServer, isOffInBrowser] = await Promise.all([server, browser]);
  return isOffOnServer || isOffInBrowser;
}

/** Register /sw.js (again: harmless) and wait until it can receive a push. */
export async function registerWorker(): Promise<ServiceWorkerRegistration> {
  await navigator.serviceWorker.register(WORKER_URL, { scope: "/", updateViaCache: "none" });
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<never>((_resolve, reject) => {
    timer = setTimeout(() => reject(new Error("service worker not ready")), WORKER_READY_TIMEOUT_MS);
  });
  try {
    return await Promise.race([navigator.serviceWorker.ready, timeout]);
  } finally {
    clearTimeout(timer);
  }
}

/** The real browser pieces. */
export function browserPushDeps(): PushClientDeps {
  return {
    requestPermission: () => Notification.requestPermission(),
    registration: registerWorker,
    post: (path, body) =>
      fetch(path, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body), cache: "no-store" }),
  };
}
