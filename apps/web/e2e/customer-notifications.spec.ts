/**
 * Browser tests for the notification area of the status page, on the server that has push configured.
 *
 * Module:   claims (apps/web/e2e)
 * Serves:   FR-12, FR-13, FR-09, FR-18, AT-07, AT-08 · ADR-0007 §4 (iPhone needs the Home Screen app), §6 (ask only after a
 *           tap) · slice 06b items 6 and 7
 *
 * Faked: the permission question and the push service (automated Chromium has neither), and the iPhone, which is only the
 * browser features the page looks at. The real /sw.js is tested in service-worker.spec.ts; real phones by hand
 * (docs/manual-test-notifications.md section 4).
 */
import { expect, test, type Browser, type Page } from "@playwright/test";
import { CUSTOMER_SETTINGS } from "../src/modules/claims/settings";
import { MESSAGES, type Locale } from "../src/modules/shared";
import FAKE from "./support/fake-data.json";

const ORIGIN = `http://127.0.0.1:${FAKE.pushAppPort}`;
const ENTRY_PATH = `/b/${FAKE.activeBranchId}`;
const READY_WITHIN_MS = CUSTOMER_SETTINGS.pollIntervalMs + 5_000;
const MIN_TARGET_PX = 44;
const en = MESSAGES.en;

let ticketSeed = 0;
function freshTicket(): string {
  ticketSeed += 1;
  return `7${test.info().workerIndex + 1}${ticketSeed}${Math.floor(Math.random() * 1e6)}`;
}

async function control<T>(name: "status" | "push", body: object): Promise<T> {
  const response = await fetch(`http://127.0.0.1:${FAKE.port}/__control/${name}`, { method: "POST", body: JSON.stringify(body) });
  expect(response.status).toBe(200);
  return (await response.json()) as T;
}

/** Runs in the page before its own scripts: a phone whose owner gives `answer`, with a push service that accepts. */
function fakePhone(answer: NotificationPermission) {
  const STORE = "e2e.permission";
  const SUBSCRIBED = "e2e.subscribed";
  const counter = window as unknown as { permissionRequests: number };
  counter.permissionRequests = 0;
  class FakeNotification {
    static get permission() {
      return (localStorage.getItem(STORE) ?? "default") as NotificationPermission;
    }
    static async requestPermission() {
      counter.permissionRequests += 1;
      localStorage.setItem(STORE, answer);
      return answer;
    }
  }
  Object.defineProperty(window, "Notification", { value: FakeNotification, configurable: true });
  let serverKey: ArrayBuffer | null = null;
  const subscription = {
    options: {
      get applicationServerKey() {
        return serverKey;
      },
    },
    toJSON: () => ({
      endpoint: "https://fcm.googleapis.com/fcm/send/e2e-not-real",
      keys: { p256dh: `B${"A".repeat(86)}`, auth: "A".repeat(22) },
    }),
    unsubscribe: async () => {
      localStorage.removeItem(SUBSCRIBED);
      return true;
    },
  };
  PushManager.prototype.getSubscription = async () => (localStorage.getItem(SUBSCRIBED) ? (subscription as unknown as PushSubscription) : null);
  PushManager.prototype.subscribe = async (options) => {
    serverKey = (options?.applicationServerKey as Uint8Array<ArrayBuffer>).buffer;
    localStorage.setItem(SUBSCRIBED, "1");
    return subscription as unknown as PushSubscription;
  };
}

/** The browser features an iPhone Safari tab has (ADR-0007 §4). */
function fakeIphoneTab() {
  Object.defineProperty(navigator, "standalone", { value: false, configurable: true });
  Object.defineProperty(navigator, "maxTouchPoints", { value: 5, configurable: true });
  Object.defineProperty(window, "PushManager", { value: undefined, configurable: true });
  Object.defineProperty(window, "Notification", { value: undefined, configurable: true });
}

async function claim(page: Page, ticket: string, locale: Locale = "en"): Promise<void> {
  await page.goto(ENTRY_PATH);
  await page.getByLabel(MESSAGES[locale]["customer.entry.label"]).fill(ticket);
  await page.getByRole("button", { name: MESSAGES[locale]["customer.entry.submit"] }).click();
  await expect(page).toHaveURL(/\/order$/);
}

async function phone(browser: Browser, answer: NotificationPermission, locale = "en-US"): Promise<Page> {
  const context = await browser.newContext({ locale, baseURL: ORIGIN });
  await context.addInitScript(fakePhone, answer);
  return context.newPage();
}

const area = (page: Page) => page.getByTestId("notification-area");
const requests = (page: Page) => page.evaluate(() => (window as unknown as { permissionRequests: number }).permissionRequests);
const notifyButton = (page: Page, locale: Locale = "en") => page.getByRole("button", { name: MESSAGES[locale]["customer.notify.button"] });

test.use({ baseURL: ORIGIN, locale: "en-US" });

