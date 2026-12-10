/**
 * dispatch-notifications Edge Function (thin): check the shared secret, run one dispatcher loop, answer counts.
 * Started by the outbox trigger (pg_net) and by the pg_cron sweep; never by a browser.
 *
 * Module:   notifications (dispatch-notifications Edge Function)
 * Serves:   FR-12, AT-05, AT-07 · blueprint §7.4 · ADR-0004 (Accepted: trigger + pg_net + Edge Function + pg_cron)
 *           · slice 06a item 2
 * Protects: SECURITY: every request without the exact x-dispatch-secret gets the same 401 with no detail; the
 *           answer is a small JSON of counts (no ids, endpoints or ticket numbers). Missing configuration answers
 *           503 and sends nothing (fail closed). Secrets come from the function's environment and are never logged.
 *
 * Env: DISPATCH_SECRET, VAPID_PUBLIC_KEY, VAPID_PRIVATE_KEY, VAPID_SUBJECT (function secrets);
 *      SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY (provided by the platform).
 */
import { runDispatch } from "../_shared/dispatcher.ts";
import { isDispatchSecretValid } from "../_shared/secret.ts";
import { PUSH_SETTINGS } from "../_shared/settings.ts";
import { createWebPushSender } from "./send-web-push.ts";
import { createSupabaseRepository } from "./supabase-repository.ts";

/** The trigger and the sweep send {"reason":"outbox"|"sweep"}; anything bigger is not ours. */
const BODY_MAX_BYTES = 256;

function json(status: number, body: Record<string, unknown>): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" },
  });
}

/** true only for the pg_cron sweep's body; any other or unreadable body is a trigger call. */
async function isSweep(request: Request): Promise<boolean> {
  const text = await request.text().catch(() => "");
  if (new TextEncoder().encode(text).length > BODY_MAX_BYTES) return false;
  try {
    const body: unknown = JSON.parse(text);
    return typeof body === "object" && body !== null && (body as Record<string, unknown>).reason === "sweep";
  } catch {
    return false;
  }
}

Deno.serve(async (request: Request): Promise<Response> => {
  if (!(await isDispatchSecretValid(request.headers.get("x-dispatch-secret"), Deno.env.get("DISPATCH_SECRET")))) {
    return json(401, { error: "UNAUTHORIZED" });
  }
  if (request.method !== "POST") return json(405, { error: "METHOD_NOT_ALLOWED" });

  const subject = Deno.env.get("VAPID_SUBJECT");
  const publicKey = Deno.env.get("VAPID_PUBLIC_KEY");
  const privateKey = Deno.env.get("VAPID_PRIVATE_KEY");
  if (!subject || !publicKey || !privateKey) {
    console.error(JSON.stringify({ event: "dispatch_not_configured" }));
    return json(503, { error: "NOT_CONFIGURED" });
  }

  try {
    const counts = await runDispatch({
      repository: createSupabaseRepository(Deno.env),
      sender: createWebPushSender({ subject, publicKey, privateKey }, PUSH_SETTINGS.sendTimeoutMs),
      settings: PUSH_SETTINGS,
      sweep: await isSweep(request),
      now: () => Date.now(),
      random: Math.random,
      log: (line) => console.log(line),
    });
    return json(200, { ...counts });
  } catch (error) {
    // Error class only: never a message that could carry a URL or key.
    console.error(JSON.stringify({ event: "dispatch_failed", error: error instanceof Error ? error.name : "unknown" }));
    return json(503, { error: "UNAVAILABLE" });
  }
});
