import assert from "node:assert/strict";
import test from "node:test";
import {
  changeQuantity, DELIVERY_TERMS, deliveryDays, deliveryFeeFor, dropLonelyExtras, formatOrder, hasBox, lineOrderUrl, matchesDish, openSlots, orderDays, parsePlannerInput, planBoxes, readCart, splitDelivery,
  summarize,
} from "./shop-cart.ts";

const menu = [
  { id: "chicken", name: "ข้าวไก่ย่าง", price: 89, category: "ไก่" },
  { id: "pork", name: "ข้าวกะเพราหมู", price: 79, category: "หมู" },
] as const;

test("LINE shares the same Thai message with a chosen recipient or a configured OA", () => {
  const message = "สั่ง 2 กล่อง\nซอย 1 & 2 #หน้าร้าน";
  const share = new URL(lineOrderUrl(null, message));
  assert.equal(share.origin + share.pathname, "https://line.me/R/share");
  assert.equal(share.searchParams.get("text"), message);
  const direct = new URL(lineOrderUrl("@example", message));
  assert.equal(direct.origin + direct.pathname, "https://line.me/R/oaMessage/%40example/");
  assert.equal(decodeURIComponent(direct.search.slice(1)), message);
});

test("malformed or missing storage is an empty cart", () => {
  for (const raw of [null, "", "{", "null", "true", "[]", '"hello"']) {
    assert.deepEqual(readCart(raw, menu), {});
  }
});

test("restore only whole quantities of 1 to 99 from the current menu", () => {
  for (const pork of [0, -1, 100, 1.5, "2", null, true, { quantity: 2 }]) {
    const raw = JSON.stringify({ chicken: 99, pork, old: 2, price: 1 });
    assert.deepEqual(readCart(raw, menu), { chicken: 99 });
  }
});

test("cart updates preserve previous state, cap quantities and remove zero lines", () => {
  const cart = { chicken: 1, pork: 98 };
  const next = changeQuantity(changeQuantity(cart, "chicken", -1), "pork", 2);
  assert.deepEqual(cart, { chicken: 1, pork: 98 });
  assert.deepEqual(next, { pork: 99 });
  assert.deepEqual(changeQuantity(next, "pork", -100), {});
  assert.deepEqual(changeQuantity({}, "chicken", 1), { chicken: 1 });
  assert.deepEqual(changeQuantity(cart, "pork", 0.5), cart);
});

// Extras (more rice, an egg) go into a box already ordered.
const withExtras = [...menu, { id: "egg", name: "เพิ่มไข่", price: 15, extra: true }, { id: "rice", name: "เพิ่มข้าว", price: 10, extra: true }];

test("the days a customer can ask for start today in Bangkok and cross months and years", () => {
  assert.deepEqual(deliveryDays(""), []);
  assert.deepEqual(deliveryDays("2026-12-30", 4).map((day) => day.label),
    ["วันนี้ พ. 30 ธ.ค.", "พรุ่งนี้ พฤ. 31 ธ.ค.", "ศ. 1 ม.ค.", "ส. 2 ม.ค."]);
  assert.equal(deliveryDays("2026-12-19").length, 7);
  assert.equal(deliveryDays("2026-12-19").at(-1)?.value, "2026-12-25");
});

test("today offers only the slots that have not started, and drops out after its last slot", () => {
  const slots = ["11:00–12:00", "12:00–13:00", "13:00–15:00", "17:00–19:00"];
  assert.deepEqual(openSlots(slots, "2026-12-19", "2026-12-19", "12:30"), ["13:00–15:00", "17:00–19:00"]);
  assert.deepEqual(openSlots(slots, "2026-12-19", "2026-12-19", "07:05"), slots);
  assert.deepEqual(openSlots(slots, "2026-12-20", "2026-12-19", "12:30"), slots, "another day keeps every slot");
  assert.deepEqual(openSlots(slots, "", "2026-12-19", "12:30"), slots, "no day chosen yet");
  assert.deepEqual(openSlots(slots, "2026-12-19", "2026-12-19", ""), slots, "no clock on the server");
  assert.equal(orderDays("2026-12-19", "16:59", slots)[0].label, "วันนี้ ส. 19 ธ.ค.");
  const late = orderDays("2026-12-19", "17:00", slots);
  assert.equal(late.length, 7);
  assert.equal(late[0].label, "พรุ่งนี้ อา. 20 ธ.ค.");
  assert.equal(late.at(-1)?.value, "2026-12-26");
  assert.deepEqual(orderDays("", "", slots), []);
});

