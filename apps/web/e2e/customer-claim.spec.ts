/**
 * Smoke tests for the customer pages: branch entry, claim, status page with the READY alert, the devices
 * panel, and English/Arabic direction. The database is the in-memory fake (e2e/support/fake-supabase.mjs).
 *
 * Module:   claims (apps/web/e2e)
 * Serves:   FR-07 (QR entry), FR-08 (claim), FR-09 (devices, revoke), FR-12 (in-page READY alert),
 *           FR-13 (status page), FR-18 (EN/AR, LTR/RTL), AT-03 (unknown and inactive branch look the same;
 *           one failure text), AT-04 (second phone, removal), AT-08 (open page shows READY without
 *           notifications) · ADR-0007 §1 (polling) · slice 03 item 6
 *
 * Each test claims its own ticket number, so tests in parallel never share an order. Expected text comes from
 * the catalogue, so a copy change cannot break the tests.
 */
import { expect, test, type Browser, type Page } from "@playwright/test";
import { CUSTOMER_SETTINGS } from "../src/modules/claims/settings";
import { MESSAGES, formatMessage } from "../src/modules/shared";
import FAKE from "./support/fake-data.json";

const ENTRY_URL = `/b/${FAKE.activeBranchId}`;
const CONTROL_URL = `http://127.0.0.1:${FAKE.port}/__control/status`;
/** One poll interval plus margin for the request and the render. */
const READY_WITHIN_MS = CUSTOMER_SETTINGS.pollIntervalMs + 5_000;
const en = MESSAGES.en;
const ar = MESSAGES.ar;

let ticketSeed = 0;
/** A ticket number no other test uses (digits only, as the fake expects). */
function freshTicket(): string {
  ticketSeed += 1;
  return `${test.info().workerIndex + 1}${ticketSeed}${Math.floor(Math.random() * 1e6)}`;
}

async function claim(page: Page, ticket: string, locale: "en" | "ar" = "en"): Promise<void> {
  await page.goto(ENTRY_URL);
  await page.getByLabel(MESSAGES[locale]["customer.entry.label"]).fill(ticket);
  await page.getByRole("button", { name: MESSAGES[locale]["customer.entry.submit"] }).click();
  await expect(page).toHaveURL(/\/order$/);
}

async function setStatus(ticket: string, status: string): Promise<void> {
  const response = await fetch(CONTROL_URL, { method: "POST", body: JSON.stringify({ ticket, status }) });
  expect(response.status).toBe(200);
}

async function newPhone(browser: Browser, locale = "en-US"): Promise<Page> {
  const context = await browser.newContext({ locale });
  return context.newPage();
}

test.describe("FR-07 branch entry page", () => {
  test.use({ locale: "en-US" });

  test("shows the restaurant, the branch and one labelled field, left-to-right in English", async ({ page }) => {
    await page.goto(ENTRY_URL);
    await expect(page.locator("html")).toHaveAttribute("dir", "ltr");
    await expect(page.getByRole("heading", { level: 1 })).toHaveText(FAKE.restaurantName);
    await expect(page.getByText(FAKE.branchName)).toBeVisible();
    await expect(page.getByLabel(en["customer.entry.label"])).toBeVisible();
  });

  test("AT-03: an unknown branch and an inactive branch show the same neutral page", async ({ page }) => {
    await page.goto(`/b/${FAKE.inactiveBranchId}`);
    const inactive = await page.getByTestId("branch-message").innerText();
    await page.goto(`/b/${FAKE.unknownBranchId}`);
    const unknown = await page.getByTestId("branch-message").innerText();
    await page.goto("/b/not-a-uuid");
    const malformed = await page.getByTestId("branch-message").innerText();

    expect(inactive).toContain(en["customer.inactive.title"]);
    expect(unknown).toBe(inactive);
    expect(malformed).toBe(inactive);
  });

  test("AT-03: a number that does not match shows the one generic failure text", async ({ page }) => {
    await page.goto(ENTRY_URL);
    const field = page.getByLabel(en["customer.entry.label"]);
    await field.fill(FAKE.missingTicket);
    await page.getByRole("button", { name: en["customer.entry.submit"] }).click();
    await expect(page.getByRole("alert").filter({ hasText: en["customer.entry.failed"] })).toBeVisible();
    await expect(field).toHaveAttribute("aria-invalid", "true");
    await expect(page).toHaveURL(new RegExp(`${ENTRY_URL}$`));
  });
});

