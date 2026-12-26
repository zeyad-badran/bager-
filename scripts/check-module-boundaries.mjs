#!/usr/bin/env node
/**
 * Module boundary and header checker (dependency-free).
 *
 * Serves:   docs/code-style.md §1 (header on every file) and §3 (layering),
 *           CLAUDE.md "Stack": each module under apps/web/src/modules/<name> exposes a public
 *           index.ts and other modules import ONLY through it.
 *
 * Five checks, all run by `pnpm check:boundaries` and by CI:
 *   1. BOUNDARY  A file may import another module only through that module's `index`
 *                (`../orders`, never `../orders/state-machine`). Product code must never
 *                import from `spikes/` (spikes are throwaway).
 *   2. HEADER    Every .ts/.tsx source file (apps/*​/src and supabase/functions) starts with a block comment
 *                that has a `Module:` line and a `Serves:` line, so any file can be traced to its
 *                requirement in one glance.
 *   3. SERVICE-KEY  Only the claims repository, and in the Edge Functions only the dispatcher repository, may
 *                import `@supabase/supabase-js` (also as `npm:`/`jsr:`) or name `SUPABASE_SERVICE_ROLE_KEY`
 *                (slice 03 item 3; slice 06a item 4: one file per runtime holds the service client).
 *   4. USER-CLIENT  Only `staff-access/supabase-user-client.ts` may import `@supabase/ssr` (slice 04 item 1:
 *                one file creates the staff user-session client), and customer code (the claims module and
 *                the customer pages and routes) never imports the staff-access module.
 *   5. STAFF-WRITE  Staff code (the staff-access module, app/staff, app/api/staff) never writes a table directly
 *                (`.from(...).insert/update/upsert/delete`): order writes go through create_manual_order() and
 *                transition_order() only (slice 05 item 1, FR-10, AT-09). One exception (slice 07b): the management
 *                repository may write `branches` and `memberships`, whose RLS policies were made for that.
 *
 * The logic lives in `findViolations` so it can be unit-tested (see the .test.mjs next to this
 * file); running the script directly prints the violations and exits 1 if there are any.
 */