test("delivery is charged once per order, and is free from 5 boxes", () => {
  for (const quantity of [1, 2, 4]) {
    const summary = summarize(menu, { chicken: quantity });
    assert.equal(summary.deliveryFee, 40);
    assert.equal(summary.grandTotal, 89 * quantity + 40);
    assert.equal(summary.toFreeDelivery, 5 - quantity);
  }
  for (const quantity of [5, 6, 99]) {
    const summary = summarize(menu, { chicken: quantity });
    assert.equal(summary.deliveryFee, 0);
    assert.equal(summary.grandTotal, 89 * quantity);
    assert.equal(summary.toFreeDelivery, 0);
  }
  assert.deepEqual([0, 1, 4, 5, 20].map(deliveryFeeFor), [0, 40, 40, 0, 0]);
  assert.equal(DELIVERY_TERMS, "ค่าส่ง 40 บาทต่อออเดอร์ สั่งครบ 5 กล่องส่งฟรี");
});

test("extras do not count towards free delivery, and the order message says it is free", () => {
  const four = summarize(withExtras, { chicken: 2, pork: 2, egg: 3 });
  assert.equal(four.deliveryFee, 40);
  assert.equal(four.toFreeDelivery, 1);
  const five = summarize(withExtras, { chicken: 3, pork: 2, egg: 1 });
  assert.equal(five.deliveryFee, 0);
  assert.equal(five.grandTotal, 3 * 89 + 2 * 79 + 15);
  assert.match(formatOrder(five, "", ""), /ค่าส่ง 0 บาท \(สั่งครบ 5 กล่องส่งฟรี\)\nยอดรวม 440 บาท/);
  assert.deepEqual(splitDelivery(five).map((row) => row.satang), [8900, 7900, 1500], "no fee to share");
});

test("the budget planner counts free delivery for 5 boxes or more", () => {
  assert.deepEqual(planBoxes(choices, {}, 5, 5 * 79), { kind: "ready", cart: { pork: 5 } });
  assert.deepEqual(planBoxes(choices, {}, 4, 4 * 79), { kind: "over-budget", minimum: 4 * 79 + 40 });
});

test("summary uses current prices, ignores stale items and charges one fee for multiple dishes", () => {
  const summary = summarize(menu, { pork: 1, old: 2, chicken: 2 });
  assert.deepEqual(summary, {
    lines: [
      { item: menu[0], quantity: 2, subtotal: 178 },
      { item: menu[1], quantity: 1, subtotal: 79 },
    ],
    count: 3,
    extraCount: 0,
    total: 257,
    deliveryFee: 40,
    toFreeDelivery: 2,
    grandTotal: 297,
  });
  const text = formatOrder(summary, " ตลาด ", "แยก\nน้ำจิ้ม");
  assert.match(text, /ข้าวไก่ย่าง × 2 กล่อง รวม 178 บาท\n• ข้าวกะเพราหมู × 1 กล่อง รวม 79 บาท/);
  assert.match(text, /ค่าอาหาร 3 กล่อง 257 บาท\nค่าส่ง 40 บาท\nยอดรวม 297 บาท/);
  assert.match(text, /จัดส่งบริเวณ ตลาด\nหมายเหตุ — แยก น้ำจิ้ม/);
  assert.match(text, /ยืนยัน.*เมนู.*ราคา.*พื้นที่จัดส่ง/);
});

test("no fee or order text for an empty cart and no blank optional fields", () => {
  const empty = summarize(menu, {});
  assert.deepEqual(empty, { lines: [], count: 0, extraCount: 0, total: 0, deliveryFee: 0, toFreeDelivery: 0, grandTotal: 0 });
  assert.equal(formatOrder(empty, "ตลาด", ""), "");
  const text = formatOrder(summarize(menu, { pork: 1 }), " ", "");
  assert.doesNotMatch(text, /จัดส่งบริเวณ|หมายเหตุ|\n\n/);
});

