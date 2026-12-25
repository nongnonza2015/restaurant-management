// Reads order messages pasted from the LINE chat into /sales (the walk-in / direct-sale channel), so the shop does
// not count boxes by hand. It understands what the shop's own tools write:
//   - the website's order message (formatOrder in lib/shop-cart.ts):  "• ข้าวกะเพราไก่สับ ไข่ดาว × 2 กล่อง รวม 170 บาท"
//     and extras without "กล่อง":                                      "• เพิ่มไข่ดาว / ไข่ต้ม × 1 รวม 15 บาท"
//   - a chat order from the LINE OA (formatOrderRequest in lib/line-oa.ts): "ขอสั่ง ข้าวผัดไก่ 3 กล่อง"
//     and more dishes typed on the lines right below it:                   "ข้าวผัดกุ้ง 1 กล่อง"
//     (typed after the bot has answered or below "สรุปออเดอร์", they are reported: it may only be the order repeated)
//   - the bot's reply to a set ordered in the chat, which uses the same "•" lines
// Everything else (greetings, addresses, notes, the bot's other replies) is ignored, but a menu of the shop with a
// number is never dropped in silence. Pure, no imports: node --test.

export type PastedLine = { name: string; quantity: number; subtotal: number | null };

export type PastedOrders = {
  /** Order messages found. A pasted chat may hold several. */
  orders: number;
  lines: PastedLine[];
  /** Sum of the delivery fees written in the messages (paid by customers, not food sales). */
  deliveryFees: number;
  /** Messages marked as made from the sample menu, which are not real orders. */
  samples: number;
  /** Boxes ordered in the chat and then finished on the website: counted once, in the website's order. */
  replaced: PastedLine[];
  /** Lines that look like an order ("ขอสั่ง ... 3 ...", "• ..." or "... 1 ที่" inside one) but could not be read. */
  unread: string[];
};

const thaiDigits = (text: string) => text.replace(/[๐-๙]/g, (digit) => String(digit.charCodeAt(0) - 0x0e50));
const amount = (text: string) => Number(text.replaceAll(",", ""));

/** The same spelling for the same menu: spaces, "กระเพรา" and the like. */
export function normalizeMenuName(name: string) {
  return name.normalize("NFC").trim().replace(/\s+/g, " ").replaceAll("กระเพรา", "กะเพรา").toLowerCase();
}