import { readdirSync, readFileSync, statSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const SOURCE_EXTENSIONS = [".ts", ".tsx"];
const ENTRY_FILE_NAMES = new Set(["", "index"]);

/** Recursively list source files under `dir`; returns [] if the folder does not exist. */
function listSourceFiles(dir) {
  let entries;
  try {
    entries = readdirSync(dir);
  } catch {
    return [];
  }
  return entries.flatMap((name) => {
    if (name === "node_modules" || name.startsWith(".")) return [];
    const full = path.join(dir, name);
    if (statSync(full).isDirectory()) return listSourceFiles(full);
    return SOURCE_EXTENSIONS.includes(path.extname(name)) ? [full] : [];
  });
}

/** Remove comments so words like "import ... from" inside a comment cannot be mistaken for code. */
function stripComments(source) {
  return source.replace(/\/\*[\s\S]*?\*\//g, "").replace(/^\s*\/\/.*$/gm, "");
}

/** Every module specifier a file imports, re-exports or dynamically imports. */
function importSpecifiers(source) {
  const code = stripComments(source);
  const patterns = [
    /\b(?:import|export)\s[^'";]*?\sfrom\s*['"]([^'"]+)['"]/g, // import x from "y" / export * from "y"
    /\bimport\s*['"]([^'"]+)['"]/g, //                           import "y"
    /\bimport\(\s*['"]([^'"]+)['"]\s*\)/g, //                    import("y")
  ];
  return patterns.flatMap((pattern) => [...code.matchAll(pattern)].map((match) => match[1]));
}

/**
 * Turn an import specifier into an absolute path inside the repo, or null for packages
 * (`node:test`, `react`, ...) that are none of our business here.
 */
function resolveLocal(specifier, importerFile, modulesRoot) {
  if (specifier.startsWith(".")) return path.resolve(path.dirname(importerFile), specifier);
  const alias = specifier.match(/^@\/modules\/(.+)$/); // optional "@/modules/..." path alias
  if (alias) return path.join(modulesRoot, alias[1]);
  return null;
}

/** Name of the module a path belongs to, or null if the path is outside `modulesRoot`. */
function moduleOf(absolutePath, modulesRoot) {
  const relative = path.relative(modulesRoot, absolutePath);
  if (relative.startsWith("..") || path.isAbsolute(relative)) return null;
  return relative.split(path.sep)[0] ?? null;
}

function checkBoundaries(file, source, repoRoot, modulesRoot) {
  const violations = [];
  const importerModule = moduleOf(file, modulesRoot);
  const spikesRoot = path.join(repoRoot, "spikes");

  for (const specifier of importSpecifiers(source)) {
    const target = resolveLocal(specifier, file, modulesRoot);
    if (target === null) continue;

    if (target === spikesRoot || target.startsWith(spikesRoot + path.sep)) {
      violations.push({ file, rule: "BOUNDARY", message: `imports from spikes/ ("${specifier}"); spikes are throwaway` });
      continue;
    }

    const targetModule = moduleOf(target, modulesRoot);
    if (targetModule === null || targetModule === importerModule) continue;

    const rest = path.relative(path.join(modulesRoot, targetModule), target).replace(/\.(ts|tsx|js|mjs)$/, "");
    if (!ENTRY_FILE_NAMES.has(rest)) {
      violations.push({
        file,
        rule: "BOUNDARY",
        message: `reaches into module "${targetModule}" via "${specifier}"; import "../${targetModule}" instead`,
      });
    }
  }
  return violations;
}

/** The files allowed to create the Supabase client and read the service-role key (slice 03, slice 06a), from the repo root. */
const SERVICE_CLIENT_FILES = [
  path.join("apps", "web", "src", "modules", "claims", "supabase-claims-repository.ts"),
  path.join("supabase", "functions", "dispatch-notifications", "supabase-repository.ts"),
];
const SERVICE_CLIENT_FILE = SERVICE_CLIENT_FILES.join(" or ");
const SERVICE_CLIENT_PACKAGE = "@supabase/supabase-js";
const SERVICE_KEY_NAME = /SUPABASE_SERVICE_ROLE_KEY/;

/** "npm:@supabase/supabase-js@2/x" and "jsr:..." name the same package as "@supabase/supabase-js/x" (Deno specifiers). */
function packageOf(specifier) {
  const bare = specifier.replace(/^(?:npm|jsr):/, "");
  return bare.replace(/^(@[^/@]+\/[^/@]+)@[^/]*/, "$1");
}

function checkServiceKey(file, source, repoRoot) {
  if (SERVICE_CLIENT_FILES.includes(path.relative(repoRoot, file))) return [];
  const violations = [];
  const importsClient = importSpecifiers(source).map(packageOf).some(
    (specifier) => specifier === SERVICE_CLIENT_PACKAGE || specifier.startsWith(SERVICE_CLIENT_PACKAGE + "/"),
  );
  if (importsClient) {
    violations.push({ file, rule: "SERVICE-KEY", message: `imports ${SERVICE_CLIENT_PACKAGE}; only ${SERVICE_CLIENT_FILE} may` });
  }
  if (SERVICE_KEY_NAME.test(stripComments(source))) {
    violations.push({ file, rule: "SERVICE-KEY", message: `names SUPABASE_SERVICE_ROLE_KEY; only ${SERVICE_CLIENT_FILE} may` });
  }
  return violations;
}

/** The one file allowed to create the staff user-session client (slice 04). */
const USER_CLIENT_FILE = path.join("modules", "staff-access", "supabase-user-client.ts");
const USER_CLIENT_PACKAGE = "@supabase/ssr";
const STAFF_MODULE = "staff-access";
/** Customer code, relative to apps/web/src: it must never reach the staff user session. */
const CUSTOMER_PATHS = [
  path.join("modules", "claims"),
  path.join("app", "api", "customer"),
  path.join("app", "b"),
  path.join("app", "order"),
];

function checkUserClient(file, source, srcRoot, modulesRoot) {
  const violations = [];
  const specifiers = importSpecifiers(source);
  const importsSsr = specifiers.some((s) => s === USER_CLIENT_PACKAGE || s.startsWith(USER_CLIENT_PACKAGE + "/"));
  if (importsSsr && !file.endsWith(path.sep + USER_CLIENT_FILE)) {
    violations.push({ file, rule: "USER-CLIENT", message: `imports ${USER_CLIENT_PACKAGE}; only ${USER_CLIENT_FILE} may` });
  }
  const relative = path.relative(srcRoot, file);
  const isCustomerCode = CUSTOMER_PATHS.some((p) => relative === p || relative.startsWith(p + path.sep));
  const importsStaff = specifiers.some((s) => {
    const target = resolveLocal(s, file, modulesRoot);
    return target !== null && moduleOf(target, modulesRoot) === STAFF_MODULE;
  });
  if (isCustomerCode && importsStaff) {
    violations.push({ file, rule: "USER-CLIENT", message: "customer code imports the staff-access module" });
  }
  return violations;
}

/** Staff code, relative to apps/web/src (slice 05). */
const STAFF_PATHS = [path.join("modules", STAFF_MODULE), path.join("app", "staff"), path.join("app", "api", "staff")];
/** A direct table write in a supabase-js chain, e.g. `client.from("orders").update(...)` (newlines allowed). */
const TABLE_WRITE = /\.from\(\s*(["'`])([^"'`]+)\1\s*\)\s*\.\s*(insert|update|upsert|delete)\s*\(/g;
/** The one staff file with direct writes, and its only tables (FR-02, FR-03: policies of migration 20261120100500). */
const MANAGE_REPOSITORY_FILE = path.join("modules", STAFF_MODULE, "manage", "manage-repository.ts");
const MANAGE_REPOSITORY_TABLES = new Set(["branches", "memberships"]);

function checkStaffWrites(file, source, srcRoot) {
  const relative = path.relative(srcRoot, file);
  const isStaffCode = STAFF_PATHS.some((p) => relative === p || relative.startsWith(p + path.sep));
  if (!isStaffCode) return [];
  const isAllowed = (table) => relative === MANAGE_REPOSITORY_FILE && MANAGE_REPOSITORY_TABLES.has(table);
  return [...stripComments(source).matchAll(TABLE_WRITE)]
    .filter(([, , table]) => !isAllowed(table))
    .map(([, , table, verb]) => ({ file, rule: "STAFF-WRITE", message: `writes ${table} directly (.${verb}); use the database functions (slice 05, slice 07b)` }));
}

function checkHeader(file, source) {
  const header = source.match(/^(?:#!.*\n)?\s*\/\*\*[\s\S]*?\*\//)?.[0];
  if (!header) return [{ file, rule: "HEADER", message: "missing header comment (docs/code-style.md §1)" }];
  const missing = ["Module:", "Serves:"].filter((label) => !header.includes(label));
  return missing.map((label) => ({ file, rule: "HEADER", message: `header comment lacks a "${label}" line` }));
}

/**
 * Check every source file under `<repoRoot>/apps/*​/src`, and the Edge Functions under `<repoRoot>/supabase/functions`
 * (HEADER and SERVICE-KEY only: they are not part of the Next.js module graph).
 * @returns {{file: string, rule: "BOUNDARY" | "HEADER" | "SERVICE-KEY" | "USER-CLIENT" | "STAFF-WRITE", message: string}[]}
 */
export function findViolations(repoRoot) {
  const appsDir = path.join(repoRoot, "apps");
  const modulesRoot = path.join(appsDir, "web", "src", "modules");
  let apps = [];
  try {
    apps = readdirSync(appsDir);
  } catch {
    /* no apps folder yet: nothing to check */
  }

  const functionViolations = listSourceFiles(path.join(repoRoot, "supabase", "functions")).flatMap((file) => {
    const source = readFileSync(file, "utf8");
    return [...checkHeader(file, source), ...checkServiceKey(file, source, repoRoot)];
  });

  const appViolations = apps
    .flatMap((app) => listSourceFiles(path.join(appsDir, app, "src")))
    .flatMap((file) => {
      const source = readFileSync(file, "utf8");
      return [
        ...checkBoundaries(file, source, repoRoot, modulesRoot),
        ...checkHeader(file, source),
        ...checkServiceKey(file, source, repoRoot),
        ...checkUserClient(file, source, path.join(appsDir, "web", "src"), modulesRoot),
        ...checkStaffWrites(file, source, path.join(appsDir, "web", "src")),
      ];
    });
  return [...appViolations, ...functionViolations];
}

function main() {
  const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
  const violations = findViolations(repoRoot);
  if (violations.length === 0) {
    console.log("Module boundaries, file headers, service-key and user-client confinement, no unlisted direct staff writes: OK");
    return;
  }
  for (const v of violations) {
    console.error(`${v.rule}  ${path.relative(repoRoot, v.file)}: ${v.message}`);
  }
  console.error(`\n${violations.length} violation(s). See docs/code-style.md.`);
  process.exit(1);
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) main();