test.describe("FR-13 status page", () => {
  test.use({ locale: "en-US" });

  test("after a claim: the number, the status in words, 'keep this page open', and no install card", async ({ page }) => {
    const ticket = freshTicket();
    await claim(page, ticket);

    await expect(page.getByTestId("order-number")).toHaveText(ticket);
    await expect(page.getByTestId("status-card")).toContainText(en["customer.status.new"]);
    await expect(page.getByTestId("keep-open")).toHaveText(en["customer.order.keepOpen"]);
    // Slice 06b: without push on the server there is no install card, no notification area, no manifest and no worker.
    await expect(page.getByTestId("install-prompt")).toHaveCount(0);
    await expect(page.getByTestId("notification-area")).toHaveCount(0);
    await expect(page.locator('link[rel="manifest"]')).toHaveCount(0);
    expect(await page.evaluate(async () => (await navigator.serviceWorker.getRegistrations()).length)).toBe(0);
    expect((await page.request.get(`${ENTRY_URL}/manifest.webmanifest`)).status()).toBe(404);
    await expect(page).toHaveTitle(formatMessage("en", "customer.order.title", { number: ticket }));
  });

  test("AT-08 / FR-12: the open page turns into the READY alert by polling, without a reload", async ({ page }) => {
    const ticket = freshTicket();
    await claim(page, ticket);
    await setStatus(ticket, "preparing");
    await expect(page.getByTestId("status-card")).toContainText(en["customer.status.preparing"], { timeout: READY_WITHIN_MS });

    await setStatus(ticket, "ready");
    const alert = page.getByTestId("ready-alert");
    await expect(alert).toBeVisible({ timeout: READY_WITHIN_MS });
    await expect(alert.getByRole("heading", { level: 1 })).toHaveText(en["customer.status.ready"]);
    await expect(alert.getByTestId("order-number")).toHaveText(ticket);
    await expect(page).toHaveTitle(formatMessage("en", "customer.order.titleReady", { number: ticket }));

    // Collected ends the order: the page stops promising updates and hides the devices panel.
    await setStatus(ticket, "collected");
    await expect(page.getByTestId("status-card")).toContainText(en["customer.status.collected"], { timeout: READY_WITHIN_MS });
    await expect(page.getByTestId("keep-open")).toHaveCount(0);
  });

  test("Arabic: the status page is right-to-left and in Arabic", async ({ browser }) => {
    const phone = await newPhone(browser, "ar-JO");
    const ticket = freshTicket();
    await claim(phone, ticket, "ar");
    await expect(phone.locator("html")).toHaveAttribute("dir", "rtl");
    await expect(phone.locator("html")).toHaveAttribute("lang", "ar");
    await expect(phone.getByTestId("status-card")).toContainText(ar["customer.status.new"]);
    await expect(phone.getByTestId("keep-open")).toHaveText(ar["customer.order.keepOpen"]);
    await phone.context().close();
  });
});

