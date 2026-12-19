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
  assert.deepEqual(parseOrderText(""), { orders: 0, lines: [], deliveryFees: 0, samples: 0 });
});
