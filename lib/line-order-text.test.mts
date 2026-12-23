import assert from "node:assert/strict";
import test from "node:test";
import { menu } from "../app/shop/catalog.ts";
import { formatOrderRequest } from "./line-oa.ts";
import { matchPastedLines, normalizeMenuName, parseOrderText } from "./line-order-text.ts";
import { formatOrder, summarize } from "./shop-cart.ts";

const website = (cart: Record<string, number>, note = "") => formatOrder(summarize(menu, cart), "อาคาร A", note, "พรุ่งนี้ อา. 20 ธ.ค. ช่วง 11:00–12:00");
const recipes = menu.map((dish) => ({ recipe_id: dish.code, recipe_name: dish.name }));

test("the website's order message gives back its boxes, extras, prices and delivery fee", () => {
  const parsed = parseOrderText(website({ "kaprao-chicken": 2, "add-egg": 1, "larb-pork": 1 }, "ไม่เผ็ด"));
  assert.equal(parsed.orders, 1);
  assert.deepEqual(parsed.lines, [
    { name: "ข้าวกะเพราไก่สับ ไข่ดาว", quantity: 2, subtotal: 170 },
    { name: "ข้าวลาบหมู ไข่ต้ม", quantity: 1, subtotal: 95 },
    { name: "เพิ่มไข่ดาว / ไข่ต้ม", quantity: 1, subtotal: 15 },
  ]);
  assert.equal(parsed.deliveryFees, 40);
  assert.equal(parsed.samples, 0);
});

test("several orders pasted at once are counted one by one, free delivery adds no fee", () => {
  const text = [
    website({ "kaprao-pork": 1 }),
    "ร้าน: ได้รับรายการจากเว็บไซต์แล้ว รอร้านยืนยันเมนู พื้นที่ และเวลาส่งก่อนชำระเงิน",
    website({ "kaprao-pork": 3, "curry-chicken": 2 }),
    `[สอบถามจากเมนูและราคาตัวอย่าง]\n${website({ "veg-stir-fry": 1 })}`,
  ].join("\n\n");
  const parsed = parseOrderText(text);
  assert.equal(parsed.orders, 3);
  assert.equal(parsed.deliveryFees, 40 + 0 + 40);
  assert.equal(parsed.samples, 1);
  const { matched, unknown } = matchPastedLines(parsed.lines, recipes);
  assert.deepEqual(unknown, []);
  assert.deepEqual(matched.map(({ menu: item, quantity, unitPrice }) => [item.recipe_name, quantity, unitPrice]), [
    ["ข้าวกะเพราหมูสับ ไข่ดาว", 4, 89],
    ["ข้าวผัดพริกแกงไก่ ถั่วฝักยาว", 2, 79],
    ["ข้าวผัดผักรวม ไข่ดาว", 1, 75],
  ]);
});

test("chat orders and the bot's set reply are read; the bot's other replies are not counted twice", () => {
  const dish = menu.find((item) => item.id === "fried-rice-chicken")!;
  const chat = [
    `10:21\tคุณเอ\t${formatOrderRequest(dish, 3)}`,
    "10:21\tลับแล\tได้รับรายการ ข้าวผัดไก่ 3 กล่อง รวม 237 บาท",
    "ค่าส่ง 40 บาทต่อออเดอร์ สั่งครบ 5 กล่องส่งฟรี",
    "",
    "10:30\tลับแล\t\"ได้รับรายการ เซตผู้ใหญ่ที่บ้าน",
    "• ข้าวผัดไก่ × 1 กล่อง รวม 79 บาท",
    "• ข้าวผัดกุ้ง × 1 กล่อง รวม 115 บาท",
    "• ข้าวผัดผักรวม ไข่ดาว × 1 กล่อง รวม 75 บาท",
    "รวม 3 กล่อง 269 บาท",
    "ค่าส่ง 40 บาทต่อออเดอร์ สั่งครบ 5 กล่องส่งฟรี\"",
  ].join("\n");
  const parsed = parseOrderText(chat);
  assert.equal(parsed.orders, 2);
  assert.equal(parsed.deliveryFees, 80);
  const { matched } = matchPastedLines(parsed.lines, recipes);
  assert.deepEqual(matched.map(({ menu: item, quantity }) => [item.recipe_name, quantity]),
    [["ข้าวผัดไก่", 4], ["ข้าวผัดกุ้ง", 1], ["ข้าวผัดผักรวม ไข่ดาว", 1]]);
  assert.equal(matched[0].unitPrice, 79, "the price comes from lines that have one");
});

