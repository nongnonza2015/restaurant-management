// Small rules shared by the new purchase order page and /stock-receiving. Plain logic, tested in purchase.test.mts.

/** A unit an ingredient can be bought in; `factor` converts it to the ingredient's stock unit (1 = the stock unit). */
export type PurchaseUnitOption = { code: string; factor: number };

/**
 * The unit a line starts with after its ingredient is chosen: the one it already had when this ingredient can be
 * bought in it, else kilograms or litres, else the stock unit. Starting with grams turned "5" into five grams.
 */
export function startingPurchaseUnit(options: PurchaseUnitOption[], previous = ""): string {
  if (options.some((unit) => unit.code === previous)) return previous;
  const by = (factor: number) => options.find((unit) => Number(unit.factor) === factor);
  return (by(1000) ?? by(1) ?? options[0])?.code ?? "";
}

/** A number typed in a box. An empty box is not a number: Number("") would silently make it 0. */
export function typedNumber(text: string): number {
  return text.trim() === "" ? Number.NaN : Number(text);
}

/** True when the server never answered, so the change may or may not have been saved. */
export function isLostReply(error: { message?: string; code?: string | null }): boolean {
  return !error.code && /failed to fetch|fetch failed|networkerror|load failed/i.test(error.message ?? "");
}

/** Asked before something is bought for 0 baht: a zero price lowers the cost of every menu that uses it. */
export function zeroPriceQuestion(names: string[]): string {
  return `ราคา 0 บาท: ${names.join(", ")}\n\nถ้าไม่ใช่ของแถม ต้นทุนเมนูที่ใช้ของนี้จะต่ำกว่าจริง\nกดตกลงเฉพาะเมื่อได้ของนี้มาฟรี`;
}

/** Asked before a purchase order is cancelled, or closed while part of it has not arrived. */
export function closeOrderQuestion(poNumber: string, supplier: string, partlyReceived: boolean): string {
  return partlyReceived
    ? `ปิดใบ ${poNumber} (${supplier}) โดยไม่รอของที่เหลือ?\n\nของที่รับเข้าคลังแล้วยังอยู่ครบ แต่จะรับของเพิ่มตามใบนี้ไม่ได้อีก`
    : `ยกเลิกใบ ${poNumber} (${supplier})?\n\nยกเลิกแล้วรับของตามใบนี้ไม่ได้ ถ้าส่งใบให้ผู้จำหน่ายแล้ว อย่าลืมแจ้งด้วย`;
}

/** Something to buy, in the ingredient's stock unit (g, ml, piece). */
export type Need = { ingredientId: string; qty: number };

/** The most lines create_purchase_order takes in one order. */
export const MAX_ORDER_LINES = 30;

/** The address of the new order page with lines to start from, e.g. what the prep plan is short of. */
export function newOrderPath(needs: Need[]): string {
  const lines = needs.filter((need) => need.qty > 0).slice(0, MAX_ORDER_LINES)
    .map((need) => `${need.ingredientId}:${Math.round(need.qty * 1000) / 1000}`);
  return lines.length ? `/purchase-orders/new?need=${lines.join(",")}` : "/purchase-orders/new";
}

/** Reads the lines back from the address. Anything that is not an id with a positive amount is left out. */
export function readNeeds(search: string): Need[] {
  const text = new URLSearchParams(search).get("need") ?? "";
  const needs = text.split(",").flatMap((part) => {
    const [, ingredientId, amount] = /^([0-9a-f-]{36}):(\d+(?:\.\d+)?)$/i.exec(part) ?? [];
    return ingredientId && Number(amount) > 0 ? [{ ingredientId, qty: Number(amount) }] : [];
  });
  return [...new Map(needs.map((need) => [need.ingredientId, need])).values()].slice(0, MAX_ORDER_LINES);
}

/** The amount to order in a purchase unit, rounded up to what a shop sells: 0.1 kg or litre, else whole units. */
export function buyQuantity(qtyBase: number, factor: number): number {
  if (!(qtyBase > 0) || !(factor > 0)) return 0;
  const steps = factor === 1000 ? 10 : 1; // per purchase unit
  return Math.ceil((qtyBase / factor) * steps - 1e-6) / steps;
}
