/**
 * Playwright configuration for `pnpm e2e` (browser smoke tests).
 *
 * Module:   app shell (apps/web)
 * Serves:   ADR-0001 (Playwright) · FR-18 (LTR/RTL proven in a real browser) · slice 01b items 1 and 3
 *           · slice 03 item 6 (customer pages: FR-07, FR-09, FR-12, FR-13, AT-03, AT-04, AT-08)
 *           · slice 04 Acceptance (staff sign-in: FR-02, FR-03, AT-11, FR-18) · slice 05 (queue board: FR-11, AT-06, AT-11)
 *           · slice 06b item 7 (notification area: FR-12, AT-08, on a second server with push configured)
 *           · slice 07b (restaurant setup, branches, staff, password, printed QR: FR-01, FR-02, FR-03, FR-07)
 *
 * Runs against a production build (`next build` + `next start`) so the test sees what users would
 * get, not the dev server. Chromium only: Web Push on real
 * phones is checked by hand (docs/manual-test-notifications.md section 4).
 *
 * No database: the app's SUPABASE_URL points at e2e/support/fake-supabase.mjs, an in-memory stand-in for
 * the customer functions, and NEXT_PUBLIC_SUPABASE_URL at e2e/support/fake-staff-auth.mjs, a stand-in for
 * Supabase Auth and the staff tables. NEXT_PUBLIC_ values are built into the bundle, so the build below uses them.
 * Two app servers share one build: the first has NO push key (every older test runs there, so it also proves the page is
 * unchanged without push), the second has a throwaway VAPID PUBLIC key; its private half is dropped at once.
 * The values below are throwaway TEST values, not credentials: the fakes ignore the service and anon keys, and
 * the claim server key is random for every run and never written anywhere.
 */
import { createECDH, randomBytes } from "node:crypto";
import { defineConfig, devices } from "@playwright/test";
import FAKE from "./e2e/support/fake-data.json";
import FAKE_STAFF from "./e2e/support/fake-staff-data.json";

/** Port for the test server; not 3000, so a running `pnpm dev` does not collide with the tests. */
const E2E_PORT = 3100;
const BASE_URL = `http://127.0.0.1:${E2E_PORT}`;
const FAKE_SUPABASE_URL = `http://127.0.0.1:${FAKE.port}`;
const FAKE_STAFF_URL = `http://127.0.0.1:${FAKE_STAFF.port}`;
/** `next build` on a cold CI runner can take a couple of minutes. */
const SERVER_START_TIMEOUT_MS = 180_000;
/** tokens.ts requires at least 32 bytes; 48 random bytes in base64 is 64 characters. */
const TEST_CLAIM_KEY_BYTES = 48;

const CLAIM_ENV = {
  SUPABASE_URL: FAKE_SUPABASE_URL,
  SUPABASE_SERVICE_ROLE_KEY: "e2e-fake-service-role",
  CLAIM_SERVER_KEY: randomBytes(TEST_CLAIM_KEY_BYTES).toString("base64"),
  NEXT_PUBLIC_SUPABASE_URL: FAKE_STAFF_URL,
  NEXT_PUBLIC_SUPABASE_ANON_KEY: "e2e-fake-anon-key",
};
const THROWAWAY_VAPID_PUBLIC_KEY = createECDH("prime256v1").generateKeys("base64url");

export default defineConfig({
  testDir: "./e2e",
  forbidOnly: Boolean(process.env.CI),
  retries: process.env.CI ? 1 : 0,
  reporter: process.env.CI ? [["list"], ["html", { open: "never" }]] : "list",
  use: {
    baseURL: BASE_URL,
    trace: "retain-on-failure",
  },
  projects: [{ name: "chromium", use: { ...devices["Desktop Chrome"] } }],
  webServer: [
    {
      command: "node e2e/support/fake-supabase.mjs",
      url: `${FAKE_SUPABASE_URL}/health`,
      reuseExistingServer: !process.env.CI,
    },
    {
      command: "node e2e/support/fake-staff-auth.mjs",
      url: `${FAKE_STAFF_URL}/health`,
      reuseExistingServer: !process.env.CI,
    },
    {
      command: `pnpm build && pnpm start --port ${E2E_PORT}`,
      url: BASE_URL,
      reuseExistingServer: !process.env.CI,
      timeout: SERVER_START_TIMEOUT_MS,
      // Set, but empty: a developer's own .env.local cannot turn push on for this server.
      env: { ...CLAIM_ENV, VAPID_PUBLIC_KEY: "", PUBLIC_BASE_URL: BASE_URL },
    },
    {
      // Starts after the build above: Playwright starts these servers one after the other.
      command: `pnpm start --port ${FAKE.pushAppPort}`,
      url: `http://127.0.0.1:${FAKE.pushAppPort}`,
      reuseExistingServer: !process.env.CI,
      timeout: SERVER_START_TIMEOUT_MS,
      // Empty PUBLIC_BASE_URL: this server also proves that the QR page then prints nothing (slice 07b).
      env: { ...CLAIM_ENV, VAPID_PUBLIC_KEY: THROWAWAY_VAPID_PUBLIC_KEY, PUBLIC_BASE_URL: "" },
    },
  ],
});
