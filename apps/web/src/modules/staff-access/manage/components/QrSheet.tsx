/**
 * The A4 sheet customers scan: restaurant, branch, QR code, a short instruction in both languages, and the link as text.
 *
 * Module:   staff-access (manage)
 * Serves:   FR-07 (customer QR entry), FR-18 (English and Arabic on one sheet) · slice 07b item 5
 * Protects: the code and the printed link come from the same string, so they can never differ. Server component: the
 *           `qrcode` package never reaches the browser.
 */
import { LOCALES, formatMessage, getDirection, resolveLocale, translate, type Locale } from "../../../shared";
import { drawQrCode } from "../qr-code";

interface QrSheetProps {
  /** Page language, for the picture's text alternative only. */
  locale: Locale;
  restaurantName: string;
  /** The name customers see. */
  branchName: string;
  /** The branch's default language: its instruction comes first. */
  branchLocale: string;
  link: string;
}

export function QrSheet({ locale, restaurantName, branchName, branchLocale, link }: QrSheetProps) {
  const { size, path } = drawQrCode(link);
  const first = resolveLocale(branchLocale);
  const languages = [first, ...LOCALES.filter((code) => code !== first)];
  return (
    <article className="mx-auto flex w-full max-w-2xl flex-col items-center gap-6 border-2 border-slate-300 bg-white p-8 text-center text-black print:max-w-none print:border-0 print:p-0" data-testid="qr-sheet">
      <style>{"@page { size: A4 portrait; margin: 15mm; }"}</style>
      <header className="flex w-full flex-col gap-1">
        <h2 dir="auto" className="text-4xl font-bold break-words">
          {restaurantName}
        </h2>
        <p dir="auto" className="text-2xl break-words">
          {branchName}
        </p>
      </header>
      <svg role="img" aria-label={formatMessage(locale, "staff.qr.imageLabel", { link })} viewBox={`0 0 ${size} ${size}`} shapeRendering="crispEdges" className="aspect-square w-full max-w-96 print:w-[115mm] print:max-w-none">
        <rect width={size} height={size} fill="#fff" />
        <path d={path} fill="#000" />
      </svg>
      {languages.map((code) => (
        <div key={code} lang={code} dir={getDirection(code)} className="flex flex-col gap-1">
          <p className="text-2xl font-bold">{translate(code, "staff.qr.sheet.title")}</p>
          <p className="text-lg">{translate(code, "staff.qr.sheet.body")}</p>
        </div>
      ))}
      <p dir="ltr" className="text-base break-all" data-testid="qr-link">
        {link}
      </p>
    </article>
  );
}
