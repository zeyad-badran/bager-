/**
 * Session tokens, the server key and the HMAC hasher.
 *
 * Module:   claims
 * Serves:   FR-08, FR-09, AT-03 · ADR-0006 (signed, revocable session token; store only hashes)
 *           · blueprint §14.1, §14.2 · slice 03 item 2
 * Protects: the database never sees a raw token, IP address or device id: only HMAC-SHA256 under
 *           CLAIM_SERVER_KEY. Without a strong key nothing is hashed at all (fails closed).
 *
 * SECURITY: CLAIM_SERVER_KEY is a server-only environment variable (never NEXT_PUBLIC_, never committed).
 * Generate one locally with `openssl rand -base64 48`. Rotating it ends every live session.
 */
import { createHmac, randomBytes, timingSafeEqual } from "node:crypto";

/** 256-bit session tokens and device ids (claim-token spike: >= 128 bits; 256 by default). */
export const SESSION_TOKEN_BYTES = 32;
/** HMAC-SHA256 keys shorter than the hash output weaken it; require at least 32 bytes. */
export const MIN_SERVER_KEY_BYTES = 32;
/** base64url of 32 bytes is exactly 43 characters with no padding. */
const TOKEN_PATTERN = /^[A-Za-z0-9_-]{43}$/;

/** Domain-separation labels, so a value hashed as one kind can never match another kind. */
const HASH_LABEL = { session: "bager:session\u0000", device: "bager:device\u0000", ip: "bager:ip\u0000" } as const;

/** CLAIM_SERVER_KEY is missing or too short. The message never contains the key. */
export class ClaimServerKeyError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "ClaimServerKeyError";
  }
}

/** A new random 256-bit token, base64url (43 characters). Used for session tokens and device ids. */
export function createRandomToken(): string {
  return randomBytes(SESSION_TOKEN_BYTES).toString("base64url");
}

/** True only for strings shaped exactly like createRandomToken() output (checked before hashing). */
export function isWellFormedToken(value: unknown): value is string {
  return typeof value === "string" && TOKEN_PATTERN.test(value);
}

/**
 * Read CLAIM_SERVER_KEY from an environment object.
 * @throws ClaimServerKeyError when it is missing or shorter than MIN_SERVER_KEY_BYTES (UTF-8 bytes).
 */
export function readClaimServerKey(env: Readonly<Record<string, string | undefined>>): Buffer {
  const value = env.CLAIM_SERVER_KEY;
  if (value === undefined || value === "") throw new ClaimServerKeyError("CLAIM_SERVER_KEY is not set");
  const key = Buffer.from(value, "utf8");
  if (key.length < MIN_SERVER_KEY_BYTES) {
    throw new ClaimServerKeyError(`CLAIM_SERVER_KEY must be at least ${MIN_SERVER_KEY_BYTES} bytes`);
  }
  return key;
}

/** HMAC-SHA256 under the server key, one function per kind of value. Every result is 32 bytes. */
export interface ClaimHasher {
  hashSessionToken(token: string): Buffer;
  hashDeviceId(deviceId: string): Buffer;
  hashIp(ip: string): Buffer;
}

/**
 * Build a hasher around a server key.
 * @throws ClaimServerKeyError when the key is shorter than MIN_SERVER_KEY_BYTES.
 */
export function createClaimHasher(key: Buffer): ClaimHasher {
  if (key.length < MIN_SERVER_KEY_BYTES) {
    throw new ClaimServerKeyError(`the claim server key must be at least ${MIN_SERVER_KEY_BYTES} bytes`);
  }
  const hmac = (label: string, value: string) => createHmac("sha256", key).update(label).update(value).digest();
  return {
    hashSessionToken: (token) => hmac(HASH_LABEL.session, token),
    hashDeviceId: (deviceId) => hmac(HASH_LABEL.device, deviceId),
    hashIp: (ip) => hmac(HASH_LABEL.ip, ip),
  };
}

/**
 * Constant-time equality for secrets compared in code. Different lengths return false without
 * throwing (the length of a fixed-size token is not a secret).
 */
export function safeEqual(a: Buffer | string, b: Buffer | string): boolean {
  const left = typeof a === "string" ? Buffer.from(a, "utf8") : a;
  const right = typeof b === "string" ? Buffer.from(b, "utf8") : b;
  if (left.length !== right.length) return false;
  return timingSafeEqual(left, right);
}