test.describe("FR-13 the way back to this branch's number page", () => {
  test("from the order page: a new number can be followed, without the browser's own buttons", async ({ page }) => {
    const [firstTicket, secondTicket] = [freshTicket(), freshTicket()];
    await claim(page, firstTicket);
    const link = page.getByRole("link", { name: en["customer.order.enterAnother"] });
    expect((await link.boundingBox())?.height).toBeGreaterThanOrEqual(44);
    await link.click();
    await expect(page).toHaveURL(new RegExp(`${ENTRY_URL}$`));
    await page.getByLabel(en["customer.entry.label"]).fill(secondTicket);
    await page.getByRole("button", { name: en["customer.entry.submit"] }).click();
    await expect(page.getByTestId("order-number")).toHaveText(secondTicket);
  });

  test("after 'Stop following', and still after a reload; in Arabic, right-to-left", async ({ browser }) => {
    const phone = await newPhone(browser, "ar-JO");
    await claim(phone, freshTicket(), "ar");
    await phone.getByRole("button", { name: ar["customer.devices.leave"] }).click();
    await expect(phone.getByRole("heading", { level: 1 })).toHaveText(ar["customer.devices.left"]);
    // exact: in Arabic this label is the beginning of the order page's "enter another order number".
    const link = phone.getByRole("link", { name: ar["customer.order.enterNumber"], exact: true });
    await expect(link).toHaveAttribute("href", ENTRY_URL);
    expect((await link.boundingBox())?.height).toBeGreaterThanOrEqual(44);
    await phone.reload();
    await expect(phone.locator("html")).toHaveAttribute("dir", "rtl");
    await link.click();
    await expect(phone.getByLabel(ar["customer.entry.label"])).toBeVisible();
    await phone.context().close();
  });

  test("a browser that never claimed gets no link (there is no branch to go back to)", async ({ page }) => {
    await page.goto("/order");
    await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
    await expect(page.getByRole("link")).toHaveCount(0);
  });
});

test.describe("FR-09 / AT-04 devices panel", () => {
  test("a phone that joins or leaves shows up on the open page by polling, without a reload", async ({ browser }) => {
    const ticket = freshTicket();
    const first = await newPhone(browser);
    const second = await newPhone(browser);
    await claim(first, ticket);
    const heading = first.getByRole("heading", { level: 2 });
    await expect(heading).toHaveText(formatMessage("en", "customer.devices.heading", { count: 1 }));
    await claim(second, ticket);
    await expect(heading).toHaveText(formatMessage("en", "customer.devices.heading", { count: 2 }), { timeout: READY_WITHIN_MS });
    await second.getByRole("button", { name: en["customer.devices.leave"] }).click();
    await expect(heading).toHaveText(formatMessage("en", "customer.devices.heading", { count: 1 }), { timeout: READY_WITHIN_MS });
    await first.context().close();
    await second.context().close();
  });

  test("a second phone joins; the first removes it; the removed phone's page says so", async ({ browser }) => {
    const ticket = freshTicket();
    const first = await newPhone(browser);
    const second = await newPhone(browser);
    await claim(first, ticket);
    await claim(second, ticket);

    await first.reload();
    await expect(first.getByRole("heading", { level: 2 })).toHaveText(formatMessage("en", "customer.devices.heading", { count: 2 }));
    await expect(first.getByText(en["customer.devices.thisPhone"], { exact: true })).toBeVisible();
    const otherName = formatMessage("en", "customer.devices.otherPhone", { n: 1 });
    await first.getByRole("button", { name: formatMessage("en", "customer.devices.removeLabel", { name: otherName }) }).click();
    await expect(first.getByRole("heading", { level: 2 })).toHaveText(formatMessage("en", "customer.devices.heading", { count: 1 }));

    // The removed phone learns at its next poll; it never sees a guessed status.
    await expect(second.getByRole("heading", { level: 1 })).toHaveText(en["customer.order.gone.title"], { timeout: READY_WITHIN_MS });
    await first.context().close();
    await second.context().close();
  });

  test("'Stop following on this phone' ends this phone's session", async ({ browser }) => {
    const phone = await newPhone(browser);
    await claim(phone, freshTicket());
    await phone.getByRole("button", { name: en["customer.devices.leave"] }).click();
    await expect(phone.getByRole("heading", { level: 1 })).toHaveText(en["customer.devices.left"]);
    await phone.reload();
    await expect(phone.getByRole("heading", { level: 1 })).toHaveText(en["customer.order.gone.title"]);
    await phone.context().close();
  });
});
