/**
 * Smoke tests for the board's actions: add an order (Enter, field clears and keeps focus), the duplicate warning,
 * Start preparing, Mark ready, Mark collected with the receipt check, Cancel with its confirmation, the conflict
 * message, read-only and inactive branches, and the write routes' guards. Auth, the staff tables and the two order
 * functions are the in-memory fake (e2e/support/fake-staff-auth.mjs).
 *
 * Module:   staff-access (apps/web/e2e)
 * Serves:   FR-06 (manual order entry), FR-10 (status buttons), AT-09 (UI half: conflict message and the latest
 *           state), AT-06 (auditor read-only), AT-11 (write routes), ADR-0006 (receipt check) · owner decision
 *           2026-12-09 (inactive branch: status buttons work, adding is off) · slice 05 Acceptance
 *
 * Isolation: these tests use their own tenant (Gamma Grill) and a fresh ticket number per test, because the fake is
 * shared with staff-board.spec.ts (which may run at the same time) and is reused between local runs.
 */
import { expect, test, type Browser, type Page } from "@playwright/test";
import { MESSAGES, formatMessage } from "../src/modules/shared";
import STAFF from "./support/fake-staff-data.json";

const en = MESSAGES.en;
const FAKE_URL = `http://127.0.0.1:${STAFF.port}`;

function branchId(name: string): string {
  const branch = STAFF.branches.find((b) => b.name === name);
  if (!branch) throw new Error(`fake-staff-data.json has no branch "${name}"`);
  return branch.id;
}
const HARBOUR = branchId("Gamma Harbour");
const PIER = branchId("Gamma Pier");
const DOWNTOWN = branchId("Alpha Downtown");
const DOWNTOWN_ORDER = "30000000-0000-4000-8000-000000000001";

/** The app's own origin: browsers send it on every POST; Playwright's request context does not, so tests add it. */
const SAME_ORIGIN = { origin: "http://127.0.0.1:3100" };

let counter = 0;
/** A ticket number nobody else uses (the fake keeps its orders between local runs). */
const freshTicket = () => `G${(Date.now() % 100_000).toString(36).toUpperCase()}${(counter += 1)}`;

async function openBoard(page: Page, email: string, branch: string): Promise<void> {
  await page.goto("/staff/sign-in");
  await page.getByLabel(en["staff.signIn.email"]).fill(email);
  await page.getByLabel(en["staff.signIn.password"]).fill(STAFF.password);
  await page.getByRole("button", { name: en["staff.signIn.submit"] }).click();
  await page.waitForURL((url) => !url.pathname.endsWith("/sign-in"));
  await page.goto(`/staff/${branch}`);
  await expect(page.getByTestId("queue-board")).toBeVisible();
}

async function seedOrder(page: Page, branch: string, ticket: string): Promise<void> {
  const response = await page.request.post(`${FAKE_URL}/__test__/orders`, { data: { branch_id: branch, ticket_number: ticket } });
  expect(response.status()).toBe(201);
}

const card = (page: Page, column: string, ticket: string) =>
  page.getByTestId(`column-${column}`).getByTestId("order-card").filter({ has: page.getByTestId("ticket-number").getByText(ticket, { exact: true }) });

const stepButton = (page: Page, column: string, ticket: string) => card(page, column, ticket).getByTestId("step-button");