const choices = [{ id: "fish", name: "ข้าวปลา", price: 99 }, ...menu];

test("budget respects satang, thousands grouping and Thai numerals without changing the amount", () => {
  assert.equal(parsePlannerInput(" ๑,๒๐๐.๕๐ ", "budget"), 1200.5);
  assert.equal(parsePlannerInput("๓", "boxes"), 3);
  assert.deepEqual(planBoxes(menu, {}, 3, parsePlannerInput("200.50", "budget")), { kind: "over-budget", minimum: 277 });
  for (const input of ["", "1,50", "1e3", "-300", "2 บาท", "300.999", "1.2.3"]) {
    assert.ok(Number.isNaN(parsePlannerInput(input, "budget")));
  }
  for (const input of ["-1", "2.5", "1,2", "1 2", "1e1"]) {
    assert.ok(Number.isNaN(parsePlannerInput(input, "boxes")));
  }
});

test("Thai menu search matches all terms across category, description and dish name", () => {
  const dish = { name: "กะเพราหมู", description: "ข้าวกล้อง ไข่ดาว", category: "หมู" };
  assert.ok(matchesDish(dish, " ไข่ดาว  กระเพรา "));
  assert.ok(matchesDish(dish, "ข้าว หมู"));
  assert.ok(matchesDish({ ...dish, name: "กะเพรา" }, "หมู"));
  assert.ok(!matchesDish(dish, "ข้าว ไก่"));
  assert.ok(matchesDish(dish, " "));
});

test("split by box preserves the full order amount even when the fee has a remainder", () => {
  const three = summarize(menu, { chicken: 2, pork: 1 });
  assert.deepEqual(splitDelivery(three), [
    { name: "ข้าวไก่ย่าง", quantity: 1, satang: 10234, extra: false },
    { name: "ข้าวไก่ย่าง", quantity: 1, satang: 10233, extra: false },
    { name: "ข้าวกะเพราหมู", quantity: 1, satang: 9233, extra: false },
  ]);
  assert.deepEqual(splitDelivery(summarize(menu, {})), []);
  for (let n = 1; n <= 99; n++) {
    const summary = summarize(menu, { chicken: n, pork: n - 1 });
    const rows = splitDelivery(summary);
    assert.equal(rows.reduce((sum, r) => sum + r.quantity, 0), summary.count);
    assert.equal(rows.reduce((sum, r) => sum + r.satang * r.quantity, 0), summary.grandTotal * 100);
  }
});

test("planning maximizes distinct dishes, then chooses the cheapest possible combination", () => {
  assert.deepEqual(planBoxes(choices, {}, 2, 500), { kind: "ready", cart: { chicken: 1, pork: 1 } });
  assert.deepEqual(planBoxes(choices, {}, 4, 386), { kind: "ready", cart: { pork: 2, chicken: 1, fish: 1 } });
  assert.deepEqual(planBoxes(choices, {}, 4, 385), { kind: "ready", cart: { pork: 3, chicken: 1 } });
  assert.deepEqual(planBoxes(choices, {}, 4, 356), { kind: "ready", cart: { pork: 4 } });
  assert.deepEqual(planBoxes(choices, {}, 4, 355), { kind: "over-budget", minimum: 356 });
});

test("planning keeps existing boxes even when excluded and includes them and delivery in the budget", () => {
  const cart = { pork: 2 };
  assert.deepEqual(planBoxes(choices, cart, 4, 375, ["pork"]), { kind: "over-budget", minimum: 376 });
  assert.deepEqual(planBoxes(choices, cart, 4, 376, ["pork"]), { kind: "ready", cart: { pork: 2, chicken: 2 } });
  assert.deepEqual(planBoxes(choices, cart, 4, 386), { kind: "ready", cart: { pork: 2, chicken: 1, fish: 1 } });
  assert.deepEqual(cart, { pork: 2 });
});

