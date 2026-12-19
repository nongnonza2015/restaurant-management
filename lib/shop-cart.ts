export type Product = { id: string; name: string; price: number };
export type Cart = Record<string, number>;

export const MAX_QUANTITY = 99;
export const DELIVERY_FEE = 40;

/** Validate the entire entry. Stripping punctuation can turn a ฿200.50 limit into ฿20,050. */
export function parsePlannerInput(raw: string, field: "boxes" | "budget"): number {
  const text = raw.trim().replace(/[๐-๙]/g, digit => String(digit.charCodeAt(0) - 0x0e50));
  const pattern = field === "boxes" ? /^\d+$/ : /^(?:\d+|\d{1,3}(?:,\d{3})+)(?:\.\d{1,2})?$/;
  if (!pattern.test(text)) return NaN;
  const value = Number(text.replaceAll(",", ""));
  return value <= Number.MAX_SAFE_INTEGER / 100 ? value : NaN;
}

export function matchesDish(dish: { name: string; description: string; category: string }, query: string) {
  const normalize = (text: string) => text.toLowerCase().replaceAll("กระเพรา", "กะเพรา");
  const text = normalize(`${dish.name} ${dish.description} ${dish.category}`);
  return normalize(query).trim().split(/\s+/).every(term => text.includes(term));
}

export function lineOrderUrl(lineId: string | null, message: string) {
  const text = encodeURIComponent(message);
  return lineId
    ? `https://line.me/R/oaMessage/${encodeURIComponent(lineId)}/?${text}`
    : `https://line.me/R/share?text=${text}`;
}

function validQuantity(value: unknown): value is number {
  return typeof value === "number" && Number.isInteger(value) && value >= 1 && value <= MAX_QUANTITY;
}

// Restore quantities only. Names and prices always come from the current menu.
export function readCart(raw: string | null, menu: readonly Product[]): Cart {
  if (!raw) return {};
  let saved: unknown;
  try {
    saved = JSON.parse(raw);
  } catch {
    return {};
  }
  if (!saved || typeof saved !== "object" || Array.isArray(saved)) return {};
  const ids = new Set(menu.map((item) => item.id));
  return Object.fromEntries(
    Object.entries(saved).filter(([id, value]) => ids.has(id) && validQuantity(value)),
  );
}

export function changeQuantity(cart: Cart, id: string, delta: number): Cart {
  if (!Number.isInteger(delta) || !delta) return cart;
  const current = validQuantity(cart[id]) ? cart[id] : 0;
  const quantity = Math.min(MAX_QUANTITY, current + delta);
  if (quantity > 0) return { ...cart, [id]: quantity };
  const next = { ...cart };
  delete next[id];
  return next;
}

export function summarize<T extends Product>(menu: readonly T[], cart: Cart) {
  const lines: { item: T; quantity: number; subtotal: number }[] = [];
  let count = 0;
  let total = 0;
  for (const item of menu) {
    const quantity = cart[item.id];
    if (!validQuantity(quantity)) continue;
    const subtotal = item.price * quantity;
    lines.push({ item, quantity, subtotal });
    count += quantity;
    total += subtotal;
  }
  const deliveryFee = count ? DELIVERY_FEE : 0;
  return { lines, count, total, deliveryFee, grandTotal: total + deliveryFee };
}

// Divide delivery by box, keeping menu prices intact. Assign any remaining
// satang to the first boxes so the split always adds up to the order total.
export function splitDelivery({ lines, count, deliveryFee }: ReturnType<typeof summarize>) {
  if (!count) return [];
  const fee = Math.round(deliveryFee * 100);
  const perBox = Math.floor(fee / count);
  let remainder = fee % count;
  return lines.flatMap(({ item, quantity }) => {
    const extra = Math.min(quantity, remainder);
    remainder -= extra;
    const satang = Math.round(item.price * 100) + perBox;
    return [
      { name: item.name, quantity: extra, satang: satang + 1 },
      { name: item.name, quantity: quantity - extra, satang },
    ].filter(row => row.quantity > 0);
  });
}

type BoxPlan =
  | { kind: "ready"; cart: Cart }
  | { kind: "over-budget"; minimum: number }
  | { kind: "unavailable" };

export function planBoxes(
  menu: readonly Product[], cart: Cart, targetCount: number, budget: number, excluded: readonly string[] = [],
): BoxPlan {
  const { lines, count, total } = summarize(menu, cart);
  if (!Number.isSafeInteger(targetCount) || targetCount <= count || !Number.isFinite(budget) || budget <= 0) {
    return { kind: "unavailable" };
  }
  const blocked = new Set(excluded);
  const choices = menu.filter(({ id }) => !blocked.has(id)).sort((a, b) => a.price - b.price);
  const planned: Cart = Object.fromEntries(lines.map(({ item, quantity }) => [item.id, quantity]));
  let remaining = targetCount - count;
  let cost = total + DELIVERY_FEE;

  // Fill the cheapest available slots first. Only newly added repeats can be traded for variety.
  const repeats: Product[] = [];
  for (const item of choices) {
    if (!remaining) break;
    const current = planned[item.id] ?? 0;
    const added = Math.min(remaining, MAX_QUANTITY - current);
    planned[item.id] = current + added;
    remaining -= added;
    cost += added * item.price;
    for (let i = current ? 0 : 1; i < added; i++) repeats.push(item);
  }
  if (remaining) return { kind: "unavailable" };
  if (cost > budget) return { kind: "over-budget", minimum: cost };

  // Each swap buys one new dish at the smallest possible extra cost. Later swaps only get pricier.
  for (const item of choices) {
    if (planned[item.id]) continue;
    const repeat = repeats.pop();
    if (!repeat || cost + item.price - repeat.price > budget) break;
    planned[repeat.id]--;
    planned[item.id] = 1;
    cost += item.price - repeat.price;
  }
  return { kind: "ready", cart: planned };
}

export function formatOrder(summary: ReturnType<typeof summarize>, area: string, note: string): string {
  const { lines, count, total, deliveryFee, grandTotal } = summary;
  if (!count) return "";
  const location = area.trim().replace(/\s+/g, " ");
  const details = note.trim().replace(/\s+/g, " ");
  return [
    "สวัสดี สนใจสั่งอาหารจากร้านลับแล",
    ...lines.map(({ item, quantity, subtotal }) => `• ${item.name} × ${quantity} กล่อง รวม ${subtotal} บาท`),
    `ค่าอาหาร ${count} กล่อง ${total} บาท`,
    `ค่าส่ง ${deliveryFee} บาท`,
    `ยอดรวม ${grandTotal} บาท`,
    location && `จัดส่งบริเวณ ${location}`,
    details && `หมายเหตุ — ${details}`,
    "รบกวนยืนยันเมนูที่พร้อมขาย ราคา และพื้นที่จัดส่งด้วย ขอบคุณมาก",
  ].filter(Boolean).join("\n");
}