test("two set replies pasted back to back are two orders", () => {
  const reply = (set: string, dish: string) =>
    [`10:30\tลับแล\t"ได้รับรายการ ${set}`, `• ${dish} × 5 กล่อง รวม 425 บาท`, "รวม 5 กล่อง 425 บาท", "ส่งฟรี (ครบ 5 กล่อง)\""];
  const parsed = parseOrderText([...reply("เซตโปรตีนแน่น", "ข้าวกะเพราไก่สับ ไข่ดาว"), ...reply("เซตไม่ต้องคิด 5 วัน", "ข้าวกะเพราไก่สับ ไข่ดาว")].join("\n"));
  assert.equal(parsed.orders, 2);
  assert.equal(parsed.deliveryFees, 0);
  assert.equal(matchPastedLines(parsed.lines, recipes).matched[0].quantity, 10);
});

test("names are matched loosely, unknown names are listed, and chatter is ignored", () => {
  assert.equal(normalizeMenuName("  ข้าวกระเพรา   ไก่ "), "ข้าวกะเพรา ไก่");
  const parsed = parseOrderText([
    "สวัสดีค่ะ อยากสั่งพรุ่งนี้",
    "• ข้าวกระเพราไก่สับ  ไข่ดาว x ๒ กล่อง รวม ๑๗๐ บาท",
    "• ข้าวมันไก่ × 1 กล่อง รวม 60 บาท",
    "ขอสั่งด่วนเลยนะ",
    "• ราคาเท่าไหร่",
    "ขอสั่ง ข้าวผัดไก่ 0 กล่อง",
  ].join("\n"));
  assert.equal(parsed.orders, 1);
  const { matched, unknown } = matchPastedLines(parsed.lines, recipes);
  assert.deepEqual(matched.map(({ menu: item, quantity }) => [item.recipe_name, quantity]), [["ข้าวกะเพราไก่สับ ไข่ดาว", 2]]);
  assert.deepEqual(unknown, [{ name: "ข้าวมันไก่", quantity: 1 }]);
  assert.deepEqual(parseOrderText(""), { orders: 0, lines: [], deliveryFees: 0, samples: 0, replaced: [], unread: [] });
});

test("an order started in the chat and finished on the website is counted once", () => {
  const dish = menu.find((item) => item.id === "fried-rice-chicken")!;
  const text = [
    formatOrderRequest(dish, 3), "ได้รับรายการ ข้าวผัดไก่ 3 กล่อง รวม 237 บาท", "ค่าส่ง 40 บาทต่อออเดอร์ สั่งครบ 5 กล่องส่งฟรี", "",
    website({ "fried-rice-chicken": 3, "kaprao-chicken": 2 }),
  ].join("\n");
  const parsed = parseOrderText(text);
  assert.equal(parsed.orders, 1);
  assert.equal(parsed.lines.reduce((sum, line) => sum + (line.subtotal ?? 0), 0), 407);
  assert.equal(parsed.lines.reduce((sum, line) => sum + line.quantity, 0), 5);
  assert.deepEqual(parsed.replaced.map((line) => [line.name, line.quantity]), [["ข้าวผัดไก่", 3]]);

  const other = parseOrderText([formatOrderRequest(dish, 3), "", website({ "kaprao-chicken": 2 })].join("\n"));
  assert.equal(other.orders, 2, "a different dish on the website is another order");
  const after = parseOrderText([website({ "fried-rice-chicken": 3 }), "", formatOrderRequest(dish, 3)].join("\n"));
  assert.equal(after.orders, 2, "asked for again after the website order: another order");
});

test("several chat orders finished in one website order are counted once, box by box", () => {
  const rice = menu.find((item) => item.id === "fried-rice-chicken")!, kaprao = menu.find((item) => item.id === "kaprao-chicken")!;
  const read = (...messages: string[]) => {
    const { orders, lines, deliveryFees } = parseOrderText(messages.join("\n\n"));
    return { orders, boxes: lines.reduce((sum, line) => sum + line.quantity, 0), deliveryFees };
  };
  const [askRice, askKaprao] = [formatOrderRequest(rice, 2), formatOrderRequest(kaprao, 1)];
  assert.deepEqual(read(askRice, askKaprao, website({ "fried-rice-chicken": 2, "kaprao-chicken": 1 })), { orders: 1, boxes: 3, deliveryFees: 40 });
  assert.deepEqual(read(askKaprao, askKaprao, website({ "kaprao-chicken": 2 })), { orders: 1, boxes: 2, deliveryFees: 40 });
  // One box on the website stands for one box in the chat: the second one is still wanted.
  assert.deepEqual(read(askKaprao, askKaprao, website({ "kaprao-chicken": 1 })), { orders: 2, boxes: 2, deliveryFees: 40 });
});

