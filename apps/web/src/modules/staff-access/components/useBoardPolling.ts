/**
 * React hook that runs the board polling state machine with real timers and page events.
 *
 * Module:   staff-access
 * Serves:   FR-11 (live board), AT-09 (never an invented state) · ADR-0007 (polling with ETag; no Realtime)
 *           · slice 05 item 3 "Live updates"
 * Protects: the board changes only when the server answered; on errors it keeps the last real board and shows
 *           "Reconnecting…"; it stops on 401 (session ended) and 404 (board no longer available). refresh() asks for
 *           the latest board right after a write (slice 05b), so a card moves only when the server has answered.
 */
"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import type { BoardBody } from "../board-service";
import {
  initialBoardPollState,
  nextBoardPollStep,
  type BoardPollEvent,
  type BoardPollResult,
  type BoardPollState,
  type BoardStopReason,
} from "../board-polling";

const HTTP_OK = 200;
const HTTP_NOT_MODIFIED = 304;
const HTTP_UNAUTHORIZED = 401;
const HTTP_NOT_FOUND = 404;

/** The board read route for a branch. */
export const boardOrdersPath = (branchId: string) => `/api/staff/branches/${encodeURIComponent(branchId)}/orders`;

async function pollBoard(branchId: string, etag: string | null): Promise<{ result: BoardPollResult; body?: BoardBody; etag?: string | null }> {
  try {
    const response = await fetch(boardOrdersPath(branchId), { headers: etag ? { "if-none-match": etag } : {}, cache: "no-store" });
    if (response.status === HTTP_OK) {
      const body = (await response.json()) as BoardBody;
      return { result: { kind: "ok", pollAfterMs: body.pollAfterMs }, body, etag: response.headers.get("etag") };
    }
    if (response.status === HTTP_NOT_MODIFIED) return { result: { kind: "not-modified" } };
    if (response.status === HTTP_UNAUTHORIZED) return { result: { kind: "signed-out" } };
    if (response.status === HTTP_NOT_FOUND) return { result: { kind: "no-access" } };
    return { result: { kind: "error" } };
  } catch {
    return { result: { kind: "error" } };
  }
}

/** The latest board the server sent, whether polling is reconnecting, and why it stopped (if it did). */
export function useBoardPolling(branchId: string, initial: BoardBody, initialEtag: string) {
  const [board, setBoard] = useState(initial);
  const [isReconnecting, setIsReconnecting] = useState(false);
  const [stopped, setStopped] = useState<BoardStopReason | null>(null);
  const dispatchRef = useRef<(event: BoardPollEvent) => void>(() => undefined);

  useEffect(() => {
    let isActive = true;
    let etag: string | null = initialEtag;
    let timer: ReturnType<typeof setTimeout> | null = null;
    let state: BoardPollState = initialBoardPollState({
      visible: document.visibilityState === "visible",
      online: navigator.onLine,
      pollAfterMs: initial.pollAfterMs,
    });
    const clearTimer = () => {
      if (timer !== null) clearTimeout(timer);
      timer = null;
    };

    const dispatch = (event: BoardPollEvent) => {
      if (!isActive) return;
      const step = nextBoardPollStep(state, event);
      state = step.state;
      setIsReconnecting(state.isReconnecting);
      clearTimer();
      if (step.action.kind === "wait") timer = setTimeout(() => dispatch({ type: "timer" }), step.action.ms);
      if (step.action.kind === "stop") setStopped(step.action.reason);
      if (step.action.kind === "poll-now") {
        void pollBoard(branchId, etag).then((answer) => {
          if (!isActive) return;
          if (answer.body) {
            etag = answer.etag ?? null;
            setBoard(answer.body);
          }
          dispatch({ type: "result", result: answer.result });
        });
      }
    };

    dispatchRef.current = dispatch;
    const onVisibility = () => dispatch({ type: "visibility", visible: document.visibilityState === "visible" });
    const onFocus = () => dispatch({ type: "focus" });
    const onOnline = () => dispatch({ type: "online" });
    const onOffline = () => dispatch({ type: "offline" });
    document.addEventListener("visibilitychange", onVisibility);
    window.addEventListener("focus", onFocus);
    window.addEventListener("online", onOnline);
    window.addEventListener("offline", onOffline);
    // The page was rendered with a fresh board: wait one interval before the first poll.
    timer = setTimeout(() => dispatch({ type: "start" }), initial.pollAfterMs);

    return () => {
      isActive = false;
      dispatchRef.current = () => undefined;
      clearTimer();
      document.removeEventListener("visibilitychange", onVisibility);
      window.removeEventListener("focus", onFocus);
      window.removeEventListener("online", onOnline);
      window.removeEventListener("offline", onOffline);
    };
  }, [branchId, initial, initialEtag]);

  /** Poll now (or right after the poll in flight): called after every write. */
  const refresh = useCallback(() => dispatchRef.current({ type: "refresh" }), []);

  return { board, isReconnecting, stopped, refresh };
}
