import assert from "node:assert/strict";
import test from "node:test";
import { changeQuantity, formatOrder, lineOrderUrl, matchesDish, parsePlannerInput, planBoxes, readCart, splitDelivery, summarize } from "./shop-cart.ts";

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

test("delivery is charged once per order regardless of the number of boxes", () => {
  for (const quantity of [1, 2, 99]) {
    const summary = summarize(menu, { chicken: quantity });
    assert.equal(summary.deliveryFee, 40);
    assert.equal(summary.grandTotal, 89 * quantity + 40);
  }
});

test("summary uses current prices, ignores stale items and charges one fee for multiple dishes", () => {
  const summary = summarize(menu, { pork: 1, old: 2, chicken: 2 });
  assert.deepEqual(summary, {
    lines: [
      { item: menu[0], quantity: 2, subtotal: 178 },
      { item: menu[1], quantity: 1, subtotal: 79 },
    ],
    count: 3,
    total: 257,
    deliveryFee: 40,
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
  assert.deepEqual(empty, { lines: [], count: 0, total: 0, deliveryFee: 0, grandTotal: 0 });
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
    { name: "ข้าวไก่ย่าง", quantity: 1, satang: 10234 },
    { name: "ข้าวไก่ย่าง", quantity: 1, satang: 10233 },
    { name: "ข้าวกะเพราหมู", quantity: 1, satang: 9233 },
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
  const minimum = 99 * 79 + 2 * 89 + 40;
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