test("orders typed with polite words are read, and what cannot be read is reported", () => {
  for (const end of ["ค่ะ", "ครับ", " นะคะ", " นะครับ.", "ค่ะ!", " หน่อยค่ะ"]) {
    const parsed = parseOrderText(`ขอสั่ง ข้าวผัดไก่ 3 กล่อง${end}`);
    assert.deepEqual(parsed.lines, [{ name: "ข้าวผัดไก่", quantity: 3, subtotal: null }], end);
  }
  assert.deepEqual(parseOrderText("ขอสั่ง ข้าวผัดไก่ 3 กล่อง ส่งตอนเที่ยงได้ไหม").unread, ["ขอสั่ง ข้าวผัดไก่ 3 กล่อง ส่งตอนเที่ยงได้ไหม"]);
  assert.deepEqual(parseOrderText("ขอสั่งด่วนเลยนะ").unread, []);
  const edited = parseOrderText("สนใจสั่งอาหารจากร้านลับแล\n• ข้าวผัดไก่ × 3 กล่อง — 237 บาท\n• ข้าวผัดกุ้ง × 1 กล่อง รวม 115 บาท");
  assert.deepEqual(edited.unread, ["• ข้าวผัดไก่ × 3 กล่อง — 237 บาท"], "a changed line of an order is reported, not dropped");
  assert.equal(edited.lines.length, 1);
});

test("every dish of a request typed over several lines is counted or reported", () => {
  const boxes = (text: string) => parseOrderText(text).lines.map((line) => `${line.name} ${line.quantity}`);
  const two = parseOrderText("ขอสั่ง ข้าวผัดกุ้ง 2 กล่อง\nข้าวผัดไก่ 1 กล่องค่ะ");
  assert.equal(two.orders, 1);
  assert.deepEqual(two.lines.map((line) => [line.name, line.quantity]), [["ข้าวผัดกุ้ง", 2], ["ข้าวผัดไก่", 1]]);
  assert.deepEqual(boxes("ขอสั่งอาหารหน่อยค่ะ\nข้าวผัดกุ้ง 2 กล่อง\nข้าวผัดไก่ 1 กล่อง"), ["ข้าวผัดกุ้ง 2", "ข้าวผัดไก่ 1"]);
  assert.deepEqual(boxes('10:21\tคุณเอ\t"ขอสั่ง ข้าวผัดกุ้ง 2 กล่อง\nข้าวผัดไก่ 1 กล่อง"'), ["ข้าวผัดกุ้ง 2", "ข้าวผัดไก่ 1"], "a saved chat quotes it");
  assert.deepEqual(parseOrderText("ขอสั่ง ข้าวผัดกุ้ง 2 กล่อง\nข้าวผัดไก่ไม่เผ็ด 1 ที่").unread, ["ข้าวผัดไก่ไม่เผ็ด 1 ที่"]);
  // An unreadable first line does not hide the dishes below it.
  const rest = parseOrderText("ขอสั่ง ข้าวผัดกุ้ง 2 กล่อง ไม่เผ็ด\nข้าวผัดไก่ 1 กล่อง");
  assert.deepEqual([rest.orders, rest.unread.length, rest.lines.map((line) => line.name)], [1, 1, ["ข้าวผัดไก่"]]);
  // Finished on the website, both dishes are the same boxes.
  const website = "สนใจสั่งอาหารจากร้านลับแล\n• ข้าวผัดกุ้ง × 2 กล่อง รวม 178 บาท\n• ข้าวผัดไก่ × 1 กล่อง รวม 79 บาท\nยอดรวม 257 บาท";
  const finished = parseOrderText(`ขอสั่ง ข้าวผัดกุ้ง 2 กล่อง\nข้าวผัดไก่ 1 กล่อง\n\n${website}`);
  assert.deepEqual([finished.orders, finished.lines.length, finished.replaced.length, finished.unread], [1, 2, 2, []]);
});

test("what is not part of the request is not taken for a dish", () => {
  const quiet = (text: string) => {
    const { lines, unread } = parseOrderText(text);
    return [lines.length, unread];
  };
  // The bot's answer and its hints, a total, the address, and talk after an empty line.
  assert.deepEqual(quiet("ขอสั่ง ข้าวผัดไก่ 3 กล่อง\nได้รับรายการ ข้าวผัดไก่ 3 กล่อง รวม 237 บาท\nค่าส่ง 40 บาท\nครบ 5 กล่องส่งฟรี"), [1, []]);
  assert.deepEqual(quiet("ขอสั่ง ข้าวผัดไก่ 3 กล่อง\nรวม 3 กล่อง\nส่งที่ตึก 2 ชั้น 4"), [1, []]);
  assert.deepEqual(quiet("ขอสั่ง ข้าวผัดไก่ 3 กล่อง\n\nพรุ่งนี้ขอ 20 กล่อง"), [1, []]);
});

test("the answer to a question about the delivery fee is not an order's fee", () => {
  const answer = "ค่าส่ง 40 บาทต่อออเดอร์ สั่งครบ 5 กล่องส่งฟรี";
  assert.equal(parseOrderText([answer, "", website({ "kaprao-pork": 1 }), "", answer].join("\n")).deliveryFees, 40);
  assert.equal(parseOrderText([website({ "kaprao-pork": 1 }), answer].join("\n")).deliveryFees, 40);
});
