/**
 * Claim service: the rules of the customer claim, the status read and the device list.
 *
 * Module:   claims
 * Serves:   FR-07, FR-08, FR-09, FR-13, AT-03, AT-04 · ADR-0006 (Accepted, mandatory safeguards),
 *           ADR-0007 §1 · docs/code-style.md §3 (handler -> service -> repository)
 * Protects: one CLAIM_FAILED answer for every failure; every claim answer takes at least the
 *           minimum response time (timing does not reveal whether a number exists); only hashes
 *           reach the repository; invalid input never reaches the database.
 *
 * The order lookup, rate limits and device cap themselves run inside public.claim_order()
 * (migration 20261206100200), in one transaction. This service validates, hashes, pads and maps.
 */
import type { OrderStatus } from "../orders";
import type { CustomerSettings } from "./settings";
import { createRandomToken, isWellFormedToken, type ClaimHasher } from "./tokens";

/** What get_branch_identity() returns for an active branch (FR-07). */
export interface BranchIdentity {
  readonly restaurantName: string;
  readonly branchName: string;
  readonly timeZone: string;
  readonly locale: string;
}

/** Arguments of public.claim_order(); every identifier is already an HMAC. */
export interface ClaimOrderInput {
  readonly branchId: string;
  readonly ticketNumber: string;
  readonly tokenHash: Buffer;
  readonly deviceHash: Buffer;
  readonly ipHash: Buffer;
  readonly previousTokenHash: Buffer | null;
  readonly ipLimit: number;
  readonly deviceLimit: number;
  readonly branchLimit: number;
  readonly rateWindowMs: number;
  readonly sessionTtlMs: number;
  readonly deviceCap: number;
}

/** The one row public.claim_order() returns. */
export interface ClaimOrderResult {
  readonly outcome: "ok" | "failed" | "rate_limited" | "device_cap";
  readonly retryAfterSeconds: number | null;
}

/** What get_customer_order() returns for a live session (timestamps are ISO-8601 UTC). */
export interface CustomerOrderRecord {
  readonly status: OrderStatus;
  readonly version: number;
  readonly ticketNumber: string;
  readonly restaurantName: string;
  readonly branchName: string;
  readonly timeZone: string;
  readonly locale: string;
  readonly readyAt: string | null;
  readonly ended: boolean;
  readonly sessionExpiresAt: string;
}

/** One row of list_customer_devices(). */
export interface CustomerDeviceRecord {
  readonly sessionId: string;
  readonly createdAt: string;
  readonly isThisDevice: boolean;
}

/**
 * The only code that talks to the database for customer claims: one method per database function.
 * Implementations throw on transport or database errors (never return a fake "not found").
 */
export interface ClaimsRepository {
  getBranchIdentity(branchId: string): Promise<BranchIdentity | null>;
  claimOrder(input: ClaimOrderInput): Promise<ClaimOrderResult>;
  getCustomerOrder(tokenHash: Buffer, graceAfterCloseMs: number): Promise<CustomerOrderRecord | null>;
  /** Empty when the caller's own session no longer resolves. */
  listCustomerDevices(tokenHash: Buffer, graceAfterCloseMs: number): Promise<CustomerDeviceRecord[]>;
  revokeCustomerDevice(tokenHash: Buffer, targetSessionId: string, graceAfterCloseMs: number): Promise<boolean>;
  endCustomerSession(tokenHash: Buffer): Promise<boolean>;
}

/** Time source, injectable so tests can prove the minimum response time without waiting. */
export interface Clock {
  now(): number;
  sleep(ms: number): Promise<void>;
}

