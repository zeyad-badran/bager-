/**
 * Smoke tests for the read-only queue board: columns, large numbers, Delayed, Ready since, search, recently closed,
 * live updates by polling, read-only and inactive states, phone layout, Arabic RTL, and the read route.
 * Auth, the staff tables and orders are the in-memory fake (e2e/support/fake-staff-auth.mjs).
 *
 * Module:   staff-access (apps/web/e2e)
 * Serves:   FR-11 (staff queue board), FR-10 (columns), AT-11 (route layer), AT-06 (auditor read-only hint), FR-18
 *           (EN/AR, LTR/RTL) · ADR-0007 (polling, ETag/304) · slice 05 Acceptance ("Playwright smoke if the in-memory
 *           fake from slice 03b/04 can serve it")
 *
 * Expected text comes from the catalogue, so a copy change cannot break the tests.
 */
import { expect, test, type Page } from "@playwright/test";
import { MESSAGES, formatMessage } from "../src/modules/shared";
import STAFF from "./support/fake-staff-data.json";

const en = MESSAGES.en;
const ar = MESSAGES.ar;
const FAKE_URL = `http://127.0.0.1:${STAFF.port}`;

function branchId(name: string): string {
  const branch = STAFF.branches.find((b) => b.name === name);
  if (!branch) throw new Error(`fake-staff-data.json has no branch "${name}"`);
  return branch.id;
}
const DOWNTOWN = branchId("Alpha Downtown");
const AIRPORT = branchId("Alpha Airport");
const BETA_MALL = branchId("Beta Mall");
const OLD_TOWN = branchId("Beta Old Town");

async function signIn(page: Page, email: string): Promise<void> {
  await page.goto("/staff/sign-in");
  await page.getByLabel(en["staff.signIn.email"]).fill(email);
  await page.getByLabel(en["staff.signIn.password"]).fill(STAFF.password);
  await page.getByRole("button", { name: en["staff.signIn.submit"] }).click();
}

const tickets = (page: Page, column: string) => page.getByTestId(`column-${column}`).getByTestId("ticket-number");

test.describe("FR-11 queue board (laptop)", () => {
  test.use({ locale: "en-US", viewport: { width: 1280, height: 900 } });

  test("cashier: three columns with large numbers, Delayed, Ready since, and a collapsed 'recently closed'", async ({ page }) => {
    await signIn(page, "alpha.cashier@example.test");
    await expect(page).toHaveURL(new RegExp(`/staff/${DOWNTOWN}$`));
    await expect(page.getByTestId("board-header").getByRole("heading", { level: 1 })).toHaveText("Alpha Downtown");

    await expect(tickets(page, "new")).toHaveText(["42"]);
    await expect(tickets(page, "preparing")).toHaveText(["7"]);
    await expect(tickets(page, "ready")).toHaveText(["15"]);
    await expect(page.getByTestId("column-preparing")).toContainText(en["staff.board.delayed"]);
    await expect(page.getByTestId("column-new")).not.toContainText(en["staff.board.delayed"]);
    await expect(page.getByTestId("column-ready")).toContainText(formatMessage("en", "staff.board.readySince", { time: "" }).trim());
    await expect(page.getByTestId("column-new")).toContainText(en["staff.board.source.manual"]);

    // The ticket number is the loud element: at least 48 px tall text.
    const fontSize = await tickets(page, "new").first().evaluate((el) => parseFloat(getComputedStyle(el).fontSize));
    expect(fontSize).toBeGreaterThanOrEqual(48);

    // Recently closed: only the order cancelled 25 min ago, not the one collected 160 min ago.
    const closed = page.getByTestId("recently-closed");
    await expect(closed.locator("summary")).toHaveText(formatMessage("en", "staff.board.recentlyClosed", { count: "1" }));
    await closed.locator("summary").click();
    await expect(closed).toContainText("16");
    await expect(page.getByTestId("read-only")).toHaveCount(0);
  });

  test("search filters by ticket number: case, spaces and Arabic-Indic digits do not matter", async ({ page }) => {
    await signIn(page, "alpha.cashier@example.test");
    const search = page.getByLabel(en["staff.board.search"]);
    await search.fill(" 15 ");
    await expect(page.getByTestId("ticket-number")).toHaveText(["15"]);
    await search.fill("٤٢");
    await expect(page.getByTestId("ticket-number")).toHaveText(["42"]);
    await search.fill("999");
    await expect(page.getByText(formatMessage("en", "staff.board.searchEmpty", { query: "999" }))).toBeVisible();
    await search.fill("");
    await expect(page.getByTestId("ticket-number")).toHaveCount(3);
  });

  test("live update: an order added elsewhere appears without a reload (polling), and is announced politely", async ({ page, request }) => {
    await signIn(page, "alpha.owner@example.test");
    await expect(page).toHaveURL(/\/staff$/); // the picker: sign-in has finished
    await page.goto(`/staff/${AIRPORT}`);
    await expect(tickets(page, "new").first()).toHaveText("42");

    // A number of its own per run: locally the fake server is reused between runs.
    const ticket = `T${Date.now() % 1_000_000}`;
    const added = await request.post(`${FAKE_URL}/__test__/orders`, { data: { branch_id: AIRPORT, ticket_number: ticket } });
    expect(added.status()).toBe(201);
    // Poll interval is 3 s; allow a few cycles.
    await expect(tickets(page, "new").last()).toHaveText(ticket, { timeout: 10_000 });
    await expect(page.getByTestId("board-announcer")).toHaveText(formatMessage("en", "staff.board.announce.added", { number: ticket }));
    await expect(page.getByTestId("reconnecting")).toHaveText("");
  });

  test("AT-06 auditor: the board is visible with a 'Read-only' label", async ({ page }) => {
    await signIn(page, "alpha.auditor@example.test");
    await expect(page).toHaveURL(/\/staff$/);
    await page.goto(`/staff/${DOWNTOWN}`);
    await expect(page.getByTestId("read-only")).toContainText(en["staff.board.readOnly"]);
    await expect(tickets(page, "new")).toHaveText(["42"]);
  });

  test("an inactive branch loads read-only with a clear banner", async ({ page }) => {
    await signIn(page, "beta.cashier@example.test");
    await expect(page).toHaveURL(new RegExp(`/staff/${OLD_TOWN}$`));
    await expect(page.getByTestId("inactive-banner")).toHaveText(en["staff.board.inactive"]);
    await expect(tickets(page, "preparing")).toHaveText(["3"]);
  });
});

