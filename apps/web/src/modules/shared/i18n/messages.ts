/**
 * Message catalogues, the `translate` lookup and `formatMessage` for strings with placeholders.
 *
 * Module:   shared (i18n)
 * Serves:   FR-18 (localization) · CLAUDE.md "all user-facing strings go through i18n" · FR-07, FR-09, FR-12
 *           (in-page alert), FR-13 customer strings (slice 03) · ADR-0007 §5 ("notification", never ring, buzz
 *           or vibrate: enforced by customer-wording.test.ts) · FR-02, FR-03 staff sign-in and branch strings (slice 04)
 * Protects: a missing translation is a compile error (the Arabic catalogue must have exactly
 *           the English keys), and a runtime miss falls back to English instead of showing a key.
 *
 * TODO(FR-18): the Arabic strings below are drafts and must be reviewed by a native speaker before any
 * customer sees them.
 */
import { DEFAULT_LOCALE, type Locale } from "./locales";

const en = {
  "app.name": "Digital Pager",
  "home.placeholder": "Your order status will appear here.",
  "common.loading": "Loading…",
  "common.error": "Something went wrong. Please try again.",
  "auth.signIn": "Sign in",

  // ---- Customer: branch entry page (FR-07, FR-08) --------------------------------------
  "customer.entry.label": "Order number",
  "customer.entry.hint": "Type the number on your receipt.",
  "customer.entry.submit": "Follow my order",
  "customer.entry.submitting": "Checking…",
  "customer.entry.failed": "We could not find an open order with this number here. Check the number on your receipt and try again.",
  "customer.entry.rateLimited": "Too many tries from this phone. Please wait {minutes} min and try again.",
  "customer.entry.deviceLimit":
    "This order is already followed on the most phones allowed. A phone that follows it can remove another phone.",
  "customer.inactive.title": "This code is not active",
  "customer.inactive.body": "Please ask the staff for help.",

  // ---- Customer: status page (FR-13, FR-12 in-page alert) -----------------------------------
  "customer.order.numberLabel": "Order number",
  "customer.order.receiptHint": "Show your receipt when you collect.",
  "customer.order.title": "Order {number}",
  "customer.order.titleReady": "Ready: order {number}",
  "customer.order.readySince": "Ready since {time}",
  "customer.order.keepOpen": "Keep this page open. It updates by itself.",
  "customer.order.reconnecting": "Reconnecting… The status below is the last one we received.",
  "customer.order.gone.title": "This phone no longer follows an order",
  "customer.order.gone.body": "To follow an order, scan the QR code at the restaurant.",
  "customer.status.new": "Order received",
  "customer.status.newDetail": "The restaurant has your order.",
  "customer.status.preparing": "Being prepared",
  "customer.status.preparingDetail": "The kitchen is preparing your order.",
  "customer.status.ready": "Your order is ready",
  "customer.status.readyDetail": "Please collect it at the counter.",
  "customer.status.collected": "Collected",
  "customer.status.collectedDetail": "Enjoy your meal.",
  "customer.status.cancelled": "Cancelled",
  "customer.status.cancelledDetail": "This order was cancelled. Please ask the staff.",

  // ---- Customer: devices panel (FR-09, AT-04) -----------------------------------------------
  "customer.devices.heading": "Phones following this order: {count}",
  "customer.devices.thisPhone": "This phone",
  "customer.devices.otherPhone": "Other phone {n}",
  "customer.devices.remove": "Remove",
  "customer.devices.removeLabel": "Remove {name}",
  "customer.devices.leave": "Stop following on this phone",
  "customer.devices.left": "This phone no longer follows the order.",
  "customer.devices.error": "That did not work. Please try again.",

  // ---- Customer: iPhone install prompt (ADR-0007 §6; shown only when notifications are enabled) ----
  "customer.install.heading": "Get notified on this iPhone",
  "customer.install.benefit": "Get a notification when your order is ready, even if you leave this page.",
  "customer.install.step1": "Tap Share",
  "customer.install.step2": "Choose Add to Home Screen",
  "customer.install.step3": "Open the new icon on your Home Screen",
  "customer.install.reenter": "The app asks for your order number once more.",
  "customer.install.dismiss": "Not now",
  "staff.signIn.title": "Staff sign-in",
  "staff.signIn.email": "Email",
  "staff.signIn.password": "Password",
  "staff.signIn.submit": "Sign in",
  "staff.signIn.submitting": "Signing in…",
  "staff.signIn.failed": "Email or password is incorrect.",
  "staff.signIn.missing": "Enter your email and password.",
  "staff.signIn.rateLimited": "Too many sign-in attempts. Wait a few minutes and try again.",
  "staff.signIn.askOwner": "Ask the restaurant owner for access.",
  "staff.signOut": "Sign out",
  "staff.signedInAs": "Signed in as {name}",
  "staff.picker.title": "Choose a branch",
  "staff.picker.hint": "Pick the branch you are working in now.",
  "staff.picker.inactive": "Inactive",
  "staff.board.role": "Your role: {role}",
  "staff.board.changeBranch": "Change branch",
  "staff.board.columnsLabel": "Order columns",
  "staff.board.column.new": "New",
  "staff.board.column.preparing": "Preparing",
  "staff.board.column.ready": "Ready",
  "staff.board.count": "{count} orders",
  "staff.board.empty": "No orders",
  "staff.board.ticket": "Order {number}",
  "staff.board.elapsed": "{minutes} min",
  "staff.board.elapsedNow": "Just now",
  "staff.board.source.manual": "Manual",
  "staff.board.delayed": "Delayed",
  "staff.board.readySince": "Ready since {time}",
  "staff.board.search": "Find an order number",
  "staff.board.searchEmpty": "No order on the board matches “{query}”.",
  "staff.board.readOnly": "Read-only",
  "staff.board.readOnlyHint": "Your role can see the board but not change orders.",
  "staff.board.inactive": "This branch is inactive. New orders and changes are turned off.",
  "staff.board.reconnecting": "Reconnecting… The board shows the last update it received.",
  "staff.board.recentlyClosed": "Recently closed ({count})",
  "staff.board.recentlyClosedHint": "Collected or cancelled in the last {minutes} minutes. Shown for reference only.",
  "staff.board.recentlyClosedEmpty": "Nothing closed in the last {minutes} minutes.",
  "staff.board.closed.collected": "Collected at {time}",
  "staff.board.closed.cancelled": "Cancelled at {time}",
  "staff.board.announce.added": "New order {number}",
  "staff.board.announce.moved": "Order {number}: {status}",
  "staff.board.status.collected": "Collected",
  "staff.board.status.cancelled": "Cancelled",
  "staff.board.signedOut": "Your session ended. Sign in again to keep working.",
  "staff.board.signInAgain": "Sign in again",
  "staff.board.noAccess": "This board is no longer available to you.",
  "staff.noAccess.title": "No access yet",
  "staff.noAccess.body": "Your account is not linked to any restaurant. Ask the restaurant owner for access.",
  "staff.notFound.title": "Branch not found",
  "staff.notFound.body": "This branch does not exist or is not available to you.",
  "staff.notFound.back": "Back to your branches",
  "staff.role.owner": "Owner",
  "staff.role.manager": "Manager",
  "staff.role.cashier": "Cashier",
  "staff.role.kitchen": "Kitchen",
  "staff.role.auditor": "Auditor",
} as const;

