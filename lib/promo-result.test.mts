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
  assert.equal(firstDayNeeded([promo, { ...promo, start_date: "2025-01-10", end_date: "2025-01-19" }], "2026-12-20"), "2024-12-27", "ten days of promotion: the two full weeks before it");
  assert.equal(firstDayNeeded([{ ...promo, start_date: "2027-01-01", end_date: "2027-01-07" }], "2026-12-20"), "2026-12-20");
});

/** Sales by weekday: 2,000 baht and 800 profit on Friday to Sunday, 1,000 and 400 on the other days. */
const busyWeekends = (from: string, days: number) => sales(from, days).map((row) => {
  const weekend = [0, 5, 6].includes(new Date(`${row.sale_date}T00:00:00Z`).getUTCDay());
  return weekend ? { ...row, gross_amount: 2000, net_received: 1100, order_count: 20 } : row;
});
const weekend = { channel: null, start_date: "2026-12-11", end_date: "2026-12-13" }; // Friday to Sunday

test("a weekend promotion is compared with the weekend before, not with the weekdays just before it", () => {
  const result = measurePromotion(weekend, busyWeekends("2026-11-20", 24), [], "2026-12-20");
  assert.ok(result.status === "finished");
  assert.equal(result.extraProfit, 0, "an ordinary weekend, not +1,200");
  assert.deepEqual(result.expected, { gross: 6000, orders: 60, profit: 2400 });
  assert.deepEqual([result.beforeFrom, result.beforeTo], ["2026-12-04", "2026-12-10"]);
  assert.equal(result.matchedDays, 3);
  assert.equal(result.enough, true);
});

test("ten days of promotion are compared with two full weeks", () => {
  const result = measurePromotion({ ...weekend, end_date: "2026-12-20" }, busyWeekends("2026-11-20", 31), [], "2026-12-25");
  assert.ok(result.status === "finished");
  assert.deepEqual([result.beforeFrom, result.beforeTo], ["2026-11-27", "2026-12-10"]);
  assert.equal(result.extraProfit, 0);
});

test("weekdays with no sales before the promotion use the average, and too many of them are not enough", () => {
  // Before: Monday to Thursday only (400 a day). The promotion runs Friday to Sunday.
  const rows = [...busyWeekends("2026-12-07", 4), ...busyWeekends("2026-12-11", 3)];
  const none = measurePromotion(weekend, rows, [], "2026-12-20");
  assert.ok(none.status === "finished");
  assert.equal(none.expected.profit, 1200);
  assert.equal(none.matchedDays, 0);
  assert.equal(none.enough, false, "four days before, but none of them a weekend");
  // Half of the days have their weekday before: Thursday and Friday of Thursday to Sunday.
  const half = measurePromotion({ ...weekend, start_date: "2026-12-10" },
    [...busyWeekends("2026-12-03", 2), ...busyWeekends("2026-12-10", 4)], [], "2026-12-20");
  assert.ok(half.status === "finished");
  assert.deepEqual([half.matchedDays, half.during.salesDays, half.enough], [2, 4, true]);
});

test("two apps on one day are one day", () => {
  const rows = [...sales("2026-12-04", 10), ...sales("2026-12-04", 10, 100, "lineman")];
  const result = measurePromotion(weekend, rows, [], "2026-12-20");
  assert.ok(result.status === "finished");
  assert.deepEqual([result.before.salesDays, result.during.salesDays, result.matchedDays], [7, 3, 3]);
  assert.equal(result.extraProfit, 0);
});

test("the same sales on the same weekdays are no loss, however the satang add up", () => {
  for (const [net, costs] of [[70, [30.04, 31.01, 32]], [79, [30.04, 31.05, 32]], [100, [30.01, 31.01, 32]]] as const) {
    const day = (iso: string, i: number) => ({
      channel: "grab", sale_date: iso, gross_amount: 100, net_received: net, food_cost: costs[i % 3], shop_discount: 0, order_count: 1,
    });
    const rows = [-7, -6, -5, 0, 1, 2].map((days, i) => day(shiftDays(weekend.start_date, days), i));
    const same = measurePromotion(weekend, rows, [], "2026-12-20");
    assert.ok(same.status === "finished");
    assert.equal(same.enough, true);
    assert.ok(Object.is(same.result, 0), `${same.result}: shown as "ไม่คุ้ม" when it is below zero`);
  }
});
