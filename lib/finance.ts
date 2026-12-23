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
  { value: "supplies", label: "ของใช้สิ้นเปลืองในครัว", examples: "ทิชชู่ ถุงมือ น้ำยาล้างจาน ถุงขยะ ฟิล์ม", words: ["ทิชชู", "กระดาษเช็ด", "ถุงมือ", "น้ำยา", "ค่าน้ำยา", "ฟองน้ำ", "ถุงขยะ", "ฟิล์ม", "ถุงซีล", "ถุงซิป", "หมวกคลุม", "น้ำแข็ง", "ค่าน้ำแข็ง", "ผ้าเช็ด", "ยางรัด", "หนังยาง"] },
  { value: "bags", label: "ถุงหิ้ว / ตรายาง / หมึก / ฉลาก", examples: "ของที่ใช้กับออเดอร์แต่ไม่ได้อยู่ในสูตร", words: ["ถุงหิ้ว", "ถุงกระดาษ", "ถุงหูหิ้ว", "ตรายาง", "ตราปั๊ม", "หมึก", "สติกเกอร์", "สติ๊กเกอร์", "ฉลาก", "นามบัตร"] },
  { value: "equipment", label: "อุปกรณ์ / ซ่อมบำรุง", examples: "กระทะ มีด ตู้เย็น ค่าซ่อม", words: ["อุปกรณ์", "กระทะ", "หม้อ", "มีด", "เขียง", "ตู้เย็น", "ตู้แช่", "เครื่องชั่ง", "เครื่องซีล", "เตา", "ซ่อม"] },
  { value: "transport", label: "ค่าเดินทาง / ขนส่ง", examples: "ค่าส่งให้ลูกค้า น้ำมันรถ ที่จอดรถ", words: ["ค่าส่ง", "น้ำมันรถ", "ค่าน้ำมัน", "ค่ารถ", "ไรเดอร์", "วินมอเตอร์ไซค์", "แท็กซี่", "ทางด่วน", "ที่จอด", "ขนส่ง", "เดินทาง"] },
  { value: "marketing", label: "ค่าโฆษณา / โปรโมชันในแอป", examples: "ยิงแอด คูปอง ใบปลิว", words: ["โฆษณา", "ยิงแอด", "ค่าแอด", "คูปอง", "โปรโมต", "โปรโมท", "โปรโมชัน", "ใบปลิว", "ป้าย"] },
  { value: "software", label: "เว็บไซต์ / โปรแกรม / ระบบ", examples: "โดเมน โฮสต์ LINE OA รายเดือน", words: ["โดเมน", "โฮสต์", "เว็บ", "line oa", "โปรแกรม", "ซอฟต์แวร์"] },
  { value: "testing", label: "ทดลองสูตร / ถ่ายรูปอาหาร", examples: "ซื้อของลองเมนูใหม่ ชิมตัวอย่าง", words: ["ทดลอง", "ลองสูตร", "ลองเมนู", "ชิม", "ถ่ายรูป", "ช่างภาพ"] },
  { value: "fees", label: "ค่าธรรมเนียม / ภาษี / ใบอนุญาต", examples: "ภาษี ค่าโอน ใบอนุญาต ตรวจสุขภาพ", words: ["ภาษี", "ธรรมเนียม", "ใบอนุญาต", "จดทะเบียน", "ตรวจสุขภาพ", "อบรม", "ทำบัญชี", "ประกัน"] },
  { value: "refund", label: "คืนเงิน / ชดเชยลูกค้า", examples: "คืนเงินออเดอร์ผิด ส่งกล่องใหม่ให้", words: ["คืนเงิน", "ชดเชย", "เคลม"] },
  { value: "other", label: "อื่น ๆ (ไม่เข้าหมวดไหนเลย)", examples: "ลองดูหมวดข้างบนก่อน แล้วเขียนรายการให้ชัด", words: [] },
] as const;
export type ExpenseCategory = (typeof EXPENSE_CATEGORIES)[number]["value"];

/** Words that contain a category's word but mean something else: "ค่าไฟเบอร์" is not the electricity bill, fish sauce not the water. */
const NOT_A_HINT = [
  "ไฟเบอร์", "น้ำมันพืช", "น้ำมันรำข้าว", "น้ำมันปาล์ม", "น้ำมันหอย", "น้ำปลา", "น้ำตาล", "น้ำจิ้ม", "น้ำพริก", "น้ำส้ม",
];