const BULLET = /^[•\-*·]\s*(.+?)\s*[×xX*]\s*(\d{1,3})(?:\s*(?:กล่อง|ที่|ชุด|จาน))?(?:\s+รวม\s+([\d,]+(?:\.\d{1,2})?)\s*บาท)?\s*$/;
// Saved chats put the time and the sender before a message, so the request may start mid-line.
// Typed by hand it often ends politely: "3 กล่องค่ะ", "2 กล่อง นะครับ.".
const POLITE = "หน่อย|นะ|ค่ะ|คะ|ค่า|ครับ|คับ|ค้าบ|จ้า|จ้ะ|จ๊ะ";
const BOXES = `(.+?)\\s+(\\d{1,2})\\s*กล่อง(?:\\s*(?:${POLITE}))*[\\s.!~]*$`;
const CHAT_ORDER = new RegExp(`(?:^|[\\s"])ขอสั่ง\\s+${BOXES}`);
// The other dishes of the same request, one per line, perhaps as a list: "2. ข้าวผัดกุ้ง 1 กล่อง".
const LIST = "^(?:[-•*·]\\s*|\\d{1,2}[.)]\\s*)?";
const NEXT_DISH = new RegExp(LIST + BOXES);
// The same without the word for boxes: "ข้าวผัดกุ้ง x2" says it is a quantity, "ข้าวผัดกุ้ง 2" may as well be "ตึก 2".
const QUANTITY_END = `(\\d{1,2})(?:\\s*กล่อง)?(?:\\s*(?:${POLITE}))*[\\s.!~]*$`;
const TIMES_DISH = new RegExp(`${LIST}(.*[ก-๙a-zA-Z].*?)\\s*[×xX*]\\s*${QUANTITY_END}`);
const BARE_DISH = new RegExp(`${LIST}(.*[^\\d\\s.:/,-])\\s*${QUANTITY_END}`);
// Where, when and whom to call also end in a number.
const NOT_FOOD = /ส่ง|ตึก|อาคาร|ชั้น|ห้อง|ซอย|ถนน|หมู่|บ้าน|คอนโด|เลขที่|โทร|เบอร์|เวลา|วันนี้|พรุ่งนี้|วันที่|โมง|เที่ยง|บาท|ราคา/;
// A number of boxes in other words. "ที่" also starts an address ("12 ที่ซอย ..."), so it must end there.
const SOME_BOXES = new RegExp(`\\d\\s*(?:กล่อง|ชุด|จาน|ห่อ|ที่(?=$|[\\s,.!~]|${POLITE}))`);
// What the shop and its bot say about boxes: totals, delivery terms, "สั่งได้ตั้งแต่ 1 กล่อง".
const NOT_A_DISH = /^(?:เอา|สรุป)?\s*(?:(?:ยอด)?รวม(?=\s|\d|ทั้ง|เป็น)|ทั้งหมด|ทั้งสิ้น)|ค่าส่ง|ส่งฟรี|ตั้งแต่|ได้รับรายการ/;
// "ขอสั่งทั้งหมด 4 กล่อง" adds up the dishes around it.
const ASKED_TOTAL = /ขอสั่ง\s*(?:รวม)?(?:ทั้งหมด|ทั้งสิ้น)\s*\d+\s*กล่อง/;
// Another message of a saved chat: "10:22\tคุณเอ\t...". Without tabs the sender cannot be told from the message.
const SENT_AT = /^\d{1,2}:\d{2}\s(?:[^\t]*\t)?"?/;
// Somebody reads the order back: "สรุปออเดอร์ค่ะ", "ทวนรายการนะคะ", "รับออเดอร์ค่ะ".
const READ_BACK = new RegExp(`^(?:ขอ)?(?:(?:สรุป|ทวน|ยืนยัน)(?:ออเดอร์|ออร์เดอร์|รายการ)?|รับ(?:ออเดอร์|ออร์เดอร์|รายการ))(?:\\s*(?:${POLITE}))*[\\s:.]*`);
const WEBSITE_HEADER = "สนใจสั่งอาหารจากร้าน";
// The bot's single-dish answer repeats the customer's "ขอสั่ง" line, so it is not an order of its own.
const BOT_DISH_REPLY = /ได้รับรายการ .+ \d+ กล่อง รวม /;
const BOT_SET_REPLY = /(?:^|\s)ได้รับรายการ /;
const FREE_DELIVERY = /^ส่งฟรี/;
const FEE = /^ค่าส่ง\s+([\d,]+)\s*บาท/;
// The last line of an order: "ยอดรวม 297 บาท" (website) or "รวม 3 กล่อง 269 บาท" (the bot's set reply).
const TOTAL = /^(?:ยอดรวม\s|รวม \d+ กล่อง)/;

/** A dish and its quantity on a line of its own. `sure`: the line says it is a quantity. */
function readDish(line: string) {
  const sure = TIMES_DISH.exec(line) ?? NEXT_DISH.exec(line);
  const found = sure ?? BARE_DISH.exec(line);
  return found && Number(found[2]) >= 1 ? { name: found[1], quantity: Number(found[2]), sure: sure !== null } : null;
}