test.describe("FR-06 / FR-10 board actions (laptop)", () => {
  test.use({ locale: "en-US", viewport: { width: 1280, height: 900 } });

  test("add with Enter, then Start preparing, Mark ready, and Mark collected after the receipt check", async ({ page }) => {
    await openBoard(page, "gamma.cashier@example.test", HARBOUR);
    const ticket = freshTicket();
    const field = page.getByLabel(en["staff.board.add.label"]);
    await field.fill(ticket);
    await field.press("Enter");

    await expect(card(page, "new", ticket)).toBeVisible();
    await expect(field).toHaveValue("");
    await expect(field).toBeFocused();

    await stepButton(page, "new", ticket).click();
    await expect(card(page, "preparing", ticket)).toBeVisible();
    await stepButton(page, "preparing", ticket).click();
    await expect(card(page, "ready", ticket)).toBeVisible();
    await expect(card(page, "ready", ticket).getByTestId("cancel-button")).toHaveCount(0); // READY cannot be cancelled

    // Mark collected only opens the confirmation: the order is unchanged until Confirm.
    await stepButton(page, "ready", ticket).click();
    const dialog = page.getByTestId("collect-dialog");
    await expect(dialog.getByTestId("collect-number")).toHaveText(ticket);
    await expect(dialog).toContainText(en["staff.board.collect.check"]);
    const size = await dialog.getByTestId("collect-number").evaluate((el) => parseFloat(getComputedStyle(el).fontSize));
    expect(size).toBeGreaterThanOrEqual(96);
    await expect(card(page, "ready", ticket)).toBeVisible();

    await dialog.getByRole("button", { name: en["staff.board.collect.confirm"] }).click();
    await expect(dialog).not.toBeVisible();
    await expect(card(page, "ready", ticket)).toHaveCount(0);
    await page.getByTestId("recently-closed").locator("summary").click();
    await expect(page.getByTestId("recently-closed")).toContainText(ticket);
  });

  test("the same open number (other case, extra spaces) warns first; Cancel adds nothing, 'Add anyway' adds it", async ({ page }) => {
    await openBoard(page, "gamma.cashier@example.test", HARBOUR);
    const ticket = freshTicket();
    await seedOrder(page, HARBOUR, ticket);
    await expect(card(page, "new", ticket)).toBeVisible({ timeout: 10_000 });

    const field = page.getByLabel(en["staff.board.add.label"]);
    await field.fill(`  ${ticket.toLowerCase()} `);
    await page.getByRole("button", { name: en["staff.board.add.submit"], exact: true }).click();
    const warning = page.getByTestId("duplicate-warning");
    await expect(warning).toContainText(en["staff.board.add.duplicate"]);
    await warning.getByRole("button", { name: en["staff.board.add.duplicateCancel"] }).click();
    await expect(warning).toHaveCount(0);
    await expect(field).toBeFocused();

    await field.press("Enter");
    await page.getByTestId("duplicate-warning").getByRole("button", { name: en["staff.board.add.duplicateConfirm"] }).click();
    await expect(page.getByTestId("column-new").getByTestId("ticket-number").filter({ hasText: new RegExp(`^\\s*${ticket}\\s*$`, "i") })).toHaveCount(2);

    // The server repeats the check: without confirmDuplicate it refuses.
    const refused = await page.request.post(`/api/staff/branches/${HARBOUR}/orders`, { data: { ticketNumber: ticket }, headers: SAME_ORIGIN });
    expect(refused.status()).toBe(409);
    expect(await refused.json()).toEqual({ error: "DUPLICATE_OPEN_TICKET" });
  });

  test("Cancel order asks first; 'Keep order' keeps it, confirming cancels it", async ({ page }) => {
    await openBoard(page, "gamma.cashier@example.test", HARBOUR);
    const ticket = freshTicket();
    await seedOrder(page, HARBOUR, ticket);
    await expect(card(page, "new", ticket)).toBeVisible({ timeout: 10_000 });

    await card(page, "new", ticket).getByTestId("cancel-button").click();
    const dialog = page.getByTestId("cancel-dialog");
    await expect(dialog).toContainText(formatMessage("en", "staff.board.cancel.title", { number: ticket }));
    await dialog.getByRole("button", { name: en["staff.board.cancel.keep"] }).click();
    await expect(card(page, "new", ticket)).toBeVisible();

    await card(page, "new", ticket).getByTestId("cancel-button").click();
    await page.keyboard.press("Escape"); // keyboard closes it too
    await expect(dialog).not.toBeVisible();
    await card(page, "new", ticket).getByTestId("cancel-button").click();
    await dialog.getByRole("button", { name: en["staff.board.cancel.confirm"] }).click();
    await expect(card(page, "new", ticket)).toHaveCount(0);
  });

  test("AT-09 two staff on one card: the second sees the conflict message and the latest state", async ({ browser }) => {
    const cashier = await signedInPage(browser, "gamma.cashier@example.test");
    const kitchen = await signedInPage(browser, "gamma.kitchen@example.test");
    const ticket = freshTicket();
    await seedOrder(cashier, HARBOUR, ticket);
    await expect(card(cashier, "new", ticket)).toBeVisible({ timeout: 10_000 });
    await expect(card(kitchen, "new", ticket)).toBeVisible({ timeout: 10_000 });

    // Hold the cashier's board still (its polls fail), so it keeps showing the version it read.
    await cashier.route(`**/api/staff/branches/${HARBOUR}/orders`, (route) => (route.request().method() === "GET" ? route.abort() : route.continue()));
    await stepButton(kitchen, "new", ticket).click();
    await expect(card(kitchen, "preparing", ticket)).toBeVisible();

    await stepButton(cashier, "new", ticket).click();
    await expect(cashier.getByTestId("board-feedback")).toHaveText(en["staff.board.error.conflict"]);
    await cashier.unroute(`**/api/staff/branches/${HARBOUR}/orders`);
    // After the failed polls the board backs off; focus makes it poll at once (ADR-0007), as returning to the tab would.
    await cashier.evaluate(() => window.dispatchEvent(new Event("focus")));
    await expect(card(cashier, "preparing", ticket)).toBeVisible({ timeout: 10_000 });
    await expect(card(cashier, "new", ticket)).toHaveCount(0);
    await cashier.context().close();
    await kitchen.context().close();
  });

  test("AT-06 auditor: no add field and no buttons", async ({ page }) => {
    await openBoard(page, "gamma.auditor@example.test", HARBOUR);
    await expect(page.getByTestId("read-only")).toBeVisible();
    await expect(page.getByTestId("add-order")).toHaveCount(0);
    await expect(page.getByTestId("step-button")).toHaveCount(0);
    await expect(page.getByTestId("cancel-button")).toHaveCount(0);
  });

  test("inactive branch: banner, the add field disabled, the status buttons still work (owner decision 2026-12-09)", async ({ page }) => {
    await openBoard(page, "gamma.cashier@example.test", PIER);
    const ticket = freshTicket();
    await seedOrder(page, PIER, ticket);
    await expect(page.getByTestId("inactive-banner")).toHaveText(en["staff.board.inactive"]);
    await expect(page.getByLabel(en["staff.board.add.label"])).toBeDisabled();
    await expect(card(page, "new", ticket)).toBeVisible({ timeout: 10_000 });
    await stepButton(page, "new", ticket).click();
    await expect(card(page, "preparing", ticket)).toBeVisible();

    const refused = await page.request.post(`/api/staff/branches/${PIER}/orders`, { data: { ticketNumber: freshTicket() }, headers: SAME_ORIGIN });
    expect(refused.status()).toBe(422);
    expect(await refused.json()).toEqual({ error: "BRANCH_INACTIVE" });
  });
});

