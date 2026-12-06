/**
 * Minimal HS256 JWT signing and checking with node:crypto, and the customer session token used by all three options.
 *
 * Module:   spikes/anonymous-realtime (THROWAWAY, never imported by product code)
 * Serves:   AT-03, AT-04 · ADR-0006 ("reads go through server routes with a signed, revocable session token")
 * Protects: only HS256 is accepted (no "alg: none"); every token must expire; signatures are compared in constant time.
 *           The token carries a session id, never a secret: revocation happens on the session row.
 */
import { createHmac, timingSafeEqual } from "node:crypto";

export type Claims = Record<string, unknown>;
export type Verified = { ok: true; claims: Claims & { exp: number } } | { ok: false };

const HEADER = { alg: "HS256", typ: "JWT" };
const MS_PER_SECOND = 1000;

function encode(value: unknown): string {
  return Buffer.from(JSON.stringify(value)).toString("base64url");
}

function sign(input: string, secret: string): string {
  return createHmac("sha256", secret).update(input).digest("base64url");
}

/** Signs `claims` as an HS256 JWT. */
export function signJwt(claims: Claims, secret: string): string {
  const unsigned = `${encode(HEADER)}.${encode(claims)}`;
  return `${unsigned}.${sign(unsigned, secret)}`;
}

function parse(part: string): Claims | null {
  try {
    const value: unknown = JSON.parse(Buffer.from(part, "base64url").toString("utf8"));
    return typeof value === "object" && value !== null && !Array.isArray(value) ? (value as Claims) : null;
  } catch {
    return null;
  }
}

/** Checks signature, algorithm and expiry. Any problem gives the same `{ ok: false }` (no reason leaks to callers). */
export function verifyJwt(token: string, secret: string, nowMs = Date.now()): Verified {
  const parts = token.split(".");
  if (parts.length !== 3) return { ok: false };
  const [header, payload, signature] = parts as [string, string, string];
  if (parse(header)?.alg !== "HS256") return { ok: false };
  const expected = Buffer.from(sign(`${header}.${payload}`, secret));
  const actual = Buffer.from(signature);
  if (expected.length !== actual.length || !timingSafeEqual(expected, actual)) return { ok: false };
  const claims = parse(payload);
  if (!claims || typeof claims.exp !== "number" || claims.exp * MS_PER_SECOND <= nowMs) return { ok: false };
  return { ok: true, claims: claims as Claims & { exp: number } };
}

export interface CustomerTokenInput {
  sessionId: string;
  orderId: string;
  ttlSeconds: number;
}

/**
 * The token a claimed device holds. `role: "anon"` so that, presented to Supabase, it grants nothing beyond the public
 * anon key; `sid` is what the server route and the Realtime policy look up; `oid` only tells the client which topic to
 * join (it is never trusted for access). Signed with the project's JWT secret so Realtime (option C) accepts it too.
 */
export function mintCustomerToken(input: CustomerTokenInput, secret: string, nowMs = Date.now()): string {
  const iat = Math.floor(nowMs / MS_PER_SECOND);
  return signJwt({ role: "anon", sid: input.sessionId, oid: input.orderId, iat, exp: iat + input.ttlSeconds }, secret);
}
