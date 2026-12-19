// Reads order messages pasted from the LINE chat into /sales (the walk-in / direct-sale channel), so the shop does
// not count boxes by hand. It understands what the shop's own tools write:
//   - the website's order message (formatOrder in lib/shop-cart.ts):  "• ข้าวกะเพราไก่สับ ไข่ดาว × 2 กล่อง รวม 170 บาท"
//     and extras without "กล่อง":                                      "• เพิ่มไข่ดาว / ไข่ต้ม × 1 รวม 15 บาท"
//   - a chat order from the LINE OA (formatOrderRequest in lib/line-oa.ts): "ขอสั่ง ข้าวผัดไก่ 3 กล่อง"
//   - the bot's reply to a set ordered in the chat, which uses the same "•" lines
// Everything else (greetings, addresses, notes, the bot's other replies) is ignored. Pure, no imports: node --test.

export type PastedLine = { name: string; quantity: number; subtotal: number | null };

export type PastedOrders = {
  /** Order messages found. A pasted chat may hold several. */
  orders: number;
  lines: PastedLine[];
  /** Sum of the delivery fees written in the messages (paid by customers, not food sales). */
  deliveryFees: number;
  /** Messages marked as made from the sample menu, which are not real orders. */
  samples: number;
};

const thaiDigits = (text: string) => text.replace(/[๐-๙]/g, (digit) => String(digit.charCodeAt(0) - 0x0e50));
const amount = (text: string) => Number(text.replaceAll(",", ""));

/** The same spelling for the same menu: spaces, "กระเพรา" and the like. */
export function normalizeMenuName(name: string) {
  return name.normalize("NFC").trim().replace(/\s+/g, " ").replaceAll("กระเพรา", "กะเพรา").toLowerCase();
}

const BULLET = /^[•\-*·]\s*(.+?)\s*[×xX*]\s*(\d{1,3})(?:\s*(?:กล่อง|ที่|ชุด|จาน))?(?:\s+รวม\s+([\d,]+(?:\.\d{1,2})?)\s*บาท)?\s*$/;
// Saved chats put the time and the sender before a message, so the request may start mid-line.
const CHAT_ORDER = /(?:^|\s)ขอสั่ง\s+(.+?)\s+(\d{1,2})\s+กล่อง$/;
const WEBSITE_HEADER = "สนใจสั่งอาหารจากร้าน";
// The bot's single-dish answer repeats the customer's "ขอสั่ง" line, so it is not an order of its own.
const BOT_DISH_REPLY = /ได้รับรายการ .+ \d+ กล่อง รวม /;
const BOT_SET_REPLY = /(?:^|\s)ได้รับรายการ /;
const FEE = /^ค่าส่ง\s+([\d,]+)\s*บาท/;
// The last line of an order: "ยอดรวม 297 บาท" (website) or "รวม 3 กล่อง 269 บาท" (the bot's set reply).
const TOTAL = /^(?:ยอดรวม\s|รวม \d+ กล่อง)/;

export function parseOrderText(text: string): PastedOrders {
  const result: PastedOrders = { orders: 0, lines: [], deliveryFees: 0, samples: 0 };
  let open = false;
  for (const raw of thaiDigits(text).split(/\r?\n/)) {
    // A saved chat wraps a message of several lines in quotes.
    const line = raw.trim().replace(/^"|"$/g, "").trim();
    if (!line) {
      open = false;
      continue;
    }
    if (line.includes("[สอบถามจากเมนูและราคาตัวอย่าง]")) result.samples++;
    if (line.includes(WEBSITE_HEADER) || (BOT_SET_REPLY.test(line) && !BOT_DISH_REPLY.test(line))) {
      result.orders++;
      open = true;
      continue;
    }
    const bullet = BULLET.exec(line);
    if (bullet) {
      const quantity = Number(bullet[2]);
      if (quantity < 1) continue;
      // Lines pasted without their first line still make one order.
      if (!open) {
        result.orders++;
        open = true;
      }
      result.lines.push({ name: bullet[1], quantity, subtotal: bullet[3] ? amount(bullet[3]) : null });
      continue;
    }
    const chat = CHAT_ORDER.exec(line);
    if (chat && Number(chat[2]) >= 1) {
      result.orders++;
      open = false;
      result.lines.push({ name: chat[1], quantity: Number(chat[2]), subtotal: null });
      continue;
    }
    const fee = FEE.exec(line);
    if (fee) result.deliveryFees += amount(fee[1]);
    if (TOTAL.test(line)) open = false;
  }
  return result;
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
