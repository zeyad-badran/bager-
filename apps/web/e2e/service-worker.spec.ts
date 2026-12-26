/**
 * Browser test for the real service worker: registered by the real page, given a push event by the browser's developer
 * tools (no push service is involved).
 *
 * Module:   claims (apps/web/e2e)
 * Serves:   FR-12, AT-05 (a duplicate replaces the first notification) · slice 06b items 6 and 7
 *
 * Uses the full Chromium build (`channel: "chromium"`, installed by `playwright install chromium`): the default
 * headless shell always answers "denied" for notifications.
 */
import { expect, test, type BrowserContext, type Page } from "@playwright/test";
import { MESSAGES } from "../src/modules/shared";
import FAKE from "./support/fake-data.json";

const ORIGIN = `http://127.0.0.1:${FAKE.pushAppPort}`;
const FALLBACK_TITLE = "Your order is ready · طلبك جاهز";

test.use({ channel: "chromium", baseURL: ORIGIN, locale: "en-US" });

/** Hands `data` to the registered worker as a push event. */
async function deliverPush(context: BrowserContext, page: Page, data: string): Promise<void> {
  const devtools = await context.newCDPSession(page);
  const registrationId = new Promise<string>((resolve) => {
    devtools.on("ServiceWorker.workerRegistrationUpdated", ({ registrations }) => {
      const own = registrations.find((registration) => registration.scopeURL === `${ORIGIN}/`);
      if (own) resolve(own.registrationId);
    });
  });
  await devtools.send("ServiceWorker.enable");
  // A registration exists before its worker is active, and Chromium drops a push that arrives in between.
  await page.evaluate(async () => void (await navigator.serviceWorker.ready));
  await devtools.send("ServiceWorker.deliverPushMessage", { origin: ORIGIN, registrationId: await registrationId, data });
  await devtools.detach();
}

const shown = (page: Page) =>
  page.evaluate(async () => {
    const registration = await navigator.serviceWorker.ready;
    return (await registration.getNotifications()).map(({ title, body, tag }) => ({ title, body, tag }));
  });

test("AT-05: a push shows one notification, the same push again replaces it, unreadable data shows the neutral text", async ({ context, page }) => {
  await context.grantPermissions(["notifications"], { origin: ORIGIN });
  await page.goto(`/b/${FAKE.activeBranchId}`);
  await page.getByLabel(MESSAGES.en["customer.entry.label"]).fill(`8${Math.floor(Math.random() * 1e9)}`);
  await page.getByRole("button", { name: MESSAGES.en["customer.entry.submit"] }).click();
  // Allowed for an earlier order, but not subscribed for this one: the page still waits for a tap.
  await expect(page.getByTestId("notification-area")).toContainText(MESSAGES.en["customer.notify.canAsk"]);

  const payload = { tag: "order-1", title: "طلبك جاهز", body: "الطلب 55", url: "/order", orderRef: "55" };
  await deliverPush(context, page, JSON.stringify(payload));
  await expect.poll(() => shown(page)).toEqual([{ title: payload.title, body: payload.body, tag: payload.tag }]);
  await deliverPush(context, page, JSON.stringify({ ...payload, body: "الطلب 55 · 2" }));
  await expect.poll(() => shown(page)).toEqual([{ title: payload.title, body: "الطلب 55 · 2", tag: payload.tag }]);

  await deliverPush(context, page, "not json");
  await expect.poll(async () => (await shown(page)).map(({ title }) => title).sort()).toEqual([FALLBACK_TITLE, payload.title].sort());
});
