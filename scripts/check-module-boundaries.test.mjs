/**
 * Tests for the module boundary and header checker.
 *
 * Serves:   docs/code-style.md §1 and §3. Proves the checker can FAIL, not only pass:
 *           a checker that never complains would look identical to a working one.
 */
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterAll, describe, it } from "vitest";
import { findViolations } from "./check-module-boundaries.mjs";

const HEADER = "/**\n * Fixture.\n *\n * Module:   x\n * Serves:   FR-01\n */\n";
const roots = [];

/** Build a throwaway repo with the given { "relative/path.ts": "source" } files. */
function makeRepo(files) {
  const root = mkdtempSync(path.join(tmpdir(), "bager-boundaries-"));
  roots.push(root);
  for (const [relative, source] of Object.entries(files)) {
    const full = path.join(root, relative);
    mkdirSync(path.dirname(full), { recursive: true });
    writeFileSync(full, source);
  }
  return root;
}

afterAll(() => roots.forEach((root) => rmSync(root, { recursive: true, force: true })));

const M = "apps/web/src/modules";

describe("module boundaries", () => {
  it("allows importing another module through its index", () => {
    const root = makeRepo({
      [`${M}/orders/index.ts`]: HEADER + "export const a = 1;\n",
      [`${M}/queue/index.ts`]: HEADER + 'import { a } from "../orders";\nexport const b = a;\n',
    });
    assert.deepEqual(findViolations(root), []);
  });

  it("allows files inside one module to import each other freely", () => {
    const root = makeRepo({
      [`${M}/orders/index.ts`]: HEADER + 'export { a } from "./internal";\n',
      [`${M}/orders/internal.ts`]: HEADER + "export const a = 1;\n",
    });
    assert.deepEqual(findViolations(root), []);
  });

  it("rejects a deep import into another module", () => {
    const root = makeRepo({
      [`${M}/orders/index.ts`]: HEADER + 'export { a } from "./internal";\n',
      [`${M}/orders/internal.ts`]: HEADER + "export const a = 1;\n",
      [`${M}/queue/index.ts`]: HEADER + 'import { a } from "../orders/internal";\nexport const b = a;\n',
    });
    const violations = findViolations(root);
    assert.equal(violations.length, 1);
    assert.equal(violations[0].rule, "BOUNDARY");
    assert.match(violations[0].message, /orders/);
  });

  it("rejects a deep re-export too", () => {
    const root = makeRepo({
      [`${M}/orders/internal.ts`]: HEADER + "export const a = 1;\n",
      [`${M}/queue/index.ts`]: HEADER + 'export { a } from "../orders/internal";\n',
    });
    assert.equal(findViolations(root).filter((v) => v.rule === "BOUNDARY").length, 1);
  });

  it("rejects code outside the modules folder that reaches into a module", () => {
    const root = makeRepo({
      [`${M}/orders/internal.ts`]: HEADER + "export const a = 1;\n",
      "apps/web/src/app/page.ts": HEADER + 'import { a } from "../modules/orders/internal";\nexport const b = a;\n',
    });
    assert.equal(findViolations(root).filter((v) => v.rule === "BOUNDARY").length, 1);
  });

  it("rejects product code importing from spikes/", () => {
    const root = makeRepo({
      "spikes/web-push/try.ts": "export const a = 1;\n",
      [`${M}/queue/index.ts`]: HEADER + 'import { a } from "../../../../../spikes/web-push/try";\nexport const b = a;\n',
    });
    assert.equal(findViolations(root).filter((v) => v.rule === "BOUNDARY").length, 1);
  });

  it("ignores import-looking text inside comments", () => {
    const root = makeRepo({
      [`${M}/orders/internal.ts`]: HEADER + "export const a = 1;\n",
      [`${M}/queue/index.ts`]: HEADER + '// import { a } from "../orders/internal";\nexport {};\n',
    });
    assert.deepEqual(findViolations(root), []);
  });
});

describe("file headers", () => {
  it("rejects a file without a header comment", () => {
    const root = makeRepo({ [`${M}/orders/index.ts`]: "export const a = 1;\n" });
    const violations = findViolations(root);
    assert.equal(violations.length, 1);
    assert.equal(violations[0].rule, "HEADER");
  });

  it("rejects a header that has no Serves line", () => {
    const root = makeRepo({ [`${M}/orders/index.ts`]: "/**\n * Module: x\n */\nexport const a = 1;\n" });
    const violations = findViolations(root);
    assert.equal(violations.length, 1);
    assert.match(violations[0].message, /Serves:/);
  });
});

