import assert from "node:assert/strict";
import test from "node:test";
import { firstDayNeeded, measurePromotion, shiftDays } from "./promo-result.ts";

const sales = (from: string, days: number, profit = 400, channel = "grab") => Array.from({ length: days }, (_, i) => ({
  channel, sale_date: shiftDays(from, i), gross_amount: 1000, net_received: profit + 300, food_cost: 300, shop_discount: 0, order_count: 10,
}));
const promo = { channel: null, start_date: "2026-12-08", end_date: "2026-12-14" };

test("three days before a week of promotion are not enough to call it a success", () => {
  const result = measurePromotion(promo, sales("2026-12-05", 10), [], "2026-12-20");
  assert.ok(result.status === "finished");
  assert.equal(result.extraProfit, 0, "the same sales a day: nothing extra, not +1,600");
  assert.equal(result.enough, false);
});

test("closed days are left out on both sides and advertising is deducted", () => {
  const rows = [...sales("2026-12-01", 5), ...sales("2026-12-08", 7, 500)];
  const result = measurePromotion(promo, rows, [{ expense_date: "2026-12-10", amount: 200 }, { expense_date: "2026-12-20", amount: 999 }], "2026-12-20");
  assert.ok(result.status === "finished");
  assert.equal(result.enough, true);
  assert.equal(result.extraProfit, 700);
  assert.equal(result.result, 500);
});

test("one app's promotion looks at that app only", () => {
  const rows = [...sales("2026-12-01", 7), ...sales("2026-12-08", 7, 900), ...sales("2026-12-01", 14, 100, "lineman")];
  const result = measurePromotion({ ...promo, channel: "lineman" }, rows, [], "2026-12-20");
  assert.ok(result.status === "finished");
  assert.equal(result.extraProfit, 0);
});

test("a promotion that starts today has started, one that starts tomorrow has not", () => {
  assert.equal(measurePromotion(promo, [], [], "2026-12-08").status, "first-day");
  assert.equal(measurePromotion(promo, [], [], "2026-12-07").status, "upcoming");
  assert.equal(measurePromotion(promo, [], [], "2026-12-10").status, "running");
});

test("the days before the oldest promotion are read too", () => {
  assert.equal(firstDayNeeded([promo, { ...promo, start_date: "2025-01-10", end_date: "2025-01-19" }], "2026-12-20"), "2024-12-31");
  assert.equal(firstDayNeeded([{ ...promo, start_date: "2027-01-01", end_date: "2027-01-07" }], "2026-12-20"), "2026-12-20");
});
