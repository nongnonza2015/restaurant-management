import assert from "node:assert/strict";
import test from "node:test";
import { EXTRAS } from "./starter-menu.ts";
import {
  ASSUMED_VOLUME, EXTRAS_CATEGORY, STARTER_COST_ITEMS, boxesToCover, breakEvenPrice, costPerBox, measuredVolume, monthlyBills, netPrice, trueCost,
  type CostItem,
} from "./true-cost.ts";

const item = (over: Partial<CostItem>): CostItem => ({
  description: "x", basis: "box", price: 100, pack_qty: 50, qty_used: 1, skip_if_packaged: false, is_estimate: false, is_active: true, note: null, ...over,
});
const volume = { boxesPerMonth: 600, boxesPerOrder: 1.5, wastePercent: 3 };
const near = (actual: number, expected: number) => assert.ok(Math.abs(actual - expected) < 1e-9, `${actual} != ${expected}`);
const menu = { cost_per_serving: 34, packaging_cost: 4, has_packaging: true, isExtra: false };

test("each way of spreading a price gives baht per box", () => {
  near(costPerBox(item({ qty_used: 2 }), volume), 4);
  near(costPerBox(item({ basis: "order", price: 150 }), volume), 2);
  near(costPerBox(item({ basis: "month", price: 189, pack_qty: 6, qty_used: 4 }), volume), 126 / 600);
  near(costPerBox(item({ basis: "uses", price: 270, pack_qty: 10000 }), volume), 0.027);
});

test("a box that is already in the recipe is not charged twice", () => {
  const box = item({ price: 129, skip_if_packaged: true });
  near(trueCost(menu, [box], volume).packaging, 4);
  near(trueCost({ ...menu, cost_per_serving: 30, packaging_cost: 0, has_packaging: false }, [box], volume).packaging, 2.58);
});

test("the parts add up to the total, and waste is counted on food only", () => {
  const cost = trueCost(menu, [item({ basis: "month", price: 600, pack_qty: 1 }), item({ basis: "order", price: 150 })], volume);
  near(cost.food, 30);
  near(cost.waste, 0.9);
  near(cost.monthly, 1);
  near(cost.supplies, 2);
  near(cost.total, 30 + 4 + 2 + 1 + 0.9);
});

test("an extra in the same box carries only its food and waste, and an item that is switched off costs nothing", () => {
  const items = [item({ basis: "month", price: 600, pack_qty: 1 }), item({ basis: "order", price: 150 })];
  near(trueCost({ cost_per_serving: 5, packaging_cost: 0, has_packaging: false, isExtra: true }, items, volume).total, 5.15);
  near(trueCost(menu, items.map((row) => ({ ...row, is_active: false })), volume).total, 34.9);
});

test("the extras of the menu set are the extras of the true cost page", () => {
  assert.equal(EXTRAS, EXTRAS_CATEGORY);
});

test("price after GP and the break-even price undo each other", () => {
  near(netPrice(100, 32.1), 67.9);
  near(netPrice(breakEvenPrice(40, 32.1), 32.1), 40);
  near(breakEvenPrice(40, 0), 40);
});

test("monthly bills and the boxes needed to cover them", () => {
  const items = [item({ basis: "month", price: 423, pack_qty: 1, qty_used: 1.2 }), item({}), item({ basis: "month", price: 999, pack_qty: 1, is_active: false })];
  near(monthlyBills(items), 507.6);
  assert.equal(boxesToCover(507.6, 50), 11);
  assert.equal(boxesToCover(507.6, 0), null);
  assert.equal(boxesToCover(507.6, -5), null);
});

test("real sales replace the assumption only when there are enough of them", () => {
  assert.equal(measuredVolume(3, 2), null);
  assert.deepEqual(measuredVolume(90, 60), { boxesPerMonth: 90, boxesPerOrder: 1.5 });
  assert.deepEqual(measuredVolume(90, 0), { boxesPerMonth: 90, boxesPerOrder: ASSUMED_VOLUME.boxesPerOrder });
  assert.equal(measuredVolume(30, 20, 10)?.boxesPerMonth, 90, "ten days at three boxes a day are 90 a month, not 30");
  assert.equal(measuredVolume(60, 40, 3), null, "a good weekend is not a month");
  assert.equal(measuredVolume(40, 80)?.boxesPerOrder, 1, "an order is never less than one box");
});

test("the starter items cover what was asked for and fit the database rules", () => {
  const names = STARTER_COST_ITEMS.map((row) => row.description);
  assert.equal(new Set(names).size, names.length);
  for (const word of ["กล่อง", "ช้อนส้อม", "ถุงหิ้ว", "ตรายาง", "หมึก", "ค่าไฟ", "ค่าน้ำ", "ทิชชู่", "จิปาถะ"]) {
    assert.ok(names.some((name) => name.includes(word)), word);
  }
  for (const row of STARTER_COST_ITEMS) {
    assert.ok(row.price > 0 && row.pack_qty > 0 && row.qty_used > 0 && row.note && row.note.length <= 500, row.description);
  }
  const perBox = trueCost(menu, STARTER_COST_ITEMS, ASSUMED_VOLUME);
  assert.ok(perBox.supplies + perBox.monthly > 5 && perBox.supplies + perBox.monthly < 15, String(perBox.supplies + perBox.monthly));
});
