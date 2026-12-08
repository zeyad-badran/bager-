/**
 * React hook for the board's writes: add an order and move an order, one write at a time per button, with the
 * message to show afterwards and a board refresh.
 *
 * Module:   staff-access
 * Serves:   FR-06 (add order), FR-10 (status buttons), AT-09 UI half (sends the version the card showed; a conflict
 *           shows the message and refreshes, never retries; a button in flight is disabled) · slice 05 item 3
 * Protects: no optimistic UI: nothing on the board changes here. The card moves when the refreshed board arrives.
 */
"use client";

import { useCallback, useRef, useState } from "react";
import type { OrderStatus } from "../../orders";
import type { MessageKey } from "../../shared";
import { createSingleFlight, runBoardCommand, type CommandOutcome, type CommandResponse, type SingleFlight } from "../board-commands";
import { boardOrdersPath } from "./useBoardPolling";

/** The key of the add field's guard; order buttons use the order id. */
export const ADD_COMMAND = "add";

async function postJson(url: string, body: unknown): Promise<CommandResponse> {
  const response = await fetch(url, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
    cache: "no-store",
  });
  const parsed: unknown = await response.json().catch(() => null);
  return { status: response.status, body: parsed };
}

/** The guard of one button, made on first use. */
function flightIn(flights: Map<string, SingleFlight>, key: string): SingleFlight {
  let flight = flights.get(key);
  if (!flight) {
    flight = createSingleFlight();
    flights.set(key, flight);
  }
  return flight;
}

/** A message for the page, with a serial so the same text twice is announced twice. */
export interface BoardFeedback {
  readonly message: MessageKey;
  readonly serial: number;
}

export function useBoardCommands(branchId: string, refresh: () => void) {
  const flights = useRef(new Map<string, SingleFlight>());
  const [busy, setBusy] = useState<ReadonlySet<string>>(new Set());
  const [feedback, setFeedback] = useState<BoardFeedback | null>(null);
  const serial = useRef(0);

  const run = useCallback(
    async (key: string, send: () => Promise<CommandResponse>): Promise<CommandOutcome | null> => {
      setBusy((current) => new Set(current).add(key));
      try {
        const result = await runBoardCommand(flightIn(flights.current, key), send, refresh);
        if (result === null) return null;
        if (result.message !== null && result.outcome !== "duplicate") {
          serial.current += 1;
          setFeedback({ message: result.message, serial: serial.current });
        }
        return result.outcome;
      } finally {
        // Only the call that owns the flight clears the busy mark.
        if (!flightIn(flights.current, key).isBusy()) {
          setBusy((current) => {
            const next = new Set(current);
            next.delete(key);
            return next;
          });
        }
      }
    },
    [refresh],
  );

  const addOrder = useCallback(
    (ticketNumber: string, confirmDuplicate: boolean) =>
      run(ADD_COMMAND, () => postJson(boardOrdersPath(branchId), { ticketNumber, confirmDuplicate })),
    [branchId, run],
  );

  const moveOrder = useCallback(
    (orderId: string, expectedVersion: number, toStatus: OrderStatus) =>
      run(orderId, () => postJson(`${boardOrdersPath(branchId)}/${encodeURIComponent(orderId)}/transition`, { expectedVersion, toStatus })),
    [branchId, run],
  );

  const clearFeedback = useCallback(() => setFeedback(null), []);
  const isBusy = useCallback((key: string) => busy.has(key), [busy]);

  return { addOrder, moveOrder, isBusy, feedback, clearFeedback };
}
