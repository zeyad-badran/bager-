#!/usr/bin/env node
/**
 * Generate a THROWAWAY local VAPID key pair for push notifications (dependency-free: Node's crypto).
 *
 * Module:   tooling (repo root)
 * Serves:   FR-12 · slice 06a item 5 (local development secrets) · CLAUDE.md hard rule 2 (no real credentials)
 *
 * Writes the pair (and a random DISPATCH_SECRET, if none is set) into the git-ignored supabase/functions/.env for
 * `supabase functions serve --env-file supabase/functions/.env`, writes the PUBLIC key into apps/web/.env.local,
 * and prints ONLY the public key. Other lines in both files are kept as they are and never printed.
 *
 * It refuses to run when the target looks hosted: any SUPABASE_URL / NEXT_PUBLIC_SUPABASE_URL in those files or in
 * the environment that is not a loopback address. (A `supabase link` for `db push` alone does not count: the files
 * written here are only read by the local stack.) An existing pair is kept unless `--force` is given, because a new
 * pair silently breaks every local subscription. Hosted keys are created by the product owner, never by this script.
 */
import { generateKeyPairSync, randomBytes } from "node:crypto";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const URL_NAMES = ["SUPABASE_URL", "NEXT_PUBLIC_SUPABASE_URL"];
const LOOPBACK_HOSTS = new Set(["localhost", "127.0.0.1", "[::1]", "host.docker.internal", "kong"]);
const DISPATCH_SECRET_BYTES = 32;
/** Contact address for the push services. Apple answers 403 to an `.invalid` address; this one worked on a real iPhone. */
export const LOCAL_SUBJECT = "mailto:web-push-spike@example.com";

/** base64url without padding (RFC 7515 §2), the encoding the Push API and web-push use for keys. */
function base64url(buffer) {
  return Buffer.from(buffer).toString("base64").replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

/** A fresh P-256 pair: public = uncompressed point (65 bytes, starts with 0x04), private = the 32-byte scalar. */
export function generateVapidKeys() {
  const { publicKey, privateKey } = generateKeyPairSync("ec", { namedCurve: "prime256v1" });
  const jwk = publicKey.export({ format: "jwk" });
  const point = Buffer.concat([Buffer.from([4]), Buffer.from(jwk.x, "base64url"), Buffer.from(jwk.y, "base64url")]);
  return { publicKey: base64url(point), privateKey: privateKey.export({ format: "jwk" }).d };
}

/** Parse KEY=value lines (comments and blanks ignored); values are never logged. */
export function parseEnv(text) {
  const values = new Map();
  for (const line of text.split(/\r?\n/)) {
    const match = line.match(/^\s*([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*)$/);
    if (match) values.set(match[1], match[2].trim().replace(/^(["'])(.*)\1$/, "$2"));
  }
  return values;
}

/** Set or add each KEY=value, keeping every other line (and its order) untouched. */
export function upsertEnv(text, updates) {
  const pending = new Map(Object.entries(updates));
  const lines = text === "" ? [] : text.replace(/\r?\n$/, "").split(/\r?\n/);
  const out = lines.map((line) => {
    const key = line.match(/^\s*([A-Za-z_][A-Za-z0-9_]*)\s*=/)?.[1];
    if (key === undefined || !pending.has(key)) return line;
    const value = pending.get(key);
    pending.delete(key);
    return `${key}=${value}`;
  });
  for (const [key, value] of pending) out.push(`${key}=${value}`);
  return out.join("\n") + "\n";
}

/** True when a Supabase URL points anywhere but this machine or the local Docker network. */
export function looksHosted(url) {
  if (url === undefined || url === "") return false;
  try {
    return !LOOPBACK_HOSTS.has(new URL(url).hostname.toLowerCase()); // IPv6 hostnames keep their brackets: "[::1]"
  } catch {
    return true; // unparseable: refuse rather than guess
  }
}

/** The names (never the values) of every Supabase URL that looks hosted. */
export function hostedTargets(sources) {
  return sources.flatMap(({ label, values }) =>
    URL_NAMES.filter((name) => looksHosted(values.get(name))).map((name) => `${name} in ${label}`),
  );
}

function readText(file) {
  return existsSync(file) ? readFileSync(file, "utf8") : "";
}

function main() {
  const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
  const functionsEnv = path.join(repoRoot, "supabase", "functions", ".env");
  const webEnv = path.join(repoRoot, "apps", "web", ".env.local");
  const force = process.argv.includes("--force");

  const functionsText = readText(functionsEnv);
  const webText = readText(webEnv);
  const functionsValues = parseEnv(functionsText);
  const hosted = hostedTargets([
    { label: "supabase/functions/.env", values: functionsValues },
    { label: "apps/web/.env.local", values: parseEnv(webText) },
    { label: "the environment", values: new Map(URL_NAMES.map((name) => [name, process.env[name]])) },
  ]);
  if (hosted.length > 0) {
    console.error(`Refusing: the target looks like a hosted project (${hosted.join(", ")}). Local keys only.`);
    process.exit(1);
  }
  if (functionsValues.get("VAPID_PRIVATE_KEY") && !force) {
    console.error("A local VAPID pair already exists in supabase/functions/.env. Re-run with --force to replace it.");
    process.exit(1);
  }

  const keys = generateVapidKeys();
  const functionsUpdates = { VAPID_PUBLIC_KEY: keys.publicKey, VAPID_PRIVATE_KEY: keys.privateKey };
  if (!functionsValues.get("VAPID_SUBJECT")) functionsUpdates.VAPID_SUBJECT = LOCAL_SUBJECT;
  if (!functionsValues.get("DISPATCH_SECRET")) functionsUpdates.DISPATCH_SECRET = base64url(randomBytes(DISPATCH_SECRET_BYTES));

  writeFileSync(functionsEnv, upsertEnv(functionsText, functionsUpdates), { mode: 0o600 });
  writeFileSync(webEnv, upsertEnv(webText, { VAPID_PUBLIC_KEY: keys.publicKey }), { mode: 0o600 });
  console.log(keys.publicKey);
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) main();
