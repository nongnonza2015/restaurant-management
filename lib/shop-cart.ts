/** `extra` = added to a box already ordered (more rice, an egg): it needs a box in the cart and is not a box. */
export type Product = { id: string; name: string; price: number; extra?: boolean };
export type Cart = Record<string, number>;

export const MAX_QUANTITY = 99;
export const DELIVERY_FEE = 40;
/** Owner's rule (19 Dec 2026): an order of this many boxes or more is delivered free. Extras do not count. */
export const FREE_DELIVERY_BOXES = 5;

/** Delivery for an order of `boxes` boxes: none for an empty cart, DELIVERY_FEE below FREE_DELIVERY_BOXES, then free. */
export function deliveryFeeFor(boxes: number) {
  return boxes > 0 && boxes < FREE_DELIVERY_BOXES ? DELIVERY_FEE : 0;
}

/** How a customer reads the fee: "40 บาทต่อออเดอร์ สั่งครบ 5 กล่องส่งฟรี". */
export const DELIVERY_TERMS = `ค่าส่ง ${DELIVERY_FEE} บาทต่อออเดอร์ สั่งครบ ${FREE_DELIVERY_BOXES} กล่องส่งฟรี`;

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
  return dropLonelyExtras(Object.fromEntries(
    Object.entries(saved).filter(([id, value]) => ids.has(id) && validQuantity(value)),
  ), menu);
}

/** Whether the cart holds at least one box, so extras can be added to it. */
export function hasBox(cart: Cart, menu: readonly Product[]) {
  return menu.some((item) => !item.extra && validQuantity(cart[item.id]));
}

