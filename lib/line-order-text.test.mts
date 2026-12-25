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

const names = recipes.map((recipe) => recipe.recipe_name);
const readAs = (text: string) => {
  const { orders, lines, unread } = parseOrderText(text, names);
  return { orders, boxes: lines.map((line) => `${line.name} ${line.quantity}`), unread };
};

test("dishes under a request are read without the word for boxes", () => {
  for (const second of ["ข้าวผัดกุ้ง 2", "ข้าวผัดกุ้ง2", "ข้าวผัดกุ้ง x2", "ข้าวผัดกุ้ง × ๒ ค่ะ", "2. ข้าวผัดกุ้ง x 2 กล่อง", "ข้าวผัดกุ้ง 2 ครับ"]) {
    assert.deepEqual(readAs(`ขอสั่ง ข้าวผัดไก่ 1 กล่อง\n${second}`), { orders: 1, boxes: ["ข้าวผัดไก่ 1", "ข้าวผัดกุ้ง 2"], unread: [] }, second);
  }
  // Not a menu of the shop: reported, not guessed. "x2" can only be a quantity, so the page lists its name as unknown.
  assert.deepEqual(readAs("ขอสั่ง ข้าวผัดไก่ 1 กล่อง\nข้าวผัดกุ้งไม่เผ็ด 2").unread, ["ข้าวผัดกุ้งไม่เผ็ด 2"]);
  assert.deepEqual(readAs("ขอสั่ง ข้าวผัดไก่ 1 กล่อง\nข้าวมันไก่ x2").boxes, ["ข้าวผัดไก่ 1", "ข้าวมันไก่ 2"]);
  // Without the shop's menus a bare number is reported.
  assert.deepEqual(parseOrderText("ขอสั่ง ข้าวผัดไก่ 1 กล่อง\nข้าวผัดกุ้ง 2").unread, ["ข้าวผัดกุ้ง 2"]);
});

test("numbers that are not boxes stay out of a request", () => {
  for (const line of ["ส่งที่ตึก 2 ชั้น 4", "ตึก 2", "ห้อง 12", "โทร 0812345678", "081-234-5678", "0812345678", "เวลา 12.00", "12.00", "12:30",
    "ส่งพรุ่งนี้ 11", "พรุ่งนี้ 11 โมง", "หมู่บ้านสุขใจ ซอย 5", "99/12"]) {
    for (const before of ["ขอสั่ง ข้าวผัดไก่ 1 กล่อง", "ขอสั่ง ข้าวผัดไก่ 1 กล่อง\nได้รับรายการ ข้าวผัดไก่ 1 กล่อง รวม 79 บาท"]) {
      assert.deepEqual(readAs(`${before}\n${line}`), { orders: 1, boxes: ["ข้าวผัดไก่ 1"], unread: [] }, line);
    }
  }
});

test("dishes typed after the bot's answer are reported, not counted: the shop may be repeating the order", () => {
  const answered = "ขอสั่ง ข้าวผัดไก่ 3 กล่อง\nได้รับรายการ ข้าวผัดไก่ 3 กล่อง รวม 237 บาท\nค่าส่ง 40 บาทต่อออเดอร์ สั่งครบ 5 กล่องส่งฟรี\n\nส่งตำแหน่งจัดส่งมาได้เลย";
  for (const gap of ["\n", "\n\n"]) {
    for (const line of ["ข้าวผัดกุ้ง 1 กล่อง", "ข้าวผัดกุ้ง 2", "ข้าวผัดกุ้ง x2", "ข้าวผัดกุ้ง 1 กล่องเท่าไหร่คะ", "10:25\tคุณเอ\tข้าวผัดกุ้ง 1 กล่อง"]) {
      assert.deepEqual(readAs(`${answered}${gap}${line}`), { orders: 1, boxes: ["ข้าวผัดไก่ 3"], unread: [line] }, line);
    }
  }
  assert.deepEqual(readAs(`${answered}\nข้าวผัดกุ้ง กล่องละ 115 บาท\nรับกี่กล่อง แตะเลือกด้านล่างได้เลย\nสั่งครบ 5 กล่องส่งฟรี`).unread, []);
  const set = "ได้รับรายการ เซตผู้ใหญ่ที่บ้าน\n• ข้าวผัดไก่ × 3 กล่อง รวม 237 บาท\nรวม 3 กล่อง 237 บาท\nค่าส่ง 40 บาทต่อออเดอร์";
  assert.deepEqual(readAs(`${set}\n\nข้าวผัดกุ้ง 1 กล่อง`), { orders: 1, boxes: ["ข้าวผัดไก่ 3"], unread: ["ข้าวผัดกุ้ง 1 กล่อง"] });
  // Finished on the website: still counted once.
  const all = parseOrderText(`${answered}\nข้าวผัดกุ้ง 1 กล่อง\n\n${website({ "fried-rice-chicken": 3, "fried-rice-shrimp": 1 })}`, names);
  assert.deepEqual([all.orders, all.lines.reduce((sum, line) => sum + line.quantity, 0), all.replaced.length], [1, 4, 1]);
});