async function signedInPage(browser: Browser, email: string): Promise<Page> {
  const context = await browser.newContext({ locale: "en-US", viewport: { width: 1280, height: 900 } });
  const page = await context.newPage();
  await openBoard(page, email, HARBOUR);
  return page;
}

test.describe("AT-11 write routes", () => {
  test.use({ locale: "en-US" });

  test("401 without a session; Origin and content type are checked; other tenants' branches and orders answer 404", async ({ page, request }) => {
    const anonymous = await request.post(`/api/staff/branches/${HARBOUR}/orders`, { data: { ticketNumber: "1" }, headers: SAME_ORIGIN });
    expect(anonymous.status()).toBe(401);
    expect(await anonymous.text()).toBe('{"error":"UNAUTHORIZED"}');

    await openBoard(page, "gamma.cashier@example.test", HARBOUR);
    const crossSite = await page.request.post(`/api/staff/branches/${HARBOUR}/orders`, { data: { ticketNumber: "1" }, headers: { origin: "https://evil.example" } });
    expect(crossSite.status()).toBe(403);
    const notJson = await page.request.post(`/api/staff/branches/${HARBOUR}/orders`, { data: "ticketNumber=1", headers: { ...SAME_ORIGIN, "content-type": "application/x-www-form-urlencoded" } });
    expect(notJson.status()).toBe(415);

    const otherBranch = await page.request.post(`/api/staff/branches/${DOWNTOWN}/orders`, { data: { ticketNumber: "1" }, headers: SAME_ORIGIN });
    const unknown = await page.request.post("/api/staff/branches/20000000-0000-4000-8000-0000000000ff/orders", { data: { ticketNumber: "1" }, headers: SAME_ORIGIN });
    const otherOrder = await page.request.post(`/api/staff/branches/${HARBOUR}/orders/${DOWNTOWN_ORDER}/transition`, { data: { expectedVersion: 1, toStatus: "preparing" }, headers: SAME_ORIGIN });
    expect([otherBranch.status(), unknown.status(), otherOrder.status()]).toEqual([404, 404, 404]);
    expect(new Set([await otherBranch.text(), await unknown.text(), await otherOrder.text()]).size).toBe(1);
  });
});