/** `menuNames`: the shop's menus. Lines that could mean something else are counted only when they name one of these. */
export function parseOrderText(text: string, menuNames: readonly string[] = []): PastedOrders {
  type Order = { from: "website" | "bot" | "chat" | "loose"; lines: PastedLine[]; fee: number | null };
  const known = new Set(menuNames.map(normalizeMenuName).filter(Boolean));
  // "ข้าวผัดกุ้ง 2 ไม่เผ็ด": a menu with a small number, but not a price.
  const namesMenu = (line: string) => {
    const words = normalizeMenuName(line.replace(/^\d{1,2}[.)]\s*/, ""));
    return /(?<!\d)\d{1,2}(?!\d)/.test(words) && !words.includes("บาท") && [...known].some((name) => words.includes(name));
  };
  const orders: Order[] = [];
  const unread: string[] = [];
  let samples = 0;
  let open: Order | null = null; // takes the "•" lines that follow
  let feeFor: Order | null = null; // the order whose delivery fee has not been read yet
  let request: { order: Order | null } | null = null; // below a "ขอสั่ง" line: the order its next dishes belong to
  let answered = false; // below an answer to an order: what is named there may be the same dishes once more
  let readBack: Map<string, number> | null = null; // below "สรุปออเดอร์": the boxes that were counted for that order
  const start = (from: Order["from"], lines: PastedLine[] = []) => {
    const order: Order = { from, lines, fee: null };
    orders.push(order);
    return order;
  };
  const boxesOf = (order: Order) => {
    const boxes = new Map<string, number>();
    for (const line of order.lines) {
      const name = normalizeMenuName(line.name);
      boxes.set(name, (boxes.get(name) ?? 0) + line.quantity);
    }
    return boxes;
  };
  /** Is this line of a read-back an order that was counted? Each one stands for one line only. */
  const isCounted = (dish: string, quantity: number) => {
    const name = normalizeMenuName(dish), same = readBack?.get(name) === quantity;
    if (same) readBack!.delete(name);
    return same;
  };
  for (const raw of thaiDigits(text).split(/\r?\n/)) {
    // A saved chat wraps a message of several lines in quotes.
    const line = raw.trim().replace(/^"|"$/g, "").trim();
    if (!line) {
      open = feeFor = request = null;
      continue;
    }
    if (line.includes("[สอบถามจากเมนูและราคาตัวอย่าง]")) samples++;
    if (BOT_DISH_REPLY.test(line)) {
      // The fee under this answer belongs to the request it answers.
      open = request = null;
      feeFor = orders.at(-1)?.from === "chat" ? orders.at(-1)! : null;
      answered = true;
      continue;
    }
    if (line.includes(WEBSITE_HEADER) || BOT_SET_REPLY.test(line)) {
      request = readBack = null;
      open = feeFor = start(line.includes(WEBSITE_HEADER) ? "website" : "bot");
      answered = open.from === "bot";
      continue;
    }
    const bullet = BULLET.exec(line);
    if (bullet && readBack) {
      if (!isCounted(bullet[1], Number(bullet[2]))) unread.push(line);
      continue;
    }
    // The shop's own tools write the price. Without it, inside a request or below an answer, it is a dish typed as a list.
    if (bullet && (open || bullet[3] || !(request || answered))) {
      const quantity = Number(bullet[2]);
      if (quantity < 1) continue;
      // Lines pasted without their first line still make one order.
      if (!open) open = feeFor = start("loose");
      open.lines.push({ name: bullet[1], quantity, subtotal: bullet[3] ? amount(bullet[3]) : null });
      continue;
    }
    if (open && /^[•\-*·].*\d/.test(line)) {
      unread.push(line);
      continue;
    }
    if (ASKED_TOTAL.test(line)) {
      if (namesMenu(line)) unread.push(line);
      request ??= { order: null };
      continue;
    }
    const chat = CHAT_ORDER.exec(line);
    if (chat && Number(chat[2]) >= 1) {
      open = feeFor = readBack = null;
      answered = false;
      request = { order: start("chat", [{ name: chat[1], quantity: Number(chat[2]), subtotal: null }]) };
      continue;
    }
    if (line.includes("ขอสั่ง")) {
      if (/ขอสั่ง.*\d/.test(line)) unread.push(line);
      request = { order: null };
      readBack = null;
      answered = false;
      continue;
    }
    let said = line.replace(SENT_AT, "");
    if (said !== line) readBack = null; // the message that was read back has ended
    if (said !== line && request) {
      // Somebody else, or the same person later: no longer the list below "ขอสั่ง".
      request = null;
      answered = true;
    }
    if (READ_BACK.test(said)) {
      readBack = orders.length ? boxesOf(orders.at(-1)!) : new Map();
      open = request = null;
      answered = true;
      said = said.replace(READ_BACK, "");
    }
    const dish = readDish(said);
    const isMenu = dish !== null && known.has(normalizeMenuName(dish.name));
    const isTerm = NOT_A_DISH.test(said);
    if (request && dish && !isTerm && (isMenu || dish.sure)) {
      request.order ??= start("chat");
      request.order.lines.push({ name: dish.name, quantity: dish.quantity, subtotal: null });
      continue;
    }
    const looksOrdered = request ? SOME_BOXES.test(said) || (dish !== null && !NOT_FOOD.test(said)) : answered && dish?.sure;
    if ((looksOrdered && !isTerm) || namesMenu(said)) {
      if (!dish || !isCounted(dish.name, dish.quantity)) unread.push(line);
      continue;
    }
    if (bullet) {
      unread.push(line);
      continue;
    }
    // Only the first fee after an order is its own: the bot also answers "ค่าส่งเท่าไหร่" with a line like this.
    const fee = FEE.exec(line);
    if ((fee || FREE_DELIVERY.test(line)) && feeFor) {
      feeFor.fee = fee ? amount(fee[1]) : 0;
      feeFor = null;
    }
    if (TOTAL.test(line)) open = null;
  }

  // The bot's answer links to the website with the boxes already in the cart. Finished there, the same boxes come back
  // in the website's message, so the chat orders before it are not extra ones. A website order can finish several chat
  // orders, but each of its boxes stands for one chat box only.
  const replaced: PastedLine[] = [];
  const onWebsite = new Map(orders.filter((order) => order.from === "website").map((order) => [order, boxesOf(order)]));
  const kept = orders.filter((order, index) => {
    if ((order.from !== "chat" && order.from !== "bot") || order.lines.length === 0) return true;
    const boxes = [...boxesOf(order)];
    const finished = orders.slice(index + 1).map((later) => onWebsite.get(later))
      .find((left) => left && boxes.every(([name, quantity]) => (left.get(name) ?? 0) >= quantity));
    if (!finished) return true;
    for (const [name, quantity] of boxes) finished.set(name, finished.get(name)! - quantity);
    replaced.push(...order.lines);
    return false;
  });
  return {
    orders: kept.length,
    lines: kept.flatMap((order) => order.lines),
    deliveryFees: kept.reduce((sum, order) => sum + (order.fee ?? 0), 0),
    samples, replaced, unread,
  };
}

