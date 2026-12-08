/**
 * Board route handlers (thin): call the board service and turn its answer into HTTP. Web-standard Request/Response
 * only, so they run under the Next.js route file and in unit tests alike.
 *
 * Module:   staff-access
 * Serves:   FR-11, AT-11 (401 with a fixed body; one 404 body for "not yours" and "does not exist"), ADR-0007
 *           (ETag / 304) · slice 05 item 2
 * Protects: every answer is `Cache-Control: no-store`; failures say nothing about why (503 UNAVAILABLE), and the log
 *           line carries the error class only, never ids, tokens or order data.
 *
 * The write routes (POST orders, POST transition) are in board-action-routes.ts.
 */
import type { BoardService } from "./board-service";
import { answer, logFailure } from "./staff-http";
import { STAFF_UNAUTHORIZED_BODY } from "./staff-route-rule";

/** Shared with board-action-routes.ts: one body for "not yours" and "does not exist" (AT-11). */
export const NOT_FOUND_BODY = '{"error":"NOT_FOUND"}';
export const UNAVAILABLE_BODY = '{"error":"UNAVAILABLE"}';

export interface BoardRoutes {
  /** GET /api/staff/branches/[branchId]/orders */
  orders(request: Request, branchId: string): Promise<Response>;
}

/** Build the handlers. `getService` is called per request (each request has its own user-session client). */
export function createBoardRoutes(getService: () => BoardService): BoardRoutes {
  return {
    async orders(request, branchId) {
      try {
        const read = await getService().read(branchId);
        if (read.kind === "signed-out") return answer(401, STAFF_UNAUTHORIZED_BODY);
        if (read.kind === "not-found") return answer(404, NOT_FOUND_BODY);
        if (request.headers.get("if-none-match") === read.etag) return answer(304, null, { etag: read.etag });
        return answer(200, JSON.stringify(read.body), { etag: read.etag });
      } catch (error) {
        logFailure("board_orders", error);
        return answer(503, UNAVAILABLE_BODY);
      }
    },
  };
}