/** The category a description points to, or null. The most matching letters win: "ซ่อมเตาแก๊ส" is a repair, not gas. */
export function suggestExpenseCategory(description: string): ExpenseCategory | null {
  const text = NOT_A_HINT.reduce((rest, word) => rest.replaceAll(word, " "), description.toLowerCase());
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

/**
 * Rough full-year sales if the pace so far continues, or null in the first 30 days of selling. `firstSale` is the
 * first day with sales this year: a shop that opened in July must not have January to June in its average.
 */
export function projectYearSales(yearToDateSales: number, isoDate: string, firstSale = `${isoDate.slice(0, 4)}-01-01`) {
  const today = dayOfYear(isoDate);
  const elapsed = today - dayOfYear(firstSale) + 1;
  if (yearToDateSales <= 0 || elapsed < 30) return null;
  const year = Number(isoDate.slice(0, 4));
  const daysInYear = (Date.UTC(year + 1, 0, 1) - Date.UTC(year, 0, 1)) / 86_400_000;
  return yearToDateSales + (yearToDateSales / elapsed) * (daysInYear - today);
}

const MONTH_DAYS = 30;
/** Less than a week of selling says little about a month. */
export const ENOUGH_OPEN_DAYS = 7;

/**
 * How many plates a day cover the shop's bills. The bills are spread over the days the shop sold something, the same
 * days the average is taken from: spread over every calendar day, a shop that opens 22 days a month looks profitable
 * while it loses money. `needed` is null when a plate leaves nothing.
 *
 * Rent and wages are paid for a whole month. `openDays` counts the days since the first sale: in a shop that opened
 * less than a month ago the selling days are counted as a month at the same pace. `enough` is false in the first week.
 */
export function breakEven({ expenses, net, foodCost, plates, salesDays, openDays = MONTH_DAYS }: {
  expenses: number; net: number; foodCost: number; plates: number; salesDays: number; openDays?: number;
}) {
  const perPlate = plates > 0 ? (net - foodCost) / plates : 0;
  const billDays = salesDays * Math.max(1, MONTH_DAYS / Math.max(1, openDays));
  const billsPerDay = billDays > 0 ? expenses / billDays : 0;
  return {
    perPlate, billsPerDay,
    platesPerDay: salesDays > 0 ? plates / salesDays : 0,
    needed: perPlate > 0 ? Math.ceil(billsPerDay / perPlate - 1e-9) : null,
    enough: openDays >= ENOUGH_OPEN_DAYS,
  };
}

/**
 * Prices that make one dish earn the same on every app. The app where it earns most now sets the mark; the others get
 * the price, in whole baht, that reaches it after their own GP. Null: already there, or a price or GP is missing.
 */
export function equalProfitPrices(cost: number, apps: readonly { price: number | null; gp: number | null }[]): (number | null)[] {
  const profits = apps.map(({ price, gp }) => (price === null || gp === null || gp >= 1 ? null : price * (1 - gp) - cost));
  const known = profits.filter((profit) => profit !== null);
  const best = Math.max(...known);
  if (known.length < 2 || best <= 0) return apps.map(() => null); // a loss everywhere is not something to copy
  return apps.map(({ price, gp }, index) => {
    if (profits[index] === null) return null;
    const needed = Math.ceil(Math.round((best + cost) / (1 - gp!) * 100) / 100);
    return best - profits[index]! >= 0.005 && needed > price! ? needed : null;
  });
}

export type ChannelDay = { channel: string; order_count: number; net_received: number; food_cost: number; gross_amount: number; plates: number };

/**
 * What each channel really left after its fees and the food, per order and per dish. The number of orders is optional
 * on /sales, so the profit per order looks only at the days that have it (`someDaysWithoutOrders`: some have not). A day
 * can also be saved with only the app's transfer: its money is in `profit`, but not in the profit per plate or order.
 */
export function profitByChannel(days: readonly ChannelDay[]) {
  const channels = new Map<string, {
    orders: number; plates: number; gross: number; net: number; food: number; platedProfit: number; orderedProfit: number;
    someDaysWithoutOrders: boolean; someDaysWithoutPlates: boolean;
  }>();
  for (const day of days) {
    const sum = channels.get(day.channel) ?? {
      orders: 0, plates: 0, gross: 0, net: 0, food: 0, platedProfit: 0, orderedProfit: 0, someDaysWithoutOrders: false, someDaysWithoutPlates: false,
    };
    const profit = day.net_received - day.food_cost;
    if (day.plates > 0) {
      sum.platedProfit += profit;
      if (day.order_count > 0) {
        sum.orders += day.order_count;
        sum.orderedProfit += profit;
      } else sum.someDaysWithoutOrders = true;
    } else if (day.net_received > 0) sum.someDaysWithoutPlates = true;
    sum.plates += day.plates;
    sum.gross += day.gross_amount; sum.net += day.net_received; sum.food += day.food_cost;
    channels.set(day.channel, sum);
  }
  return [...channels].filter(([, sum]) => sum.plates > 0).map(([channel, sum]) => ({
    channel, ...sum, profit: sum.net - sum.food,
    perPlate: sum.platedProfit / sum.plates, perOrder: sum.orders > 0 ? sum.orderedProfit / sum.orders : null,
  })).sort((a, b) => b.perPlate - a.perPlate);
}