export type MatchedLine<T> = { menu: T; quantity: number; /** price per box written in the message, if any */ unitPrice: number | null };

/**
 * Adds up the pasted lines per menu of the system. A menu is matched by its name (normalized); names that match
 * nothing come back in `unknown` with their quantities, so the shop can enter them by hand.
 */
export function matchPastedLines<T extends { recipe_name: string }>(lines: readonly PastedLine[], menus: readonly T[]) {
  const byName = new Map(menus.map((menu) => [normalizeMenuName(menu.recipe_name), menu]));
  const matched = new Map<T, { quantity: number; amount: number; priced: number }>();
  const unknown = new Map<string, number>();
  for (const line of lines) {
    const menu = byName.get(normalizeMenuName(line.name));
    if (!menu) {
      unknown.set(line.name, (unknown.get(line.name) ?? 0) + line.quantity);
      continue;
    }
    const sum = matched.get(menu) ?? { quantity: 0, amount: 0, priced: 0 };
    sum.quantity += line.quantity;
    if (line.subtotal !== null) {
      sum.amount += line.subtotal;
      sum.priced += line.quantity;
    }
    matched.set(menu, sum);
  }
  return {
    matched: [...matched].map(([menu, { quantity, amount: paid, priced }]): MatchedLine<T> => ({
      menu, quantity, unitPrice: priced ? Math.round((paid / priced) * 100) / 100 : null,
    })),
    unknown: [...unknown].map(([name, quantity]) => ({ name, quantity })),
  };
}
