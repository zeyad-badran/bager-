/**
 * Tests for turning notifications on and off in the browser, with fake browser and server pieces.
 *
 * Module:   claims
 * Serves:   FR-12, FR-09 (per phone), AT-07 (a failure is calm), AT-08 (saying no) · ADR-0007 §6 (ask only after a tap)
 *           · slice 06b items 6 and 7
 */
import { describe, expect, it } from "vitest";
import { applicationServerKeyBytes, turnOffNotifications, turnOnNotifications, type PushClientDeps, type PushRegistration } from "./push-client";

const KEY = `B${"A".repeat(86)}`;
const OTHER_KEY = `B${"Q".repeat(86)}`;
const JSON_SUBSCRIPTION = { endpoint: "https://fcm.googleapis.com/fcm/send/x", keys: { p256dh: KEY, auth: "a".repeat(22) } };

interface FakeOptions {
  permission?: NotificationPermission;
  /** HTTP answers of the subscribe/unsubscribe route, in order; "offline" rejects. The last one repeats. */
  answers?: (number | "offline")[];
  /** How many times pushManager.subscribe() fails before it works. */
  subscribeFailures?: number;
  existingKey?: string | null;
}

function fakeBrowser({ permission = "granted", answers = [200], subscribeFailures = 0, existingKey = null }: FakeOptions = {}) {
  const log: string[] = [];
  const posts: { path: string; body: unknown }[] = [];
  let failuresLeft = subscribeFailures;
  let current: ReturnType<typeof subscription> | null = existingKey === null ? null : subscription(existingKey);
  function subscription(key: string) {
    return {
      options: { applicationServerKey: applicationServerKeyBytes(key).buffer },
      toJSON: () => JSON_SUBSCRIPTION,
      unsubscribe: async () => {
        log.push("browser-unsubscribe");
        current = null;
        return true;
      },
    };
  }
  const registration: PushRegistration = {
    pushManager: {
      getSubscription: async () => current,
      subscribe: async (options) => {
        log.push(`browser-subscribe visible=${options.userVisibleOnly}`);
        if (failuresLeft > 0) {
          failuresLeft -= 1;
          throw new Error("push service error");
        }
        current = subscription(KEY);
        return current;
      },
    },
  };
  const deps: PushClientDeps = {
    requestPermission: async () => {
      log.push("ask");
      return permission;
    },
    registration: async () => {
      log.push("worker");
      return registration;
    },
    post: async (path, body) => {
      const answer = answers[Math.min(posts.length, answers.length - 1)]!;
      posts.push({ path, body });
      if (answer === "offline") throw new TypeError("Failed to fetch");
      return { ok: answer === 200, status: answer };
    },
  };
  return { deps, log, posts, current: () => current };
}

describe("FR-12 turn notifications on (after the customer's tap)", () => {
  it("asks for permission FIRST (browsers require the tap), then subscribes and saves with the page's language", async () => {
    const { deps, log, posts } = fakeBrowser();
    expect(await turnOnNotifications(deps, { vapidPublicKey: KEY, locale: "ar" })).toBe("subscribed");
    expect(log).toEqual(["ask", "worker", "browser-subscribe visible=true"]);
    expect(posts).toEqual([{ path: "/api/customer/push/subscribe", body: { subscription: JSON_SUBSCRIPTION, locale: "ar" } }]);
  });

  it.each(["denied", "default"] as const)("AT-08 the answer '%s' subscribes nothing and tells the server nothing", async (permission) => {
    const { deps, log, posts } = fakeBrowser({ permission });
    expect(await turnOnNotifications(deps, { vapidPublicKey: KEY, locale: "en" })).toBe("not-granted");
    expect(log).toEqual(["ask"]);
    expect(posts).toEqual([]);
  });

  it("retries once after a failure, without asking the customer again", async () => {
    const network = fakeBrowser({ answers: ["offline", 200] });
    expect(await turnOnNotifications(network.deps, { vapidPublicKey: KEY, locale: "en" })).toBe("subscribed");
    expect(network.posts).toHaveLength(2);
    expect(network.log.filter((entry) => entry === "ask")).toHaveLength(1);

    const pushService = fakeBrowser({ subscribeFailures: 1 });
    expect(await turnOnNotifications(pushService.deps, { vapidPublicKey: KEY, locale: "en" })).toBe("subscribed");
  });

  it("AT-07 gives up calmly after the second failure and never throws", async () => {
    const offline = fakeBrowser({ answers: ["offline"] });
    expect(await turnOnNotifications(offline.deps, { vapidPublicKey: KEY, locale: "en" })).toBe("failed");
    expect(offline.posts).toHaveLength(2);
    expect(await turnOnNotifications(fakeBrowser({ answers: [503] }).deps, { vapidPublicKey: KEY, locale: "en" })).toBe("failed");
    expect(await turnOnNotifications(fakeBrowser({ subscribeFailures: 2 }).deps, { vapidPublicKey: KEY, locale: "en" })).toBe("failed");
    const noPrompt = { ...fakeBrowser().deps, requestPermission: () => Promise.reject(new Error("blocked")) };
    expect(await turnOnNotifications(noPrompt, { vapidPublicKey: KEY, locale: "en" })).toBe("failed");
  });

  it("reuses this browser's subscription for a second order, but replaces one made with another server key", async () => {
    const same = fakeBrowser({ existingKey: KEY });
    expect(await turnOnNotifications(same.deps, { vapidPublicKey: KEY, locale: "en" })).toBe("subscribed");
    expect(same.log).toEqual(["ask", "worker"]);

    const rotated = fakeBrowser({ existingKey: OTHER_KEY });
    expect(await turnOnNotifications(rotated.deps, { vapidPublicKey: KEY, locale: "en" })).toBe("subscribed");
    expect(rotated.log).toEqual(["ask", "worker", "browser-unsubscribe", "browser-subscribe visible=true"]);
  });
});

describe("FR-09 / AT-08 turn notifications off on this phone", () => {
  it("tells the server, then drops the browser's subscription", async () => {
    const { deps, log, posts, current } = fakeBrowser({ existingKey: KEY });
    expect(await turnOffNotifications(deps)).toBe(true);
    expect(posts).toEqual([{ path: "/api/customer/push/unsubscribe", body: {} }]);
    expect(log).toContain("browser-unsubscribe");
    expect(current()).toBeNull();
  });

  it("a session that already ended (401) counts as off: the server disabled it", async () => {
    expect(await turnOffNotifications(fakeBrowser({ existingKey: KEY, answers: [401] }).deps)).toBe(true);
  });

  it("still drops the browser's subscription when the server cannot be reached, so nothing more is shown", async () => {
    const { deps, current } = fakeBrowser({ existingKey: KEY, answers: ["offline"] });
    expect(await turnOffNotifications(deps)).toBe(true);
    expect(current()).toBeNull();
  });

  it("reports failure only when neither side could be turned off", async () => {
    const { deps } = fakeBrowser({ answers: [503] });
    const broken = { ...deps, registration: () => Promise.reject(new Error("no worker")) };
    expect(await turnOffNotifications(broken)).toBe(false);
  });
});

describe("FR-12 the server's public key as bytes", () => {
  it("decodes base64url into the 65-byte key", () => {
    const bytes = applicationServerKeyBytes(`BP__${"-".repeat(83)}`);
    expect(bytes).toHaveLength(65);
    expect([...bytes.slice(0, 3)]).toEqual([0x04, 0xff, 0xff]);
  });
});