test("planning respects per-dish capacity and replaces the most expensive added repeat first", () => {
  const cart = { pork: 98, chicken: 1 };
  const minimum = 99 * 79 + 2 * 89; // 101 boxes: delivery is free
  assert.deepEqual(planBoxes(choices, cart, 101, minimum - 1), { kind: "over-budget", minimum });
  assert.deepEqual(planBoxes(choices, cart, 101, minimum + 10), {
    kind: "ready", cart: { pork: 99, chicken: 1, fish: 1 },
  });
});

test("planning rejects invalid targets and requests with no available capacity", () => {
  for (const target of [-1, 0, 1, 2, 2.5, NaN, Infinity, 199]) {
    assert.deepEqual(planBoxes(menu, { chicken: 2 }, target, 500), { kind: "unavailable" });
  }
  assert.deepEqual(planBoxes(menu, {}, 1, 500, ["pork", "chicken"]), { kind: "unavailable" });
  assert.deepEqual(planBoxes(menu, { chicken: 99 }, 100, 500, ["pork"]), { kind: "unavailable" });
  assert.deepEqual(planBoxes([], {}, 1, 500), { kind: "unavailable" });
  assert.deepEqual(planBoxes(menu, {}, 1, NaN), { kind: "unavailable" });
});


test("an extra needs a box: restored or left alone without one, it is dropped", () => {
  assert.equal(hasBox({ egg: 2 }, withExtras), false);
  assert.equal(hasBox({ egg: 2, pork: 1 }, withExtras), true);
  assert.deepEqual(readCart(JSON.stringify({ egg: 2, rice: 1 }), withExtras), {});
  assert.deepEqual(readCart(JSON.stringify({ egg: 2, pork: 1 }), withExtras), { egg: 2, pork: 1 });
  const lastBoxGone = changeQuantity({ pork: 1, egg: 2 }, "pork", -1);
  assert.deepEqual(dropLonelyExtras(lastBoxGone, withExtras), {});
  const same = { pork: 1, egg: 2 };
  assert.equal(dropLonelyExtras(same, withExtras), same, "unchanged carts are returned as they are");
});

test("extras are paid for but are not boxes: no extra delivery fee and no share of it", () => {
  const summary = summarize(withExtras, { chicken: 1, pork: 1, egg: 3 });
  assert.equal(summary.count, 2);
  assert.equal(summary.extraCount, 3);
  assert.equal(summary.total, 89 + 79 + 45);
  assert.equal(summary.deliveryFee, 40);
  const rows = splitDelivery(summary);
  assert.deepEqual(rows.at(-1), { name: "เพิ่มไข่", quantity: 3, satang: 1500, extra: true });
  assert.equal(rows.reduce((sum, row) => sum + row.satang * row.quantity, 0), summary.grandTotal * 100);
  const text = formatOrder(summary, "", "");
  assert.match(text, /• เพิ่มไข่ × 3 รวม 45 บาท/);
  assert.match(text, /ค่าอาหาร 2 กล่อง และของเพิ่ม 3 ที่ 213 บาท/);
});

test("the budget planner never adds extras but keeps the ones already chosen", () => {
  const plan = planBoxes(withExtras, { pork: 1, egg: 1 }, 3, 1000);
  assert.equal(plan.kind, "ready");
  if (plan.kind === "ready") {
    assert.equal(plan.cart.egg, 1);
    assert.equal(plan.cart.rice, undefined);
    assert.equal(summarize(withExtras, plan.cart).count, 3);
  }
});

test("the day and time asked for go into the order, blank ones are left out", () => {
  const summary = summarize(menu, { pork: 1 });
  assert.match(formatOrder(summary, "อาคาร A", "", " ศุกร์ 20 ธ.ค.  ช่วง 11:00–12:00 "), /ยอดรวม 119 บาท\nอยากรับ ศุกร์ 20 ธ.ค. ช่วง 11:00–12:00\nจัดส่งบริเวณ อาคาร A/);
  assert.doesNotMatch(formatOrder(summary, "", "", " "), /อยากรับ/);
});