export type MessageKey = keyof typeof en;

/** Arabic catalogue. `Record<MessageKey, string>` makes a missing or extra key a compile error. */
const ar: Record<MessageKey, string> = {
  "app.name": "جهاز النداء الرقمي",
  "home.placeholder": "ستظهر حالة طلبك هنا.",
  "common.loading": "جارٍ التحميل…",
  "common.error": "حدث خطأ ما. يرجى المحاولة مرة أخرى.",
  "auth.signIn": "تسجيل الدخول",

  "customer.entry.label": "رقم الطلب",
  "customer.entry.hint": "اكتب الرقم المطبوع على إيصالك.",
  "customer.entry.submit": "تابع طلبي",
  "customer.entry.submitting": "جارٍ التحقق…",
  "customer.entry.failed": "لم نجد طلبًا مفتوحًا بهذا الرقم هنا. تحقّق من الرقم على إيصالك وحاول مرة أخرى.",
  "customer.entry.rateLimited": "محاولات كثيرة من هذا الهاتف. يرجى الانتظار {minutes} دقيقة ثم المحاولة مرة أخرى.",
  "customer.entry.deviceLimit": "هذا الطلب متابَع بالفعل على أكبر عدد مسموح من الهواتف. يمكن لهاتف يتابعه إزالة هاتف آخر.",
  "customer.inactive.title": "هذا الرمز غير مفعّل",
  "customer.inactive.body": "يرجى طلب المساعدة من الموظفين.",

  "customer.order.numberLabel": "رقم الطلب",
  "customer.order.receiptHint": "أظهر إيصالك عند الاستلام.",
  "customer.order.title": "الطلب {number}",
  "customer.order.titleReady": "جاهز: الطلب {number}",
  "customer.order.readySince": "جاهز منذ {time}",
  "customer.order.keepOpen": "أبقِ هذه الصفحة مفتوحة. تتحدّث تلقائيًا.",
  "customer.order.reconnecting": "جارٍ إعادة الاتصال… الحالة أدناه هي آخر حالة وصلتنا.",
  "customer.order.gone.title": "هذا الهاتف لم يعد يتابع أي طلب",
  "customer.order.gone.body": "لمتابعة طلب، امسح رمز QR في المطعم.",
  "customer.status.new": "تم استلام الطلب",
  "customer.status.newDetail": "طلبك لدى المطعم.",
  "customer.status.preparing": "قيد التحضير",
  "customer.status.preparingDetail": "المطبخ يحضّر طلبك.",
  "customer.status.ready": "طلبك جاهز",
  "customer.status.readyDetail": "يرجى استلامه من الكاونتر.",
  "customer.status.collected": "تم الاستلام",
  "customer.status.collectedDetail": "بالهناء والشفاء.",
  "customer.status.cancelled": "أُلغي",
  "customer.status.cancelledDetail": "أُلغي هذا الطلب. يرجى مراجعة الموظفين.",

  "customer.devices.heading": "الهواتف التي تتابع هذا الطلب: {count}",
  "customer.devices.thisPhone": "هذا الهاتف",
  "customer.devices.otherPhone": "هاتف آخر {n}",
  "customer.devices.remove": "إزالة",
  "customer.devices.removeLabel": "إزالة {name}",
  "customer.devices.leave": "إيقاف المتابعة على هذا الهاتف",
  "customer.devices.left": "لم يعد هذا الهاتف يتابع الطلب.",
  "customer.devices.error": "لم تنجح العملية. يرجى المحاولة مرة أخرى.",

  "customer.install.heading": "احصل على إشعار على هذا الآيفون",
  "customer.install.benefit": "احصل على إشعار عندما يصبح طلبك جاهزًا، حتى لو غادرت هذه الصفحة.",
  "customer.install.step1": "اضغط على مشاركة",
  "customer.install.step2": "اختر «إضافة إلى الشاشة الرئيسية»",
  "customer.install.step3": "افتح الأيقونة الجديدة على شاشتك الرئيسية",
  "customer.install.reenter": "سيطلب منك التطبيق رقم الطلب مرة أخرى.",
  "customer.install.dismiss": "ليس الآن",
  "staff.signIn.title": "تسجيل دخول الموظفين",
  "staff.signIn.email": "البريد الإلكتروني",
  "staff.signIn.password": "كلمة المرور",
  "staff.signIn.submit": "تسجيل الدخول",
  "staff.signIn.submitting": "جارٍ تسجيل الدخول…",
  "staff.signIn.failed": "البريد الإلكتروني أو كلمة المرور غير صحيحة.",
  "staff.signIn.missing": "أدخل بريدك الإلكتروني وكلمة المرور.",
  "staff.signIn.rateLimited": "محاولات كثيرة لتسجيل الدخول. انتظر بضع دقائق ثم حاول مرة أخرى.",
  "staff.signIn.askOwner": "اطلب صلاحية الدخول من مالك المطعم.",
  "staff.signOut": "تسجيل الخروج",
  "staff.signedInAs": "مسجّل الدخول باسم {name}",
  "staff.picker.title": "اختر الفرع",
  "staff.picker.hint": "اختر الفرع الذي تعمل فيه الآن.",
  "staff.picker.inactive": "غير مفعّل",
  "staff.board.role": "دورك: {role}",
  "staff.board.changeBranch": "تغيير الفرع",
  "staff.board.columnsLabel": "أعمدة الطلبات",
  "staff.board.column.new": "جديد",
  "staff.board.column.preparing": "قيد التحضير",
  "staff.board.column.ready": "جاهز",
  "staff.board.count": "عدد الطلبات: {count}",
  "staff.board.empty": "لا توجد طلبات",
  "staff.board.ticket": "الطلب {number}",
  "staff.board.elapsed": "{minutes} د",
  "staff.board.elapsedNow": "الآن",
  "staff.board.source.manual": "يدوي",
  "staff.board.delayed": "متأخر",
  "staff.board.readySince": "جاهز منذ {time}",
  "staff.board.search": "ابحث عن رقم طلب",
  "staff.board.searchEmpty": "لا يوجد طلب على اللوحة يطابق «{query}».",
  "staff.board.readOnly": "للعرض فقط",
  "staff.board.readOnlyHint": "يتيح لك دورك عرض اللوحة دون تغيير الطلبات.",
  "staff.board.inactive": "هذا الفرع غير مفعّل. إضافة الطلبات وتغييرها متوقفة.",
  "staff.board.reconnecting": "جارٍ إعادة الاتصال… تعرض اللوحة آخر تحديث وصلها.",
  "staff.board.recentlyClosed": "أُغلقت مؤخرًا ({count})",
  "staff.board.recentlyClosedHint": "طلبات استُلمت أو أُلغيت خلال آخر {minutes} دقيقة. للاطلاع فقط.",
  "staff.board.recentlyClosedEmpty": "لم يُغلق أي طلب خلال آخر {minutes} دقيقة.",
  "staff.board.closed.collected": "استُلم الساعة {time}",
  "staff.board.closed.cancelled": "أُلغي الساعة {time}",
  "staff.board.announce.added": "طلب جديد {number}",
  "staff.board.announce.moved": "الطلب {number}: {status}",
  "staff.board.status.collected": "تم الاستلام",
  "staff.board.status.cancelled": "أُلغي",
  "staff.board.signedOut": "انتهت جلستك. سجّل الدخول مجددًا لمتابعة العمل.",
  "staff.board.signInAgain": "سجّل الدخول مجددًا",
  "staff.board.noAccess": "لم تعد هذه اللوحة متاحة لك.",
  "staff.noAccess.title": "لا توجد صلاحية بعد",
  "staff.noAccess.body": "حسابك غير مرتبط بأي مطعم. اطلب صلاحية الدخول من مالك المطعم.",
  "staff.notFound.title": "الفرع غير موجود",
  "staff.notFound.body": "هذا الفرع غير موجود أو غير متاح لك.",
  "staff.notFound.back": "العودة إلى فروعك",
  "staff.role.owner": "المالك",
  "staff.role.manager": "المدير",
  "staff.role.cashier": "الكاشير",
  "staff.role.kitchen": "المطبخ",
  "staff.role.auditor": "المدقّق",
};

export const MESSAGES: Record<Locale, Record<MessageKey, string>> = { en, ar };

/**
 * Look up a message for a locale. Falls back to the default locale if the entry is
 * empty, so users never see a raw key.
 */
export function translate(locale: Locale, key: MessageKey): string {
  const text = MESSAGES[locale][key];
  return text !== "" ? text : MESSAGES[DEFAULT_LOCALE][key];
}

/**
 * Translate and fill `{name}` placeholders. A placeholder without a value is left as written, so a
 * missing value shows up in tests instead of silently disappearing.
 */
export function formatMessage(locale: Locale, key: MessageKey, values: Readonly<Record<string, string | number>>): string {
  return translate(locale, key).replace(/\{(\w+)\}/g, (whole, name: string) =>
    Object.hasOwn(values, name) ? String(values[name]) : whole,
  );
}