/** Extras go into a box: once the last box is gone, they go too. */
export function dropLonelyExtras(cart: Cart, menu: readonly Product[]): Cart {
  if (hasBox(cart, menu)) return cart;
  const extras = new Set(menu.filter((item) => item.extra).map((item) => item.id));
  if (!Object.keys(cart).some((id) => extras.has(id))) return cart;
  return Object.fromEntries(Object.entries(cart).filter(([id]) => !extras.has(id)));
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

/** A set, saved order or LINE order must fit in full. Never silently drop part of it. */
export function addToCart(cart: Cart, items: readonly (readonly [id: string, quantity: number])[]): Cart | null {
  const next = { ...cart };
  for (const [id, quantity] of items) {
    const total = (next[id] ?? 0) + quantity;
    if (!validQuantity(quantity) || !validQuantity(total)) return null;
    next[id] = total;
  }
  return next;
}

/** A cart written into a link, e.g. /shop?cart=kaprao-chicken:2,add-egg:1 (LINE opens the website with it). */
export function cartParam(cart: Cart) {
  return Object.entries(cart).filter(([, quantity]) => validQuantity(quantity))
    .map(([id, quantity]) => `${id}:${quantity}`).join(",");
}

/**
 * The cart from a link: dishes on the current menu, 1 to 99 of each, extras only with a box. {} when any part of it
 * cannot be used: an order without one of its dishes must not look complete.
 */
export function parseCartParam(raw: string | null, menu: readonly Product[]): Cart {
  const ids = new Set(menu.map((item) => item.id));
  const items: [string, number][] = [];
  const parts = raw ? raw.split(",", 51) : [];
  if (parts.length > 50) return {};
  for (const part of parts) {
    const match = /^([a-z0-9-]{1,40}):(\d{1,2})$/.exec(part.trim());
    if (!match || !ids.has(match[1])) return {};
    items.push([match[1], Number(match[2])]);
  }
  return dropLonelyExtras(addToCart({}, items) ?? {}, menu);
}

/**
 * `count` is the number of boxes; extras are in `total` but are not boxes and do not change the delivery fee.
 * `toFreeDelivery` is how many more boxes would make delivery free (0 when it already is, or the cart is empty).
 */
export function summarize<T extends Product>(menu: readonly T[], cart: Cart) {
  const lines: { item: T; quantity: number; subtotal: number }[] = [];
  let count = 0;
  let extraCount = 0;
  let total = 0;
  for (const item of menu) {
    const quantity = cart[item.id];
    if (!validQuantity(quantity)) continue;
    const subtotal = item.price * quantity;
    lines.push({ item, quantity, subtotal });
    if (item.extra) extraCount += quantity;
    else count += quantity;
    total += subtotal;
  }
  const deliveryFee = deliveryFeeFor(count);
  const toFreeDelivery = deliveryFee ? FREE_DELIVERY_BOXES - count : 0;
  return { lines, count, extraCount, total, deliveryFee, toFreeDelivery, grandTotal: total + deliveryFee };
}

// Divide delivery by box, keeping menu prices intact. Assign any remaining
// satang to the first boxes so the split always adds up to the order total.
// Extras keep their own price: whoever asked for one pays for it.
export function splitDelivery({ lines, count, deliveryFee }: ReturnType<typeof summarize>) {
  if (!count) return [];
  const fee = Math.round(deliveryFee * 100);
  const perBox = Math.floor(fee / count);
  let remainder = fee % count;
  return lines.flatMap(({ item, quantity }) => {
    const price = Math.round(item.price * 100);
    if (item.extra) return [{ name: item.name, quantity, satang: price, extra: true }];
    const extra = Math.min(quantity, remainder);
    remainder -= extra;
    const satang = price + perBox;
    return [
      { name: item.name, quantity: extra, satang: satang + 1, extra: false },
      { name: item.name, quantity: quantity - extra, satang, extra: false },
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
  const choices = menu.filter(({ id, extra }) => !extra && !blocked.has(id)).sort((a, b) => a.price - b.price);
  const planned: Cart = Object.fromEntries(lines.map(({ item, quantity }) => [item.id, quantity]));
  let remaining = targetCount - count;
  let cost = total + deliveryFeeFor(targetCount);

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

const THAI_DAYS = ["อา.", "จ.", "อ.", "พ.", "พฤ.", "ศ.", "ส."];
const THAI_MONTHS = ["ม.ค.", "ก.พ.", "มี.ค.", "เม.ย.", "พ.ค.", "มิ.ย.", "ก.ค.", "ส.ค.", "ก.ย.", "ต.ค.", "พ.ย.", "ธ.ค."];

/** How many days ahead a customer can ask for delivery. */
export const ORDER_DAYS = 7;

/**
 * Days a customer can ask for, from `today` (YYYY-MM-DD in Bangkok; "" on the server gives none):
 * { value: "2026-12-20", label: "พรุ่งนี้ อา. 20 ธ.ค." }. The label goes into the order message as it is.
 */
export function deliveryDays(today: string, count = ORDER_DAYS) {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(today);
  if (!match) return [];
  const start = Date.UTC(Number(match[1]), Number(match[2]) - 1, Number(match[3]));
  return Array.from({ length: count }, (_, i) => {
    const day = new Date(start + i * 86_400_000);
    const date = `${THAI_DAYS[day.getUTCDay()]} ${day.getUTCDate()} ${THAI_MONTHS[day.getUTCMonth()]}`;
    return { value: day.toISOString().slice(0, 10), label: i === 0 ? `วันนี้ ${date}` : i === 1 ? `พรุ่งนี้ ${date}` : date };
  });
}

/**
 * Delivery slots such as "11:00–12:00" a customer can still ask for on `day`: on today only those that start after
 * `now` ("HH:MM" in Bangkok). Without a day or a clock (server render) every slot is offered. The shop has not set an
 * order cut-off yet; when it does, compare with now + that lead time here.
 */
export function openSlots(slots: readonly string[], day: string, today: string, now: string) {
  return day && day === today && now ? slots.filter(slot => slot.slice(0, 5) > now) : [...slots];
}

/** The next ORDER_DAYS days to choose from. Today drops out once its last slot has started. */
export function orderDays(today: string, now: string, slots: readonly string[], count = ORDER_DAYS) {
  return deliveryDays(today, count + 1).filter(day => openSlots(slots, day.value, today, now).length).slice(0, count);
}

/** A missing day is optional. An expired choice needs the customer to decide again before sharing. */
export function deliverySelection(slots: readonly string[], day: string, slot: string, today: string, now: string) {
  const days = orderDays(today, now, slots);
  const date = days.find(option => option.value === day);
  const available = openSlots(slots, day, today, now);
  const expiredDay = day !== "" && !date;
  const expired = expiredDay || (slot !== "" && !available.includes(slot));
  const when = expired ? null : [date?.label, slot && `ช่วง ${slot}`].filter(Boolean).join(" ");
  return { days, available, expiredDay, when };
}

/**
 * The order message sent to the shop in LINE. Its lines are read back by lib/line-oa.ts (the first words) and by
 * parseOrderText in lib/line-order-text.ts (the "•" lines), so change all three together.
 * `when` is the day and time the customer asks for, e.g. "ศุกร์ 20 ธ.ค. ช่วง 11:00–12:00".
 */
export function formatOrder(summary: ReturnType<typeof summarize>, area: string, note: string, when = ""): string {
  const { lines, count, extraCount, total, deliveryFee, grandTotal } = summary;
  if (!count) return "";
  const clean = (text: string) => text.trim().replace(/\s+/g, " ");
  const location = clean(area);
  const details = clean(note);
  const time = clean(when);
  return [
    "สวัสดี สนใจสั่งอาหารจากร้านลับแล",
    ...lines.map(({ item, quantity, subtotal }) =>
      `• ${item.name} × ${quantity}${item.extra ? "" : " กล่อง"} รวม ${subtotal} บาท`),
    `ค่าอาหาร ${count} กล่อง${extraCount ? ` และของเพิ่ม ${extraCount} ที่` : ""} ${total} บาท`,
    deliveryFee ? `ค่าส่ง ${deliveryFee} บาท` : `ค่าส่ง 0 บาท (สั่งครบ ${FREE_DELIVERY_BOXES} กล่องส่งฟรี)`,
    `ยอดรวม ${grandTotal} บาท`,
    time && `อยากรับ ${time}`,
    location && `จัดส่งบริเวณ ${location}`,
    details && `หมายเหตุ — ${details}`,
    "รบกวนยืนยันเมนูที่พร้อมขาย ราคา และพื้นที่จัดส่งด้วย ขอบคุณมาก",
  ].filter(Boolean).join("\n");
}
