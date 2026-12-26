/**
 * Draw a link as a QR code: one SVG path, made on the server.
 *
 * Module:   staff-access (manage)
 * Serves:   FR-07 (the branch QR) · slice 07b item 5 (dependency `qrcode`, server side only, output as SVG)
 * Protects: vector output stays sharp at any print size. The page draws the path itself, so no HTML string from a library
 *           is put into the page. Imported by the server-rendered QrSheet only, never by a "use client" file.
 */
import QRCode from "qrcode";

/** Empty border scanners need around the code, in modules (ISO/IEC 18004). */
export const QUIET_ZONE_MODULES = 4;
/** "Q" still scans with about a quarter of the code dirty or scratched: these sheets live on restaurant counters. */
const ERROR_CORRECTION = "Q";

export interface QrDrawing {
  /** Width and height in modules, quiet zone included: the SVG viewBox is `0 0 size size`. */
  readonly size: number;
  /** Path data covering the dark modules. */
  readonly path: string;
}

/** One rectangle per horizontal run of dark modules (fewer seams between modules than one square each). */
export function drawQrCode(text: string): QrDrawing {
  const { modules } = QRCode.create(text, { errorCorrectionLevel: ERROR_CORRECTION });
  const isDark = (x: number, y: number) => x < modules.size && Boolean(modules.data[y * modules.size + x]);
  let path = "";
  for (let y = 0; y < modules.size; y++) {
    for (let x = 0; x < modules.size; x++) {
      if (!isDark(x, y)) continue;
      const start = x;
      while (isDark(x + 1, y)) x++;
      const width = x - start + 1;
      path += `M${start + QUIET_ZONE_MODULES} ${y + QUIET_ZONE_MODULES}h${width}v1h-${width}z`;
    }
  }
  return { size: modules.size + 2 * QUIET_ZONE_MODULES, path };
}
