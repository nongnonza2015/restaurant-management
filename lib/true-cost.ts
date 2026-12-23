// What one box really costs: the recipe, plus everything that never appears in a recipe (bag, stamp and ink,
// electricity, water, gas, kitchen paper...), plus food that is thrown away.
//
// Planning only. Nothing here is posted to the accounts: bills go to expenses, so they are never counted twice.
// Pure functions, no imports, so `npm run test:unit` can run them in plain Node.

/** Menus in this category are extras put in the same box, so they carry no box, bag or monthly share. */
export const EXTRAS_CATEGORY = "เพิ่มเติม";

export type CostBasis = "box" | "order" | "month" | "uses";

export type CostItem = {
  description: string;
  basis: CostBasis;
  /** Cost = price / pack_qty * qty_used, per box, order or month. */
  price: number;
  pack_qty: number;
  qty_used: number;
  /** A box or cutlery: skipped for a menu that already has packaging in its recipe. */
  skip_if_packaged: boolean;
  is_estimate: boolean;
  is_active: boolean;
  note: string | null;
};

export type Volume = { boxesPerMonth: number; boxesPerOrder: number; wastePercent: number };

/** Used until the shop has sold enough to measure: 10 boxes a day. Low on purpose, so costs are not flattered. */
export const ASSUMED_VOLUME: Volume = { boxesPerMonth: 300, boxesPerOrder: 1.5, wastePercent: 3 };
/** Fewer boxes than this in 30 days is a trial, not a pace. */
const ENOUGH_BOXES = 30;
/** Less than a week of sales says little about a month. */
const ENOUGH_DAYS = 7;

export const BASIS_LABELS: Record<CostBasis, string> = {
  box: "ทุกกล่อง",
  order: "ทุกออเดอร์",
  month: "ทุกเดือน (เฉลี่ยต่อกล่อง)",
  uses: "ซื้อครั้งเดียวใช้ได้หลายกล่อง",
};

/** What the two quantity fields mean for each way of spreading a price. */
export const BASIS_FIELDS: Record<CostBasis, { pack: string; used: string; per: string }> = {
  box: { pack: "ได้กี่ชิ้น", used: "ใช้กี่ชิ้นต่อกล่อง", per: "ต่อกล่อง" },
  order: { pack: "ได้กี่ชิ้น", used: "ใช้กี่ชิ้นต่อออเดอร์", per: "ต่อออเดอร์" },
  month: { pack: "ได้กี่หน่วย", used: "ใช้กี่หน่วยต่อเดือน", per: "ต่อเดือน" },
  uses: { pack: "ใช้ได้กี่ครั้งจนหมด", used: "ใช้กี่ครั้งต่อกล่อง", per: "ต่อกล่อง" },
};

/** Baht per box, order or month, before it is spread over boxes. */
export const spend = (item: Pick<CostItem, "price" | "pack_qty" | "qty_used">) => (item.price / item.pack_qty) * item.qty_used;

/** Baht per box. */
export function costPerBox(item: Pick<CostItem, "basis" | "price" | "pack_qty" | "qty_used">, volume: Volume) {
  if (item.basis === "order") return spend(item) / volume.boxesPerOrder;
  if (item.basis === "month") return spend(item) / volume.boxesPerMonth;
  return spend(item);
}

type MenuCost = {
  /** Recipe cost of one box, packaging included. */
  cost_per_serving: number;
  packaging_cost: number;
  has_packaging: boolean;
  /** Goes into another menu's box (an extra egg): only its food counts. */
  isExtra: boolean;
};

export function trueCost(menu: MenuCost, items: CostItem[], volume: Volume) {
  const food = menu.cost_per_serving - menu.packaging_cost;
  const applies = (item: CostItem) => item.is_active && !menu.isExtra && !(item.skip_if_packaged && menu.has_packaging);
  const sum = (list: CostItem[]) => list.filter(applies).reduce((total, item) => total + costPerBox(item, volume), 0);
  const packaging = menu.packaging_cost + sum(items.filter((item) => item.skip_if_packaged));
  const monthly = sum(items.filter((item) => !item.skip_if_packaged && item.basis === "month"));
  const supplies = sum(items.filter((item) => !item.skip_if_packaged && item.basis !== "month"));
  const waste = (food * volume.wastePercent) / 100;
  return { food, packaging, supplies, monthly, waste, total: food + packaging + supplies + monthly + waste };
}

/** What is left of a selling price after the app's GP. */
export const netPrice = (price: number, gpPercent: number) => price * (1 - gpPercent / 100);

/** The lowest price that does not lose money on this channel. */
export const breakEvenPrice = (cost: number, gpPercent: number) => cost / (1 - gpPercent / 100);

/** Bills that come every month however many boxes are sold. */
export const monthlyBills = (items: CostItem[]) =>
  items.filter((item) => item.is_active && item.basis === "month").reduce((total, item) => total + spend(item), 0);

/** Boxes a month needed to cover the monthly bills, when each box leaves `marginPerBox` before those bills. */
export function boxesToCover(bills: number, marginPerBox: number) {
  return marginPerBox > 0 ? Math.ceil(bills / marginPerBox) : null;
}

