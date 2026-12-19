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

/** `words` in a description point to the category. The values must match 202612190003_expense_categories.sql. */
export const EXPENSE_CATEGORIES = [
  { value: "rent", label: "ค่าเช่าที่", examples: "ค่าเช่าครัว ค่ามัดจำ", words: ["ค่าเช่า", "เช่าที่", "มัดจำ"] },
  { value: "utilities", label: "ค่าน้ำ-ค่าไฟ-อินเทอร์เน็ต", examples: "บิลไฟ บิลน้ำ เน็ต โทรศัพท์", words: ["ค่าไฟ", "ไฟฟ้า", "ค่าน้ำ", "ประปา", "บิลน้ำ", "บิลไฟ", "เน็ต", "โทรศัพท์"] },
  { value: "gas", label: "ค่าแก๊ส", examples: "ถังแก๊สหุงต้ม", words: ["แก๊ส", "แก็ส", "ก๊าซ"] },
  { value: "labor", label: "ค่าแรง / เงินเดือน", examples: "ค่าจ้างผู้ช่วย เงินเดือน โอที", words: ["ค่าแรง", "ค่าจ้าง", "เงินเดือน", "พนักงาน", "ผู้ช่วย", "โอที"] },
  { value: "supplies", label: "ของใช้สิ้นเปลืองในครัว", examples: "ทิชชู่ ถุงมือ น้ำยาล้างจาน ถุงขยะ ฟิล์ม", words: ["ทิชชู", "กระดาษเช็ด", "ถุงมือ", "น้ำยา", "ฟองน้ำ", "ถุงขยะ", "ฟิล์ม", "ถุงซีล", "ถุงซิป", "หมวกคลุม", "น้ำแข็ง", "ผ้าเช็ด", "ยางรัด", "หนังยาง"] },
  { value: "bags", label: "ถุงหิ้ว / ตรายาง / หมึก / ฉลาก", examples: "ของที่ใช้กับออเดอร์แต่ไม่ได้อยู่ในสูตร", words: ["ถุงหิ้ว", "ถุงกระดาษ", "ถุงหูหิ้ว", "ตรายาง", "ตราปั๊ม", "หมึก", "สติกเกอร์", "สติ๊กเกอร์", "ฉลาก", "นามบัตร"] },
  { value: "equipment", label: "อุปกรณ์ / ซ่อมบำรุง", examples: "กระทะ มีด ตู้เย็น ค่าซ่อม", words: ["อุปกรณ์", "กระทะ", "หม้อ", "มีด", "เขียง", "ตู้เย็น", "ตู้แช่", "เครื่องชั่ง", "เครื่องซีล", "เตา", "ซ่อม"] },
  { value: "transport", label: "ค่าเดินทาง / ขนส่ง", examples: "ค่าส่งให้ลูกค้า น้ำมันรถ ที่จอดรถ", words: ["ค่าส่ง", "น้ำมันรถ", "ค่ารถ", "ไรเดอร์", "วินมอเตอร์ไซค์", "แท็กซี่", "ทางด่วน", "ที่จอด", "ขนส่ง", "เดินทาง"] },
  { value: "marketing", label: "ค่าโฆษณา / โปรโมชันในแอป", examples: "ยิงแอด คูปอง ใบปลิว", words: ["โฆษณา", "ยิงแอด", "ค่าแอด", "คูปอง", "โปรโมต", "โปรโมท", "โปรโมชัน", "ใบปลิว", "ป้าย"] },
  { value: "software", label: "เว็บไซต์ / โปรแกรม / ระบบ", examples: "โดเมน โฮสต์ LINE OA รายเดือน", words: ["โดเมน", "โฮสต์", "เว็บ", "line oa", "โปรแกรม", "ซอฟต์แวร์"] },
  { value: "testing", label: "ทดลองสูตร / ถ่ายรูปอาหาร", examples: "ซื้อของลองเมนูใหม่ ชิมตัวอย่าง", words: ["ทดลอง", "ลองสูตร", "ลองเมนู", "ชิม", "ถ่ายรูป", "ช่างภาพ"] },
  { value: "fees", label: "ค่าธรรมเนียม / ภาษี / ใบอนุญาต", examples: "ภาษี ค่าโอน ใบอนุญาต ตรวจสุขภาพ", words: ["ภาษี", "ธรรมเนียม", "ใบอนุญาต", "จดทะเบียน", "ตรวจสุขภาพ", "อบรม", "ทำบัญชี", "ประกัน"] },
  { value: "refund", label: "คืนเงิน / ชดเชยลูกค้า", examples: "คืนเงินออเดอร์ผิด ส่งกล่องใหม่ให้", words: ["คืนเงิน", "ชดเชย", "เคลม"] },
  { value: "other", label: "อื่น ๆ (ไม่เข้าหมวดไหนเลย)", examples: "ลองดูหมวดข้างบนก่อน แล้วเขียนรายการให้ชัด", words: [] },
] as const;
export type ExpenseCategory = (typeof EXPENSE_CATEGORIES)[number]["value"];

/** The category a description points to, or null. The most matching letters win: "ซ่อมเตาแก๊ส" is a repair, not gas. */
export function suggestExpenseCategory(description: string): ExpenseCategory | null {
  const text = description.toLowerCase();
  let best: ExpenseCategory | null = null;
  let most = 0;
  for (const { value, words } of EXPENSE_CATEGORIES) {
    const letters = words.reduce((sum, word) => sum + (text.includes(word) ? word.length : 0), 0);
    if (letters > most) [best, most] = [value, letters];
  }
  return best;
}

export const EXPENSE_LABELS = Object.fromEntries(
  EXPENSE_CATEGORIES.map((c) => [c.value, c.label])
) as Record<ExpenseCategory, string>;

export const FINANCE_MIGRATION_HINT =
  "กรุณารันไฟล์ 202612090002_sales_and_accounting.sql ใน Supabase (SQL Editor) ก่อนใช้งานส่วนยอดขายและบัญชี";

/** File to run in Supabase before payouts can be matched with the apps' transfers. */
export const PAYOUT_MIGRATION_HINT =
  "ยังใช้ฟีเจอร์ยอดโอนจากแอปไม่ได้ กรุณารันไฟล์ 202612090013_payout_reconciliation.sql ใน Supabase (SQL Editor) ก่อน";

/** File to run in Supabase before estimated prices, the menu set and the true cost page can be used. */
export const TRUE_COST_MIGRATION_HINT =
  "กรุณารันไฟล์ 202612190002_true_cost_and_menu_set.sql ใน Supabase (SQL Editor) ก่อน";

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
