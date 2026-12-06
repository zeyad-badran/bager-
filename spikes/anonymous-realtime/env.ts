/**
 * Loads the LOCAL Supabase connection values from the git-ignored spikes/anonymous-realtime/.env.local
 * (written from `supabase status -o env`, see README).
 *
 * Module:   spikes/anonymous-realtime (THROWAWAY, never imported by product code)
 * Serves:   FR-13 · CLAUDE.md hard rule 2 (local values only; nothing committed)
 * Protects: refuses any API URL that is not on this machine, so the harness can never hit a hosted project.
 */
import { existsSync } from "node:fs";
import { fileURLToPath } from "node:url";

export interface LocalEnv {
  API_URL: string;
  ANON_KEY: string;
  SERVICE_ROLE_KEY: string;
  JWT_SECRET: string;
}

export const ENV_FILE = fileURLToPath(new URL(".env.local", import.meta.url));
const KEYS = ["API_URL", "ANON_KEY", "SERVICE_ROLE_KEY", "JWT_SECRET"] as const;
const LOCAL_HOST = /^http:\/\/(127\.0\.0\.1|localhost):\d+$/;

/** Returns the values, or null when the file is missing. Throws if the URL is not local. */
export function readLocalEnv(): LocalEnv | null {
  if (!existsSync(ENV_FILE)) return null;
  process.loadEnvFile(ENV_FILE);
  const values = Object.fromEntries(KEYS.map((key) => [key, process.env[key] ?? ""])) as unknown as LocalEnv;
  const missing = KEYS.filter((key) => !values[key]);
  if (missing.length > 0) throw new Error(`${ENV_FILE} is missing ${missing.join(", ")}`);
  if (!LOCAL_HOST.test(values.API_URL)) throw new Error("API_URL must be a local stack (http://127.0.0.1:<port>)");
  return values;
}