/**
 * Boxes a month and boxes an order from the last 30 days of sales; null while there is too little to tell.
 * `days` counts from the first sale in those 30 days until yesterday, so a shop that has been open for ten days
 * is not measured as if it had taken a whole month to sell that little.
 */
export function measuredVolume(boxes: number, orders: number, days = 30): Pick<Volume, "boxesPerMonth" | "boxesPerOrder"> | null {
  if (boxes < ENOUGH_BOXES || days < ENOUGH_DAYS) return null;
  return {
    boxesPerMonth: Math.round((boxes / Math.min(30, days)) * 30),
    boxesPerOrder: orders > 0 ? Math.max(1, boxes / orders) : ASSUMED_VOLUME.boxesPerOrder,
  };
}

type StarterItem = Omit<CostItem, "is_estimate" | "is_active" | "note" | "skip_if_packaged"> & { note: string; guess?: boolean; packaging?: boolean };

const STARTER: StarterItem[] = [
  { description: "กล่องอาหาร", basis: "box", price: 129, pack_qty: 50, qty_used: 1, packaging: true,
    note: "กล่องชานอ้อย 50 ใบ 129 บาท HomePro คิดเฉพาะเมนูที่ยังไม่ได้ใส่กล่องไว้ในสูตร" },
  { description: "ชุดช้อนส้อม", basis: "box", price: 170, pack_qty: 100, qty_used: 1, packaging: true,
    note: "แพ็กซอง 100 ชุด 170 บาท Makro PRO คิดเฉพาะเมนูที่ยังไม่ได้ใส่ช้อนส้อมไว้ในสูตร" },
  { description: "ถุงหิ้ว", basis: "order", price: 150, pack_qty: 50, qty_used: 1,
    note: "ถุงกระดาษหูหิ้ว 50 ใบ 150 บาท ถ้าใช้ถุงพลาสติกให้แก้ราคา" },
  { description: "ตรายางโลโก้", basis: "uses", price: 270, pack_qty: 10000, qty_used: 1, guess: true,
    note: "แบบหมึกในตัว 270 บาท Signmart จำนวนครั้งที่ปั๊มได้เป็นค่าประมาณ" },
  { description: "หมึกเติมตรายาง", basis: "uses", price: 80, pack_qty: 5000, qty_used: 1, guess: true,
    note: "ยังไม่พบราคาขวดเติม ใส่ไว้ 80 บาทต่อ 5,000 ครั้ง แก้ตามที่ซื้อจริง" },
  { description: "ค่าไฟครัว", basis: "month", price: 4.23, pack_qty: 1, qty_used: 160, guess: true,
    note: "3.95 บาทต่อหน่วยรวม VAT เป็น 4.23 ประมาณ 160 หน่วยจากตู้เย็น หม้อหุงข้าว พัดลม และไฟ" },
  { description: "ค่าน้ำ", basis: "month", price: 150, pack_qty: 1, qty_used: 1, guess: true,
    note: "ค่าประมาณ แก้ตามบิลจริง" },
  { description: "แก๊สหุงต้ม", basis: "month", price: 423, pack_qty: 1, qty_used: 1.2, guess: true,
    note: "ถัง 15 กก. 423 บาท ประมาณ 1.2 ถังต่อเดือน" },
  { description: "ทิชชู่ทำอาหาร", basis: "month", price: 189, pack_qty: 6, qty_used: 4, guess: true,
    note: "Scott 6 ม้วน 189 บาท Big C ประมาณ 4 ม้วนต่อเดือน" },
  { description: "ถุงมือทำอาหาร", basis: "month", price: 165, pack_qty: 100, qty_used: 120, guess: true,
    note: "ไนไตร 100 ชิ้น 165 บาท ประมาณวันละ 4 ชิ้น" },
  { description: "น้ำยาล้างจาน ฟองน้ำ", basis: "month", price: 120, pack_qty: 1, qty_used: 1, guess: true,
    note: "ค่าประมาณ แก้ตามที่ซื้อจริง" },
  { description: "ถุงขยะ", basis: "month", price: 50, pack_qty: 1, qty_used: 1.5, guess: true,
    note: "กก.ละ 50 บาท ประมาณเดือนละ 1.5 กก." },
  { description: "ฟิล์มถนอมอาหาร ถุงซีล", basis: "month", price: 80, pack_qty: 1, qty_used: 1, guess: true,
    note: "ค่าประมาณ แก้ตามที่ซื้อจริง" },
  { description: "ของจิปาถะอื่น ๆ", basis: "month", price: 100, pack_qty: 1, qty_used: 1, guess: true,
    note: "หนังยาง เทป ปากกา ของใช้เล็กน้อยที่ไม่อยากจดทีละชิ้น" },
];

/** First figures for a new shop, looked up or estimated in December 2026. Each note says which. */
export const STARTER_COST_ITEMS: CostItem[] = STARTER.map(({ guess, packaging, ...item }) => ({
  ...item, skip_if_packaged: Boolean(packaging), is_estimate: Boolean(guess), is_active: true,
}));