test.describe("FR-11 queue board (phone width)", () => {
  test.use({ locale: "en-US", viewport: { width: 390, height: 844 } });

  test("one column at a time with a tab bar showing counts", async ({ page }) => {
    await signIn(page, "alpha.cashier@example.test");
    const tabs = page.getByRole("group", { name: en["staff.board.columnsLabel"] });
    await expect(tabs.getByRole("button")).toHaveCount(3);
    await expect(page.getByTestId("column-new")).toBeVisible();
    await expect(page.getByTestId("column-ready")).toBeHidden();

    await tabs.getByRole("button", { name: new RegExp(en["staff.board.column.ready"]) }).click();
    await expect(page.getByTestId("column-ready")).toBeVisible();
    await expect(page.getByTestId("column-new")).toBeHidden();
    await expect(tabs.getByRole("button", { name: new RegExp(en["staff.board.column.ready"]) })).toHaveAttribute("aria-pressed", "true");
  });
});

test.describe("FR-18 queue board in Arabic", () => {
  test.use({ locale: "en-US", viewport: { width: 1024, height: 768 } });

  test("a saved Arabic preference gives a right-to-left board with readable numbers", async ({ page }) => {
    await signIn(page, "alpha.kitchen@example.test");
    await expect(page.locator("html")).toHaveAttribute("dir", "rtl");
    await expect(page.getByTestId("column-new").getByRole("heading", { level: 2 })).toContainText(ar["staff.board.column.new"]);
    await expect(tickets(page, "new")).toHaveText(["42"]);
    await expect(tickets(page, "new").first()).toHaveAttribute("dir", "ltr");
  });
});

test.describe("AT-11 board read route", () => {
  test.use({ locale: "en-US" });

  test("no session: 401 fixed body; another tenant's branch and an unknown id: identical 404; ETag gives 304", async ({ page, request }) => {
    const anonymous = await request.get(`/api/staff/branches/${DOWNTOWN}/orders`);
    expect(anonymous.status()).toBe(401);
    expect(await anonymous.text()).toBe('{"error":"UNAUTHORIZED"}');

    await signIn(page, "alpha.cashier@example.test");
    await expect(page).toHaveURL(new RegExp(`/staff/${DOWNTOWN}$`));
    const other = await page.request.get(`/api/staff/branches/${BETA_MALL}/orders`);
    const unknown = await page.request.get("/api/staff/branches/20000000-0000-4000-8000-0000000000ff/orders");
    expect([other.status(), unknown.status()]).toEqual([404, 404]);
    expect(await other.text()).toBe(await unknown.text());

    const fresh = await page.request.get(`/api/staff/branches/${DOWNTOWN}/orders`);
    expect(fresh.status()).toBe(200);
    expect(fresh.headers()["cache-control"]).toBe("no-store");
    const body = await fresh.json();
    expect(body.pollAfterMs).toBe(3000);
    expect(Object.keys(body.orders[0]).sort()).toEqual(["createdAt", "id", "readyAt", "source", "status", "ticketNumber", "updatedAt", "version"]);
    const again = await page.request.get(`/api/staff/branches/${DOWNTOWN}/orders`, { headers: { "if-none-match": fresh.headers()["etag"] ?? "" } });
    expect(again.status()).toBe(304);
  });
});
