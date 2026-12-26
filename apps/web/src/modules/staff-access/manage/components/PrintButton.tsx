/**
 * Opens the browser's print dialog for the QR sheet.
 *
 * Module:   staff-access (manage)
 * Serves:   FR-07 (the branch QR) · slice 07b item 5
 */
"use client";

import { Printer } from "lucide-react";
import { PRIMARY_BUTTON } from "./styles";

export function PrintButton({ label }: { label: string }) {
  return (
    <button type="button" onClick={() => window.print()} className={`${PRIMARY_BUTTON} gap-2`}>
      <Printer aria-hidden="true" className="size-5" />
      {label}
    </button>
  );
}
