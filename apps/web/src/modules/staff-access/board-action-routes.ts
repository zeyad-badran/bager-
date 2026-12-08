/**
 * Board write route handlers (thin): check Origin and content type, parse the body, call the board write service and
 * turn its answer into HTTP. Web-standard Request/Response only, so they run under the Next.js route files and in
 * unit tests alike.
 *
 * Module:   staff-access
 * Serves:   FR-06 (POST orders), FR-10 (POST transition), AT-06, AT-09 (409 CONFLICT carries the latest order),
 *           AT-11 (401 with a fixed body; one 404 body for "not yours" and "does not exist") · slice 05 item 2
 * Protects: SECURITY (CSRF): same-origin and application/json are checked before anything else is read. Every answer
 *           is no-store; outages answer 503 with no detail. The role decision is the database's; these handlers only
 *           translate it.
 *
 * Answers: POST orders 201 {order} · 409 DUPLICATE_OPEN_TICKET · 422 INVALID_TICKET | BRANCH_INACTIVE · 403 NOT_ALLOWED
 *          POST transition 200 {order} · 409 CONFLICT {order} · 422 INVALID_TRANSITION {order} · 403 NOT_ALLOWED
 *          both: 400 INVALID_INPUT · 401 · 403 FORBIDDEN (Origin) · 404 NOT_FOUND · 415 · 503 UNAVAILABLE
 */
import { isOrderStatus } from "../orders";
import type { AddOrderAnswer, BoardActions, TransitionAnswer } from "./board-actions";
import { NOT_FOUND_BODY, UNAVAILABLE_BODY } from "./board-routes";
import { answer, isJson, isSameOrigin, logFailure, readJsonObject } from "./staff-http";
import { STAFF_UNAUTHORIZED_BODY } from "./staff-route-rule";

const HTTP = { ok: 200, created: 201, badRequest: 400, unauthorized: 401, forbidden: 403, notFound: 404, conflict: 409, unsupported: 415, unprocessable: 422, unavailable: 503 } as const;

const json = (status: number, body: unknown) => answer(status, JSON.stringify(body));
const INVALID_INPUT = () => json(HTTP.badRequest, { error: "INVALID_INPUT" });

export interface BoardActionRoutes {
  /** POST /api/staff/branches/[branchId]/orders  body: { ticketNumber: string, confirmDuplicate?: boolean } */
  addOrder(request: Request, branchId: string): Promise<Response>;
  /** POST /api/staff/branches/[branchId]/orders/[orderId]/transition  body: { expectedVersion: number, toStatus: string } */
  transition(request: Request, branchId: string, orderId: string): Promise<Response>;
}

function addOrderResponse(result: AddOrderAnswer): Response {
  switch (result.kind) {
    case "signed-out":
      return answer(HTTP.unauthorized, STAFF_UNAUTHORIZED_BODY);
    case "not-found":
      return answer(HTTP.notFound, NOT_FOUND_BODY);
    case "duplicate":
      return json(HTTP.conflict, { error: "DUPLICATE_OPEN_TICKET" });
    case "rejected":
      return json(result.code === "NOT_ALLOWED" ? HTTP.forbidden : HTTP.unprocessable, { error: result.code });
    case "ok":
      return json(HTTP.created, { order: result.order });
  }
}

function transitionResponse(result: TransitionAnswer): Response {
  switch (result.kind) {
    case "signed-out":
      return answer(HTTP.unauthorized, STAFF_UNAUTHORIZED_BODY);
    case "not-found":
      return answer(HTTP.notFound, NOT_FOUND_BODY);
    case "stale":
      return json(result.code === "CONFLICT" ? HTTP.conflict : HTTP.unprocessable, { error: result.code, order: result.latest });
    case "rejected":
      return result.code === "NOT_ALLOWED" ? json(HTTP.forbidden, { error: "NOT_ALLOWED" }) : INVALID_INPUT();
    case "ok":
      return json(HTTP.ok, { order: result.order });
  }
}

/** Origin, content type and the 503 fallback around a write handler. */
async function guardedWrite(route: string, request: Request, handle: (body: Record<string, unknown>) => Promise<Response>): Promise<Response> {
  if (!isSameOrigin(request)) return json(HTTP.forbidden, { error: "FORBIDDEN" });
  if (!isJson(request)) return json(HTTP.unsupported, { error: "UNSUPPORTED_MEDIA_TYPE" });
  try {
    const body = await readJsonObject(request);
    return body === null ? INVALID_INPUT() : await handle(body);
  } catch (error) {
    logFailure(route, error);
    return answer(HTTP.unavailable, UNAVAILABLE_BODY);
  }
}

/** Build the handlers. `getActions` is called per request (each request has its own user-session client). */
export function createBoardActionRoutes(getActions: () => BoardActions): BoardActionRoutes {
  return {
    addOrder(request, branchId) {
      return guardedWrite("board_add_order", request, async ({ ticketNumber, confirmDuplicate }) => {
        if (typeof ticketNumber !== "string" || (confirmDuplicate !== undefined && typeof confirmDuplicate !== "boolean")) return INVALID_INPUT();
        return addOrderResponse(await getActions().addOrder(branchId, ticketNumber, confirmDuplicate === true));
      });
    },
    transition(request, branchId, orderId) {
      return guardedWrite("board_transition", request, async ({ expectedVersion, toStatus }) => {
        const isVersion = typeof expectedVersion === "number" && Number.isInteger(expectedVersion) && expectedVersion >= 1;
        if (!isVersion || !isOrderStatus(toStatus)) return INVALID_INPUT();
        return transitionResponse(await getActions().transition(branchId, orderId, expectedVersion, toStatus));
      });
    },
  };
}