test.describe("FR-12 / AT-08 notifications on the status page", () => {
  test("asks only after the tap, then says notifications are on, also after a reload; and can be turned off", async ({ browser }) => {
    const page = await phone(browser, "granted");
    const ticket = freshTicket();
    await claim(page, ticket);
    await expect(area(page)).toContainText(en["customer.notify.canAsk"]);
    expect(await requests(page)).toBe(0);
    expect(await control("push", { ticket })).toEqual([]);

    await notifyButton(page).click();
    await expect(area(page)).toContainText(en["customer.notify.subscribed"]);
    expect(await requests(page)).toBe(1);
    expect(await control("push", { ticket })).toEqual(["en"]);

    await page.reload();
    await expect(area(page)).toContainText(en["customer.notify.subscribed"]);
    await page.getByRole("button", { name: en["customer.notify.turnOff"] }).click();
    await expect(area(page)).toContainText(en["customer.notify.canAsk"]);
    expect(await control("push", { ticket })).toEqual([]);
    await page.context().close();
  });

  test("AT-08: after blocking, the page says so and still turns READY by itself", async ({ browser }) => {
    const page = await phone(browser, "denied");
    const ticket = freshTicket();
    await claim(page, ticket);
    await notifyButton(page).click();
    await expect(area(page)).toContainText(en["customer.notify.denied"]);
    await expect(area(page).getByRole("button")).toHaveCount(0);
    await expect(page.getByTestId("keep-open")).toHaveCount(0); // the message above already says it
    expect(await control("push", { ticket })).toEqual([]);

    await control("status", { ticket, status: "ready" });
    await expect(page.getByTestId("ready-alert")).toBeVisible({ timeout: READY_WITHIN_MS });
    await expect(area(page)).toHaveCount(0);
    await page.context().close();
  });

  test("AT-07: a failure is retried once, then a calm message with 'Try again' that works", async ({ browser }) => {
    const page = await phone(browser, "granted");
    let failures = 0;
    await page.route("**/api/customer/push/subscribe", (route) => {
      failures += 1;
      return failures <= 2 ? route.fulfill({ status: 503, json: { error: "UNAVAILABLE" } }) : route.continue();
    });
    await claim(page, freshTicket());
    await notifyButton(page).click();
    await expect(area(page)).toContainText(en["customer.notify.error"]);
    expect(failures).toBe(2);
    await page.getByRole("button", { name: en["customer.notify.retry"] }).click();
    await expect(area(page)).toContainText(en["customer.notify.subscribed"]);
    await page.context().close();
  });

  test("FR-09: two phones on one order subscribe separately; 'Stop following' turns this phone's notifications off", async ({ browser }) => {
    const ticket = freshTicket();
    const first = await phone(browser, "granted");
    const second = await phone(browser, "granted", "ar-JO");
    await claim(first, ticket);
    await claim(second, ticket, "ar");
    await notifyButton(first).click();
    await notifyButton(second, "ar").click();
    await expect(area(first)).toContainText(en["customer.notify.subscribed"]);
    await expect(area(second)).toContainText(MESSAGES.ar["customer.notify.subscribed"]);
    expect((await control<string[]>("push", { ticket })).sort()).toEqual(["ar", "en"]);

    const unsubscribed = first.waitForRequest("**/api/customer/push/unsubscribe");
    await first.getByRole("button", { name: en["customer.devices.leave"] }).click();
    await unsubscribed;
    await expect(first.getByRole("heading", { level: 1 })).toHaveText(en["customer.devices.left"]);
    expect(await first.evaluate(() => localStorage.getItem("e2e.subscribed"))).toBeNull();
    expect(await control("push", { ticket })).toEqual(["ar"]);
    await first.context().close();
    await second.context().close();
  });

  test("FR-18: Arabic is right-to-left; the button is at least 44 px high and works from the keyboard", async ({ browser }) => {
    const page = await phone(browser, "granted", "ar-JO");
    await claim(page, freshTicket(), "ar");
    await expect(page.locator("html")).toHaveAttribute("dir", "rtl");
    await expect(area(page)).toContainText(MESSAGES.ar["customer.notify.canAsk"]);
    const button = notifyButton(page, "ar");
    expect((await button.boundingBox())?.height).toBeGreaterThanOrEqual(MIN_TARGET_PX);
    await button.focus();
    await page.keyboard.press("Enter");
    const turnOff = page.getByRole("button", { name: MESSAGES.ar["customer.notify.turnOff"] });
    await expect(turnOff).toBeFocused();
    expect((await turnOff.boundingBox())?.height).toBeGreaterThanOrEqual(MIN_TARGET_PX);
    await page.context().close();
  });
});

test.describe("ADR-0007 §4, §6 iPhone", () => {
  test("a Safari tab gets the install steps, no permission button, and a manifest that opens the branch page", async ({ page }) => {
    await page.addInitScript(fakeIphoneTab);
    await claim(page, freshTicket());
    await expect(page.getByTestId("install-prompt")).toBeVisible();
    await expect(page.getByTestId("keep-open")).toBeVisible();
    await expect(notifyButton(page)).toHaveCount(0);

    const manifestPath = `${ENTRY_PATH}/manifest.webmanifest`;
    await expect(page.locator('link[rel="manifest"]')).toHaveAttribute("href", manifestPath);
    await page.reload();
    await expect(page.locator('link[rel="manifest"]')).toHaveAttribute("href", manifestPath);
    const manifest = await page.request.get(manifestPath);
    expect(manifest.headers()["content-type"]).toContain("application/manifest+json");
    expect(await manifest.json()).toMatchObject({ start_url: ENTRY_PATH, scope: "/", display: "standalone" });

    // AT-03: an inactive and an unknown branch give the same kind of answer; a malformed id gives none.
    for (const id of [FAKE.inactiveBranchId, FAKE.unknownBranchId]) {
      expect((await page.request.get(`/b/${id}/manifest.webmanifest`)).status()).toBe(200);
    }
    expect((await page.request.get("/b/not-a-uuid/manifest.webmanifest")).status()).toBe(404);

    await page.getByRole("button", { name: en["customer.install.dismiss"] }).click();
    await expect(page.getByTestId("install-prompt")).toHaveCount(0);
  });

  test("a browser without web push gets one sentence and no button", async ({ page }) => {
    await page.addInitScript(() => Object.defineProperty(window, "PushManager", { value: undefined, configurable: true }));
    await claim(page, freshTicket());
    await expect(area(page)).toContainText(en["customer.notify.unsupported"]);
    await expect(area(page).getByRole("button")).toHaveCount(0);
  });
});