/** The real clock. */
export const SYSTEM_CLOCK: Clock = {
  now: () => performance.now(),
  sleep: (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
};

/** A claim request as it arrives from the route: branch and ticket are untrusted. */
export interface ClaimRequest {
  readonly branchId: unknown;
  readonly ticketNumber: unknown;
  /** The `bager_device` cookie value (a random id, rate-limit key only). */
  readonly deviceId: string;
  readonly clientIp: string;
  /** The `bager_session` cookie, if the browser already follows an order. */
  readonly currentSessionToken: string | null;
}

/** The claim's answer. `failed` is the single answer for every "no unique open order" reason. */
export type ClaimAnswer =
  | { readonly kind: "ok"; readonly sessionToken: string }
  | { readonly kind: "failed" }
  | { readonly kind: "rate_limited"; readonly retryAfterSeconds: number }
  | { readonly kind: "device_cap" };

/** The status page body (FR-13): ONLY the customer's own order. */
export interface CustomerOrderBody {
  readonly status: OrderStatus;
  readonly ticketNumber: string;
  readonly restaurantName: string;
  readonly branchName: string;
  readonly readyAt: string | null;
  readonly timeZone: string;
  readonly locale: string;
  readonly ended: boolean;
  /** ADR-0007 §1: the page polls again after this many ms (a server setting, not a page constant). */
  readonly pollAfterMs: number;
}

/** One phone in the device list: an opaque id, when it joined, and whether it is the caller. */
export interface CustomerDeviceView {
  readonly id: string;
  readonly createdAt: string;
  readonly isThisDevice: boolean;
}

const FAILED: ClaimAnswer = Object.freeze({ kind: "failed" });
const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
/** Letters and digits of any script, with spaces and hyphens inside (for example "A-12"). */
const TICKET_PATTERN = /^[\p{L}\p{N}](?:[\p{L}\p{N} -]*[\p{L}\p{N}])?$/u;
/** Arabic-Indic (U+0660-0669) and Eastern Arabic-Indic (U+06F0-06F9) digits, mapped to 0-9. */
const ARABIC_DIGITS = /[٠-٩۰-۹]/g;
const ARABIC_ZERO = 0x0660;
const EASTERN_ARABIC_ZERO = 0x06f0;
const DIGITS_IN_A_BLOCK = 10;

/** True for a canonical UUID text. Branch and session ids from URLs and cookies are checked with it. */
export function isUuid(value: unknown): value is string {
  return typeof value === "string" && UUID_PATTERN.test(value);
}

/**
 * Normalise a typed ticket number, or return null if it breaks the length or character rules.
 * Arabic keyboards type ٤٢ for 42; POS numbers use ASCII digits, so both must match the same order.
 */
export function normalizeTicketNumber(raw: unknown, maxLength: number): string | null {
  if (typeof raw !== "string") return null;
  const ascii = raw.normalize("NFKC").replace(ARABIC_DIGITS, (digit) => {
    const code = digit.charCodeAt(0);
    const zero = code >= EASTERN_ARABIC_ZERO ? EASTERN_ARABIC_ZERO : ARABIC_ZERO;
    return String((code - zero) % DIGITS_IN_A_BLOCK);
  });
  const trimmed = ascii.trim();
  if (trimmed.length === 0 || trimmed.length > maxLength || !TICKET_PATTERN.test(trimmed)) return null;
  return trimmed;
}

/** Dependencies of the claim service. */
export interface ClaimServiceDependencies {
  readonly repository: ClaimsRepository;
  readonly hasher: ClaimHasher;
  readonly settings: CustomerSettings;
  readonly clock: Clock;
}

/** Build the claim service (dependency injection keeps it testable). */
export function createClaimService({ repository, hasher, settings, clock }: ClaimServiceDependencies) {
  const sessionHash = (token: string | null) => (isWellFormedToken(token) ? hasher.hashSessionToken(token) : null);

  /** AT-03: pad any claim answer (or error) to the minimum response time, measured from the start. */
  async function withMinimumDuration<T>(work: () => Promise<T>): Promise<T> {
    const started = clock.now();
    try {
      return await work();
    } finally {
      const remaining = started + settings.minClaimResponseMs - clock.now();
      if (remaining > 0) await clock.sleep(remaining);
    }
  }

  async function claimUnpadded(request: ClaimRequest): Promise<ClaimAnswer> {
    // Input limits first: invalid input is answered without touching the database.
    const ticketNumber = normalizeTicketNumber(request.ticketNumber, settings.ticketNumberMaxLength);
    if (ticketNumber === null || !isUuid(request.branchId)) return FAILED;

    const sessionToken = createRandomToken();
    const result = await repository.claimOrder({
      branchId: request.branchId,
      ticketNumber,
      tokenHash: hasher.hashSessionToken(sessionToken),
      deviceHash: hasher.hashDeviceId(request.deviceId),
      ipHash: hasher.hashIp(request.clientIp),
      previousTokenHash: sessionHash(request.currentSessionToken),
      ipLimit: settings.rateLimits.perIp,
      deviceLimit: settings.rateLimits.perDevice,
      branchLimit: settings.rateLimits.perBranch,
      rateWindowMs: settings.rateLimits.windowMs,
      sessionTtlMs: settings.sessionTtlMs,
      deviceCap: settings.deviceCap,
    });

    switch (result.outcome) {
      case "ok":
        return { kind: "ok", sessionToken };
      case "rate_limited":
        return { kind: "rate_limited", retryAfterSeconds: result.retryAfterSeconds ?? Math.ceil(settings.rateLimits.windowMs / 1_000) };
      case "device_cap":
        return { kind: "device_cap" };
      default:
        return FAILED;
    }
  }

  return {
    /** FR-07: the branch entry page's names; null for a malformed, unknown or inactive branch. */
    async getBranchIdentity(branchId: unknown): Promise<BranchIdentity | null> {
      return isUuid(branchId) ? repository.getBranchIdentity(branchId) : null;
    },

    /**
     * FR-08 / AT-03: claim an order with branch + ticket number. Always takes at least
     * settings.minClaimResponseMs. Repository errors are rethrown (after the padding).
     */
    claim(request: ClaimRequest): Promise<ClaimAnswer> {
      return withMinimumDuration(() => claimUnpadded(request));
    },

    /** FR-13: the caller's own order and its ETag, or null (refused) when the session does not resolve. */
    async readOrder(token: string | null): Promise<{ body: CustomerOrderBody; etag: string } | null> {
      const tokenHash = sessionHash(token);
      if (tokenHash === null) return null;
      const order = await repository.getCustomerOrder(tokenHash, settings.graceAfterCloseMs);
      if (order === null) return null;
      return {
        body: {
          status: order.status,
          ticketNumber: order.ticketNumber,
          restaurantName: order.restaurantName,
          branchName: order.branchName,
          readyAt: order.readyAt,
          timeZone: order.timeZone,
          locale: order.locale,
          ended: order.ended,
          pollAfterMs: settings.pollIntervalMs,
        },
        // Changes whenever anything the page shows can change (status, version, ended).
        etag: `"${order.version}-${order.status}-${order.ended ? 1 : 0}"`,
      };
    },

    /** FR-09: the live phones of the caller's own order, or null (refused) when the caller's session is gone. */
    async listDevices(token: string | null): Promise<CustomerDeviceView[] | null> {
      const tokenHash = sessionHash(token);
      if (tokenHash === null) return null;
      const devices = await repository.listCustomerDevices(tokenHash, settings.graceAfterCloseMs);
      // A live session always lists at least itself, so an empty list means "not live".
      if (devices.length === 0) return null;
      return devices.map((d) => ({ id: d.sessionId, createdAt: d.createdAt, isThisDevice: d.isThisDevice }));
    },

    /** FR-09 / AT-04: remove ANOTHER phone of the same order. False, identically, for every refusal. */
    async revokeDevice(token: string | null, targetSessionId: unknown): Promise<boolean> {
      const tokenHash = sessionHash(token);
      if (tokenHash === null || !isUuid(targetSessionId)) return false;
      return repository.revokeCustomerDevice(tokenHash, targetSessionId, settings.graceAfterCloseMs);
    },

    /** FR-09: "Stop following on this phone". IDEMPOTENT: harmless without a live session. */
    async leave(token: string | null): Promise<void> {
      const tokenHash = sessionHash(token);
      if (tokenHash !== null) await repository.endCustomerSession(tokenHash);
    },
  };
}

export type ClaimService = ReturnType<typeof createClaimService>;
