/**
 * Types for the one `qrcode` function this app uses. The package ships none, and `@types/qrcode` would be a second
 * dependency (slice 07b allows `qrcode` only).
 *
 * Module:   staff-access (manage)
 * Serves:   FR-07 · slice 07b item 5
 */
declare module "qrcode" {
  interface QrCodeData {
    readonly modules: {
      /** Modules per side, without quiet zone. */
      readonly size: number;
      /** Row by row, 1 = dark. */
      readonly data: Uint8Array;
    };
  }
  const QRCode: {
    /** @throws when the text does not fit in a QR code */
    create(text: string, options: { errorCorrectionLevel: "L" | "M" | "Q" | "H" }): QrCodeData;
  };
  export default QRCode;
}