describe("service client and service-role key (slice 03, rule SERVICE-KEY)", () => {
  const REPOSITORY = `${M}/claims/supabase-claims-repository.ts`;
  const CLIENT_IMPORT = 'import { createClient } from "@supabase/supabase-js";\nexport const c = createClient;\n';
  const KEY_READ = "export const k = process.env.SUPABASE_SERVICE_ROLE_KEY;\n";

  it("allows the claims repository to import the Supabase client and read the key", () => {
    const root = makeRepo({ [REPOSITORY]: HEADER + CLIENT_IMPORT + KEY_READ });
    assert.deepEqual(findViolations(root), []);
  });

  it("rejects any other file that imports @supabase/supabase-js", () => {
    const root = makeRepo({ [`${M}/orders/db.ts`]: HEADER + CLIENT_IMPORT });
    const violations = findViolations(root);
    assert.equal(violations.length, 1);
    assert.equal(violations[0].rule, "SERVICE-KEY");
  });

  it("rejects a sub-path or dynamic import of the client elsewhere", () => {
    const root = makeRepo({
      "apps/web/src/app/x.ts": HEADER + 'export const m = import("@supabase/supabase-js/dist/main");\n',
    });
    assert.equal(findViolations(root).filter((v) => v.rule === "SERVICE-KEY").length, 1);
  });

  it("rejects any other file that names SUPABASE_SERVICE_ROLE_KEY, including a NEXT_PUBLIC_ variant", () => {
    const root = makeRepo({
      [`${M}/claims/runtime.ts`]: HEADER + KEY_READ,
      "apps/web/src/app/page.tsx": HEADER + "export const k = process.env.NEXT_PUBLIC_SUPABASE_SERVICE_ROLE_KEY;\n",
    });
    assert.equal(findViolations(root).filter((v) => v.rule === "SERVICE-KEY").length, 2);
  });

  it("ignores the key name inside a comment", () => {
    const root = makeRepo({ [`${M}/claims/index.ts`]: HEADER + "// SUPABASE_SERVICE_ROLE_KEY stays in the repository\nexport {};\n" });
    assert.deepEqual(findViolations(root), []);
  });
});

describe("staff user-session client (slice 04, rule USER-CLIENT)", () => {
  const USER_CLIENT = `${M}/staff-access/supabase-user-client.ts`;
  const SSR_IMPORT = 'import { createServerClient } from "@supabase/ssr";\nexport const c = createServerClient;\n';

  it("allows the staff user-client file to import @supabase/ssr", () => {
    const root = makeRepo({ [USER_CLIENT]: HEADER + SSR_IMPORT });
    assert.deepEqual(findViolations(root), []);
  });

  it("rejects @supabase/ssr anywhere else, including elsewhere in staff-access and in the proxy", () => {
    const root = makeRepo({
      [`${M}/staff-access/staff-context.ts`]: HEADER + SSR_IMPORT,
      "apps/web/src/proxy.ts": HEADER + 'export const m = import("@supabase/ssr");\n',
    });
    const violations = findViolations(root).filter((v) => v.rule === "USER-CLIENT");
    assert.equal(violations.length, 2);
  });

  it("rejects customer code that imports the staff-access module (relative or alias)", () => {
    const root = makeRepo({
      [`${M}/staff-access/index.ts`]: HEADER + "export const s = 1;\n",
      [`${M}/claims/x.ts`]: HEADER + 'import { s } from "../staff-access";\nexport const y = s;\n',
      "apps/web/src/app/api/customer/order/route.ts": HEADER + 'import { s } from "@/modules/staff-access";\nexport const y = s;\n',
      "apps/web/src/app/b/[branchId]/page.tsx": HEADER + 'import { s } from "@/modules/staff-access";\nexport const y = s;\n',
      "apps/web/src/app/order/page.tsx": HEADER + 'import { s } from "@/modules/staff-access";\nexport const y = s;\n',
    });
    assert.equal(findViolations(root).filter((v) => v.rule === "USER-CLIENT").length, 4);
  });

  it("lets staff pages import the staff-access module", () => {
    const root = makeRepo({
      [`${M}/staff-access/index.ts`]: HEADER + "export const s = 1;\n",
      "apps/web/src/app/staff/page.tsx": HEADER + 'import { s } from "@/modules/staff-access";\nexport const y = s;\n',
    });
    assert.deepEqual(findViolations(root), []);
  });

  it("the service-role key stays confined to the claims repository, even inside the staff user client", () => {
    const root = makeRepo({ [USER_CLIENT]: HEADER + SSR_IMPORT + "export const k = process.env.SUPABASE_SERVICE_ROLE_KEY;\n" });
    const rules = findViolations(root).map((v) => v.rule);
    assert.deepEqual(rules, ["SERVICE-KEY"]);
  });
});
