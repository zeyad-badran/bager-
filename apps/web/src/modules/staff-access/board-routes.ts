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
 * GET only in this PR. The write routes (POST orders, POST transition) and their Origin and content-type checks
 * arrive with the actions in the next PR (slice 05 cut, approved by the owner).
 */
import type { BoardService } from "./board-service";
import { STAFF_UNAUTHORIZED_BODY } from "./staff-route-rule";

const NOT_FOUND_BODY = '{"error":"NOT_FOUND"}';
const UNAVAILABLE_BODY = '{"error":"UNAVAILABLE"}';
const JSON_TYPE = "application/json; charset=utf-8";

function answer(status: number, body: string | null, extra: Record<string, string> = {}): Response {
  const headers = new Headers({ "cache-control": "no-store", ...extra });
  if (body !== null) headers.set("content-type", JSON_TYPE);
  return new Response(body, { status, headers });
}

function logFailure(route: string, error: unknown): void {
  console.error(JSON.stringify({ event: "staff_route_failed", route, error: error instanceof Error ? error.name : "unknown" }));
}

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
