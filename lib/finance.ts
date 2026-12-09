/** Delivery apps. Each takes a GP %, which must be set before their sales can be recorded. */
export const APP_CHANNELS = ["lineman", "grab", "shopee"] as const;
/** Sales at the counter / own customers (cash, QR, card). No GP; an optional payment fee. */
export const WALK_IN_CHANNEL = "walkin" as const;
export const SALES_CHANNELS = [...APP_CHANNELS, WALK_IN_CHANNEL] as const;

export type AppChannel = (typeof APP_CHANNELS)[number];
export type SalesChannel = (typeof SALES_CHANNELS)[number];

export const CHANNEL_LABELS: Record<SalesChannel, string> = {
  lineman: "LINE MAN",
  grab: "Grab Food",
  shopee: "ShopeeFood",
  walkin: "หน้าร้าน / ขายตรง",
};

export function isAppChannel(channel: string): channel is AppChannel {
  return (APP_CHANNELS as readonly string[]).includes(channel);
}

/** File to run in Supabase before the walk-in channel can be saved. */
export const WALK_IN_MIGRATION_HINT =
  "ยังบันทึกช่องทางหน้าร้านไม่ได้ กรุณารันไฟล์ 202612090012_walkin_channel.sql ใน Supabase (SQL Editor) ก่อน";

export const EXPENSE_CATEGORIES = [
  { value: "rent", label: "ค่าเช่าที่" },
  { value: "utilities", label: "ค่าน้ำ-ค่าไฟ-อินเทอร์เน็ต" },
  { value: "gas", label: "ค่าแก๊ส" },
  { value: "labor", label: "ค่าแรง / เงินเดือน" },
  { value: "marketing", label: "ค่าโฆษณา / โปรโมชันในแอป" },
  { value: "equipment", label: "อุปกรณ์ / ซ่อมบำรุง" },
  { value: "transport", label: "ค่าเดินทาง / ขนส่ง" },
  { value: "fees", label: "ค่าธรรมเนียม / ภาษี / ใบอนุญาต" },
  { value: "other", label: "อื่น ๆ" },
] as const;
export type ExpenseCategory = (typeof EXPENSE_CATEGORIES)[number]["value"];

export const EXPENSE_LABELS = Object.fromEntries(
  EXPENSE_CATEGORIES.map((c) => [c.value, c.label])
) as Record<ExpenseCategory, string>;

export const FINANCE_MIGRATION_HINT =
  "กรุณารันไฟล์ 202612090002_sales_and_accounting.sql ใน Supabase (SQL Editor) ก่อนใช้งานส่วนยอดขายและบัญชี";

/** File to run in Supabase before payouts can be matched with the apps' transfers. */
export const PAYOUT_MIGRATION_HINT =
  "ยังใช้ฟีเจอร์ยอดโอนจากแอปไม่ได้ กรุณารันไฟล์ 202612090013_payout_reconciliation.sql ใน Supabase (SQL Editor) ก่อน";

/**
 * True when a database feature added by a later migration is not installed yet:
 * missing table/function (42P01, PGRST205, PGRST202, 42883) or missing column (42703, PGRST204).
 * Pages use it to hide a panel instead of failing, so the app can be deployed before the SQL is run.
 */
export function isMissingFeature(error: { code?: string } | null | undefined) {
  return Boolean(error && ["42P01", "PGRST205", "PGRST202", "42883", "42703", "PGRST204"].includes(error.code ?? ""));
}

export function isMissingFinanceTable(error: { code?: string } | null | undefined) {
  return Boolean(error && ["42P01", "PGRST205", "PGRST202", "42883"].includes(error.code ?? ""));
}

/** Today's date in Bangkok as YYYY-MM-DD. Call only in effects/handlers or server code. */
export function bangkokToday() {
  return new Intl.DateTimeFormat("sv-SE", { timeZone: "Asia/Bangkok" }).format(new Date());
}

/**
 * Thai VAT registration threshold: yearly revenue above this means registering is required.
 * Used only to warn early; tax questions go to an accountant.
 */
export const VAT_REGISTRATION_THRESHOLD = 1_800_000;
export const VAT_WARNING_RATIO = 0.8;

export type VatLevel = "ok" | "near" | "over";

/** How close year-to-date sales are to the VAT threshold. */
export function vatStatus(yearToDateSales: number) {
  const ratio = Math.max(0, yearToDateSales) / VAT_REGISTRATION_THRESHOLD;
  const level: VatLevel = ratio >= 1 ? "over" : ratio >= VAT_WARNING_RATIO ? "near" : "ok";
  return { ratio, level };
}

/** 1 for January 1st. Input is a YYYY-MM-DD string. */
export function dayOfYear(isoDate: string) {
  const [year, month, day] = isoDate.split("-").map(Number);
  return Math.round((Date.UTC(year, month - 1, day) - Date.UTC(year, 0, 1)) / 86_400_000) + 1;
}

/** Rough full-year sales if the pace so far continues. Null while the year is too young to say. */
export function projectYearSales(yearToDateSales: number, isoDate: string) {
  const elapsed = dayOfYear(isoDate);
  if (yearToDateSales <= 0 || elapsed < 30) return null;
  const year = Number(isoDate.slice(0, 4));
  const daysInYear = (Date.UTC(year + 1, 0, 1) - Date.UTC(year, 0, 1)) / 86_400_000;
  return (yearToDateSales / elapsed) * daysInYear;
}
