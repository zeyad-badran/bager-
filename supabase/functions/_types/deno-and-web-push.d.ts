/**
 * Type declarations so `tsc` (pnpm typecheck) can check the Edge Function strictly without Deno installed: the two
 * Deno globals the function uses, and the one web-push 3.6.7 call it makes. Written by hand because the only
 * approved new dependency is web-push itself (no @types packages). Deno ignores this file at run time.
 *
 * Module:   notifications (supabase/functions typecheck support)
 * Serves:   FR-12 · docs/code-style.md §4 (strict TypeScript) · slice 06a item 2
 */
declare namespace Deno {
  function serve(handler: (request: Request) => Response | Promise<Response>): unknown;
  const env: { get(name: string): string | undefined };
}

declare module "npm:web-push@3.6.7" {
  interface PushSubscription {
    endpoint: string;
    keys: { p256dh: string; auth: string };
  }

  interface RequestOptions {
    vapidDetails: { subject: string; publicKey: string; privateKey: string };
    TTL: number;
    urgency: "very-low" | "low" | "normal" | "high";
    topic: string;
    contentEncoding: "aes128gcm";
  }

  /** What generateRequestDetails returns: the encrypted body and the signed headers, not yet sent. */
  interface RequestDetails {
    method: string;
    headers: Record<string, string>;
    body: Uint8Array<ArrayBuffer>;
    endpoint: string;
  }

  interface WebPush {
    generateRequestDetails(subscription: PushSubscription, payload: string, options: RequestOptions): RequestDetails;
  }

  const webpush: WebPush;
  export default webpush;
}
