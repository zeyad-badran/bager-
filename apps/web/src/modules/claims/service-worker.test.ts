/**
 * Tests for the service worker (apps/web/public/sw.js), run in a sandbox with fake worker globals.
 *
 * Module:   claims
 * Serves:   FR-12, FR-18, AT-05 (same tag: a duplicate replaces, never adds) · ADR-0007 §4, §5 (nothing promised beyond a
 *           notification) · slice 06b items 6 and 7
 */
import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import vm from "node:vm";
import { describe, expect, it } from "vitest";

const SOURCE = readFileSync(path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../../public/sw.js"), "utf8");
const ORIGIN = "https://pager.test";

interface FakeWindow {
  url: string;
  focus: () => Promise<void>;
}

/** Loads sw.js and returns a way to fire its events and see what it did. */
function loadWorker(openWindows: { url: string; focusFails?: boolean }[] = []) {
  const listeners = new Map<string, (event: unknown) => void>();
  const shown: { title: string; options: Record<string, unknown> }[] = [];
  const focused: string[] = [];
  const opened: string[] = [];
  const windows: FakeWindow[] = openWindows.map(({ url, focusFails }) => ({
    url,
    focus: async () => {
      if (focusFails) throw new Error("not allowed");
      focused.push(url);
    },
  }));
  const self = {
    location: { origin: ORIGIN },
    addEventListener: (type: string, listener: (event: unknown) => void) => listeners.set(type, listener),
    skipWaiting: async () => undefined,
    registration: { showNotification: async (title: string, options: Record<string, unknown>) => void shown.push({ title, options }) },
    clients: {
      claim: async () => undefined,
      matchAll: async () => windows,
      openWindow: async (url: string) => void opened.push(url),
    },
  };
  vm.runInNewContext(SOURCE, { self, URL });
  async function fire(type: string, event: Record<string, unknown>) {
    const pending: Promise<unknown>[] = [];
    listeners.get(type)?.({ ...event, waitUntil: (promise: Promise<unknown>) => pending.push(promise) });
    await Promise.all(pending);
  }
  return { fire, shown, focused, opened };
}

const PAYLOAD = { tag: "abc", title: "طلبك جاهز", body: "الطلب 55 جاهز للاستلام", url: "/order", orderRef: "55" };
const dataOf = (value: unknown) => ({ json: () => value });
const click = (url?: unknown) => {
  const notification = { closed: false, data: { url }, close: () => void (notification.closed = true) };
  return notification;
};

describe("FR-12 the push event shows one notification", () => {
  it("uses the payload's title, body, tag and url", async () => {
    const worker = loadWorker();
    await worker.fire("push", { data: dataOf(PAYLOAD) });
    expect(worker.shown).toHaveLength(1);
    expect(worker.shown[0]?.title).toBe(PAYLOAD.title);
    expect(worker.shown[0]?.options).toMatchObject({ body: PAYLOAD.body, tag: "abc", data: { url: "/order" } });
  });

  it("ADR-0007 §4: asks for no vibration pattern and does not insist on interaction", async () => {
    const worker = loadWorker();
    await worker.fire("push", { data: dataOf({ ...PAYLOAD, vibrate: [200], requireInteraction: true }) });
    expect(Object.keys(worker.shown[0]?.options ?? {}).sort()).toEqual(["body", "data", "dir", "tag"]);
  });

  it.each([
    ["no data", null],
    ["data that is not JSON", { json: () => JSON.parse("{") as unknown }],
    ["JSON of the wrong shape", dataOf(["x"])],
    ["null", dataOf(null)],
    ["an empty title", dataOf({ title: "" })],
  ])("still shows the neutral two-language text and nothing else for %s", async (_label, data) => {
    const worker = loadWorker();
    await worker.fire("push", { data });
    expect(worker.shown).toHaveLength(1);
    expect(worker.shown[0]?.title).toBe("Your order is ready · طلبك جاهز");
    expect(worker.shown[0]?.options).toMatchObject({ body: "", data: { url: "/order" } });
  });
});

describe("FR-12 tapping the notification", () => {
  it("closes it and focuses the open order page", async () => {
    const worker = loadWorker([{ url: `${ORIGIN}/b/some-branch` }, { url: `${ORIGIN}/order` }]);
    const notification = click("/order");
    await worker.fire("notificationclick", { notification });
    expect(notification.closed).toBe(true);
    expect(worker.focused).toEqual([`${ORIGIN}/order`]);
    expect(worker.opened).toEqual([]);
  });

  it("opens the order page when it is not open, or cannot be focused", async () => {
    const closed = loadWorker([{ url: `${ORIGIN}/staff` }]);
    await closed.fire("notificationclick", { notification: click("/order") });
    expect(closed.opened).toEqual([`${ORIGIN}/order`]);

    const refused = loadWorker([{ url: `${ORIGIN}/order`, focusFails: true }]);
    await refused.fire("notificationclick", { notification: click("/order") });
    expect(refused.opened).toEqual([`${ORIGIN}/order`]);
  });

  it.each(["https://evil.test/x", "//evil.test", "javascript:alert(1)", undefined, 7])("never leaves this site (%s)", async (url) => {
    const worker = loadWorker();
    await worker.fire("notificationclick", { notification: click(url) });
    expect(worker.opened).toEqual([`${ORIGIN}/order`]);
  });
});

describe("ADR-0007 §5 worker wording", () => {
  it("its text never promises a sound, a movement or that someone saw it", () => {
    const strings = [...SOURCE.replace(/\/\*[\s\S]*?\*\//g, "").replace(/^\s*\/\/.*$/gm, "").matchAll(/"([^"]*)"/g)].map((m) => m[1] ?? "");
    expect(strings).toContain("Your order is ready · طلبك جاهز");
    for (const text of strings) expect(text).not.toMatch(/\b(ring|buzz|vibrat\w*|alarm|delivered|seen)\b/i);
  });
});