test("a total is not a dish", () => {
  for (const total of ["ทั้งหมด 4 กล่อง", "รวมทั้งหมด 4 กล่อง", "รวมทั้งหมด 4 กล่องค่ะ", "ทั้งหมด 4", "รวม 4 กล่อง", "ยอดรวมทั้งหมด 4 กล่อง", "รวมเป็น 4 กล่อง", "รวมทั้งสิ้น 4 กล่อง"]) {
    assert.deepEqual(readAs(`ขอสั่ง ข้าวผัดไก่ 4 กล่อง\n${total}`), { orders: 1, boxes: ["ข้าวผัดไก่ 4"], unread: [] }, total);
  }
  assert.deepEqual(readAs("ขอสั่ง ข้าวผัดไก่ 4 กล่อง\nรวมมิตรทะเล 1 กล่อง").boxes, ["ข้าวผัดไก่ 4", "รวมมิตรทะเล 1"]);
});

test("a total asked for with ขอสั่ง is not a dish, and the dishes around it still count", () => {
  for (const total of ["ขอสั่งทั้งหมด 4 กล่อง", "ขอสั่ง ทั้งหมด 4 กล่องค่ะ", "ขอสั่งรวมทั้งหมด 4 กล่อง"]) {
    assert.deepEqual(readAs(total), { orders: 0, boxes: [], unread: [] }, total);
    assert.deepEqual(readAs(`${total}\nข้าวผัดไก่ 3 กล่อง\nข้าวผัดกุ้ง 1`), { orders: 1, boxes: ["ข้าวผัดไก่ 3", "ข้าวผัดกุ้ง 1"], unread: [] }, total);
    assert.deepEqual(readAs(`ขอสั่ง ข้าวผัดไก่ 3 กล่อง\n${total}\nข้าวผัดกุ้ง 1`), { orders: 1, boxes: ["ข้าวผัดไก่ 3", "ข้าวผัดกุ้ง 1"], unread: [] }, total);
  }
});

test("an order that is read back is counted once, and what is new in it is reported", () => {
  const order = "ขอสั่ง ข้าวผัดไก่ 1 กล่อง";
  for (const again of ["สรุปออเดอร์\nข้าวผัดไก่ x1\nรวม 1 กล่อง", "สรุป\nข้าวผัดไก่ 1", "สรุปรายการค่ะ\n• ข้าวผัดไก่ x1", "ทวนออเดอร์นะคะ ข้าวผัดไก่ 1 กล่อง",
    "10:25\tร้าน\tสรุปออเดอร์\nข้าวผัดไก่ x1\nรวม 1 กล่อง", '10:25\tร้าน\t"สรุปออเดอร์\nข้าวผัดไก่ 1 กล่อง"', "\nสรุปออเดอร์\nข้าวผัดไก่ 1 กล่อง"]) {
    assert.deepEqual(readAs(`${order}\n${again}`), { orders: 1, boxes: ["ข้าวผัดไก่ 1"], unread: [] }, again);
  }
  assert.deepEqual(readAs(`${order}\nสรุปออเดอร์\nข้าวผัดไก่ 2\nข้าวผัดกุ้ง 1`), { orders: 1, boxes: ["ข้าวผัดไก่ 1"], unread: ["ข้าวผัดไก่ 2", "ข้าวผัดกุ้ง 1"] });
  // The next request is an order again.
  assert.deepEqual(readAs(`${order}\nสรุปออเดอร์\nข้าวผัดไก่ 1\n\n${order}\nข้าวผัดกุ้ง 1`).boxes, ["ข้าวผัดไก่ 1", "ข้าวผัดไก่ 1", "ข้าวผัดกุ้ง 1"]);
});

