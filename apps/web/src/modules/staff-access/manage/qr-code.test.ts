/**
 * The QR drawing: one SVG path that covers exactly the dark modules of the code, with the quiet zone scanners need.
 *
 * Module:   staff-access (manage)
 * Serves:   FR-07 (the branch QR) · slice 07b item 5 (server side, SVG)
 */
import assert from "node:assert/strict";
import { describe, it } from "vitest";
import QRCode from "qrcode";
import { QUIET_ZONE_MODULES, drawQrCode } from "./qr-code";

const LINK = "https://pager.example.com/b/20000000-0000-4000-8000-000000000001";

/** Read the path back into the set of modules it paints. */
function painted(path: string): Set<string> {
  const cells = new Set<string>();
  for (const [, x, y, width] of path.matchAll(/M(\d+) (\d+)h(\d+)v1h-\d+z/g)) {
    for (let i = 0; i < Number(width); i++) cells.add(`${Number(x) + i},${y}`);
  }
  return cells;
}

describe("FR-07 branch QR drawing", () => {
  it("paints exactly the dark modules, shifted by the quiet zone", () => {
    const { size, path } = drawQrCode(LINK);
    const { modules } = QRCode.create(LINK, { errorCorrectionLevel: "Q" });
    assert.equal(size, modules.size + 2 * QUIET_ZONE_MODULES);
    const cells = painted(path);
    let dark = 0;
    for (let y = 0; y < modules.size; y++) {
      for (let x = 0; x < modules.size; x++) {
        const isDark = Boolean(modules.data[y * modules.size + x]);
        if (isDark) dark++;
        assert.equal(cells.has(`${x + QUIET_ZONE_MODULES},${y + QUIET_ZONE_MODULES}`), isDark, `${x},${y}`);
      }
    }
    assert.equal(cells.size, dark);
  });

  it("keeps the 4-module quiet zone of the QR standard, and different branches differ", () => {
    assert.equal(QUIET_ZONE_MODULES, 4);
    assert.notEqual(drawQrCode(LINK).path, drawQrCode(LINK.replace(/1$/, "2")).path);
  });
});
