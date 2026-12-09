export const SALES_CHANNELS = ["lineman", "grab", "shopee"] as const;
export type SalesChannel = (typeof SALES_CHANNELS)[number];

export const CHANNEL_LABELS: Record<SalesChannel, string> = {
  lineman: "LINE MAN",
  grab: "Grab Food",
  shopee: "ShopeeFood",
};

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

export function isMissingFinanceTable(error: { code?: string } | null | undefined) {
  return Boolean(error && ["42P01", "PGRST205", "PGRST202", "42883"].includes(error.code ?? ""));
}

/** Today's date in Bangkok as YYYY-MM-DD. Call only in effects/handlers or server code. */
export function bangkokToday() {
  return new Intl.DateTimeFormat("sv-SE", { timeZone: "Asia/Bangkok" }).format(new Date());
}