test("another message of a saved chat does not go on with the list above it", () => {
  const text = "10:21\tคุณเอ\tขอสั่ง ข้าวผัดไก่ 1 กล่อง\n10:22\tร้าน\tได้ค่ะ\nข้าวผัดไก่ 1";
  assert.deepEqual(readAs(text), { orders: 1, boxes: ["ข้าวผัดไก่ 1"], unread: ["ข้าวผัดไก่ 1"] });
  const later = "10:21\tคุณเอ\tขอสั่ง ข้าวผัดไก่ 1 กล่อง\n10:23\tคุณเอ\tข้าวผัดกุ้ง 2 กล่อง";
  assert.deepEqual(readAs(later).unread, ["10:23\tคุณเอ\tข้าวผัดกุ้ง 2 กล่อง"]);
  assert.deepEqual(parseOrderText(later).unread, ["10:23\tคุณเอ\tข้าวผัดกุ้ง 2 กล่อง"], "also without the shop's menus");
});

test("a menu with a number is never dropped in silence", () => {
  const order = "ขอสั่ง ข้าวผัดไก่ 1 กล่อง";
  for (const line of ["ข้าวผัดกุ้ง 2 กล่อง ส่งฟรีไหมคะ", "ข้าวผัดกุ้ง 2 กล่อง ค่าส่งเท่าไหร่", "ขอสั่งทั้งหมด 3 กล่อง เป็นข้าวผัดกุ้งอีก 2 กล่อง"]) {
    assert.deepEqual(readAs(`${order}\n${line}`), { orders: 1, boxes: ["ข้าวผัดไก่ 1"], unread: [line] }, line);
  }
  assert.deepEqual(readAs(`${order}\n\nข้าวผัดกุ้ง 2 กล่อง`).unread, ["ข้าวผัดกุ้ง 2 กล่อง"], "below an empty line");
  assert.deepEqual(readAs("ข้าวผัดกุ้ง 2 กล่อง"), { orders: 0, boxes: [], unread: ["ข้าวผัดกุ้ง 2 กล่อง"] });
  // The numbers of a list and prices are no quantities.
  assert.deepEqual(readAs("1. ข้าวผัดไก่\n2) ข้าวผัดกุ้ง\nข้าวผัดกุ้ง 115 บาท"), { orders: 0, boxes: [], unread: [] });
});

test("dishes typed as a list with dots or dashes belong to the request above them", () => {
  assert.deepEqual(readAs("ขอสั่ง ข้าวผัดไก่ 1 กล่อง\n- ข้าวผัดกุ้ง x2\n• ข้าวผัดไก่ x 1 กล่อง"), { orders: 1, boxes: ["ข้าวผัดไก่ 1", "ข้าวผัดกุ้ง 2", "ข้าวผัดไก่ 1"], unread: [] });
  const answered = "ขอสั่ง ข้าวผัดไก่ 1 กล่อง\nได้รับรายการ ข้าวผัดไก่ 1 กล่อง รวม 79 บาท";
  assert.deepEqual(readAs(`${answered}\n• ข้าวผัดไก่ x1`), { orders: 1, boxes: ["ข้าวผัดไก่ 1"], unread: ["• ข้าวผัดไก่ x1"] });
  // With a price the line comes from the website or the bot, also when its first line was not copied.
  assert.equal(readAs(`${answered}\n\n• ข้าวผัดกุ้ง × 2 กล่อง รวม 230 บาท`).orders, 2);
});
