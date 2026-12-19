// Turns raw audit_log rows into something an owner can read. Pure functions, no imports,
// so `npm run test:unit` can run them in plain Node.

export const AUDIT_TABLES: Record<string, string> = {
  daily_sales_summaries: "ยอดขายรายวัน",
  expenses: "รายจ่าย",
  sales_channel_settings: "GP ช่องทางขาย",
  channel_menu_prices: "ราคาเมนูในแอป",
  payout_batches: "ยอดโอนจากแอป",
  accounting_locks: "ปิดงวดบัญชี",
  organization_members: "สมาชิกและบทบาท",
  menu_price_promotions: "ราคาโปรโมชันตามช่วงวันที่",
  ingredients: "ลบวัตถุดิบ",
  suppliers: "ลบผู้จำหน่าย",
  menu_recipes: "ลบสูตรอาหาร",
};

export const AUDIT_ACTIONS: Record<string, string> = { INSERT: "เพิ่ม", UPDATE: "แก้ไข", DELETE: "ลบ" };

const COLUMN_LABELS: Record<string, string> = {
  channel: "ช่องทาง", sale_date: "วันที่ขาย", expense_date: "วันที่", description: "รายการ", category: "หมวด",
  amount: "จำนวนเงิน", note: "หมายเหตุ", gp_percent: "GP %", price: "ราคา", gross_amount: "ยอดขายรวม",
  shop_discount: "ส่วนลดร้าน", net_received: "ยอดรับ", payout_amount: "ยอดโอนที่กรอก", food_cost: "ต้นทุนอาหาร",
  order_count: "ออเดอร์", has_missing_cost: "ต้นทุนไม่ครบ", closed_through: "ปิดงวดถึง", role: "บทบาท",
  user_id: "ผู้ใช้", expected_amount: "ยอดที่ระบบคาดไว้", received_on: "วันที่รับเงิน", period_start: "ช่วงเริ่ม",
  period_end: "ช่วงสิ้นสุด", day_count: "จำนวนวัน", payout_batch_id: "จับคู่ยอดโอน", min_stock_qty: "ขั้นต่ำ",
  name: "ชื่อ", sku: "SKU", base_unit_code: "หน่วยฐาน", recipe_code: "รหัสสูตร", contact_name: "ผู้ติดต่อ", phone: "โทรศัพท์",
  start_date: "วันเริ่มโปร", end_date: "วันสิ้นสุดโปร",
};

// Bookkeeping columns that say nothing a person cares about.
const HIDDEN = new Set([
  "id", "organization_id", "created_by", "created_at", "updated_by", "updated_at", "txid", "recipe_id",
]);

export type AuditChange = { column: string; from: string | null; to: string | null };
export type AuditRow = {
  id: number; at: string; user_id: string | null; table_name: string; action: string; label: string | null;
  old_data: Record<string, unknown> | null; new_data: Record<string, unknown> | null;
};

const CHANNELS: Record<string, string> = { lineman: "LINE MAN", grab: "Grab Food", shopee: "ShopeeFood", walkin: "หน้าร้าน / ขายตรง" };
const EXPENSES: Record<string, string> = {
  rent: "ค่าเช่าที่", utilities: "ค่าน้ำ-ค่าไฟ-อินเทอร์เน็ต", gas: "ค่าแก๊ส", labor: "ค่าแรง / เงินเดือน",
  marketing: "ค่าโฆษณา / โปรโมชันในแอป", equipment: "อุปกรณ์ / ซ่อมบำรุง", transport: "ค่าเดินทาง / ขนส่ง",
  fees: "ค่าธรรมเนียม / ภาษี / ใบอนุญาต", other: "อื่น ๆ",
};
const ROLES: Record<string, string> = { owner: "เจ้าของ", manager: "ผู้จัดการ", purchasing: "จัดซื้อ", kitchen: "ครัว" };

const MONEY_COLUMNS = new Set([
  "amount", "gross_amount", "shop_discount", "net_received", "payout_amount", "food_cost", "expected_amount", "price",
]);
const baht = new Intl.NumberFormat("th-TH", { style: "currency", currency: "THB", maximumFractionDigits: 2 });
const thaiDate = new Intl.DateTimeFormat("th-TH", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" });
const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;

/** A readable value for one column ("grab" -> "Grab Food", true -> "ใช่", 2705 -> "฿2,705.00", long ids shortened). */
export function formatAuditValue(column: string, value: unknown): string | null {
  if (value === null || value === undefined || value === "") return null;
  if (typeof value === "boolean") return value ? "ใช่" : "ไม่";
  const text = String(value);
  if (MONEY_COLUMNS.has(column) && Number.isFinite(Number(text))) return baht.format(Number(text));
  if (ISO_DATE.test(text)) return thaiDate.format(new Date(`${text}T00:00:00Z`));
  if (column === "channel") return CHANNELS[text] ?? text;
  if (column === "category") return EXPENSES[text] ?? text;
  if (column === "role") return ROLES[text] ?? text;
  if (column === "user_id" || column === "payout_batch_id") return `····${text.slice(-4)}`;
  if (column === "gp_percent") return `${Number(text)}%`;
  return text;
}

/**
 * The changes to show for a row. UPDATE: every changed column as before -> after.
 * INSERT / DELETE: the meaningful columns of the row (nothing -> value, value -> nothing).
 */
export function summarizeChanges(row: Pick<AuditRow, "action" | "old_data" | "new_data">, limit = 8): AuditChange[] {
  const before = row.old_data ?? {};
  const after = row.new_data ?? {};
  const columns = [...new Set([...Object.keys(before), ...Object.keys(after)])].filter((c) => !HIDDEN.has(c));
  const changes = columns.map((column) => ({
    column: COLUMN_LABELS[column] ?? column,
    from: formatAuditValue(column, before[column]),
    to: formatAuditValue(column, after[column]),
  })).filter((c) => c.from !== c.to);
  return changes.slice(0, limit);
}

/** Who did it: "คุณ" for the viewer, the last four characters of the id for others, "ระบบ" for no user. */
export function describeActor(userId: string | null, viewerId: string) {
  if (!userId) return "ระบบ";
  return userId === viewerId ? "คุณ" : `ผู้ใช้ ····${userId.slice(-4)}`;
}

/** The record's name as stored ("grab · 2026-11-17 · ค่าเช่า") with channel codes and dates made readable. */
export function formatAuditLabel(label: string | null): string | null {
  if (!label) return null;
  return label.split(" · ").map((part) => {
    if (part in CHANNELS) return CHANNELS[part];
    if (ISO_DATE.test(part)) return thaiDate.format(new Date(`${part}T00:00:00Z`));
    return part;
  }).join(" · ");
}
