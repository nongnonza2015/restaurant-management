import assert from "node:assert/strict";
import test from "node:test";
import { addDays } from "./format.ts";
import { firstTrendDay, monthlySales, weekdayPeriods, weekdaySales, weekdaySummary, type SalesRow } from "./weekday-sales.ts";

/** One row a day from `from`, `days` long. */
const run = (from: string, days: number, gross: (weekday: number) => number = () => 1000): SalesRow[] =>
  Array.from({ length: days }, (_, i) => {
    const sale_date = addDays(from, i);
    return { sale_date, gross_amount: gross(new Date(`${sale_date}T00:00:00Z`).getUTCDay()) };
  });
const TO = "2026-12-20"; // a Sunday

test("both periods have four of every weekday", () => {
  assert.deepEqual(weekdayPeriods(TO), {
    current: { from: "2026-11-23", to: "2026-12-20" }, previous: { from: "2026-10-26", to: "2026-11-22" },
  });
  const days = weekdaySales(run("2026-10-01", 81), TO);
  assert.deepEqual(days.map((day) => day.label), ["จันทร์", "อังคาร", "พุธ", "พฤหัสบดี", "ศุกร์", "เสาร์", "อาทิตย์"]);
  for (const day of days) assert.deepEqual([day.current.days, day.previous.days], [4, 4], day.label);
});

test("three apps on one day are added up and divided by days, not by rows", () => {
  const rows = [...run("2026-11-23", 28), ...run("2026-11-23", 28), ...run("2026-11-23", 28)];
  const monday = weekdaySales(rows, TO)[0];
  assert.deepEqual(monday.current, { days: 4, average: 3000 }, "not 1,000");
  assert.deepEqual(monday.previous, { days: 0, average: null }, "no data is not 0 baht");
});

test("a day recorded with no orders counts as open, a day without a record does not", () => {
  const mondays = ["2026-11-23", "2026-11-30", "2026-12-07"]; // closed on 14 December
  const rows = mondays.map((sale_date, i) => ({ sale_date, gross_amount: i === 0 ? 0 : 900 }));
  assert.deepEqual(weekdaySales(rows, TO)[0].current, { days: 3, average: 600 });
});

test("one Monday is not enough to speak of Mondays", () => {
  const [monday, tuesday] = weekdaySales([{ sale_date: "2026-12-14", gross_amount: 5000 }], TO);
  assert.deepEqual(monday.current, { days: 1, average: null });
  assert.deepEqual(tuesday.current, { days: 0, average: null });
});

test("days outside the two periods (today too) are left out", () => {
  const rows = [{ sale_date: "2026-12-21", gross_amount: 9999 }, { sale_date: "2026-10-25", gross_amount: 9999 }];
  assert.ok(weekdaySales(rows, TO).every((day) => day.current.days === 0 && day.previous.days === 0));
});

test("the summary names the best and the quietest day, only when they differ and are known", () => {
  const friday = weekdaySummary(weekdaySales(run("2026-11-23", 28, (day) => (day === 5 ? 3000 : day === 1 ? 500 : 1000)), TO));
  assert.deepEqual([friday.kind, friday.best?.label, friday.quietest?.label], ["differs", "ศุกร์", "จันทร์"]);
  assert.equal(weekdaySummary(weekdaySales(run("2026-11-23", 28), TO)).kind, "even");
  assert.equal(weekdaySummary(weekdaySales(run("2026-12-14", 7), TO)).kind, "unknown", "one week: every weekday once");
});

test("months: average per open day, change from the month before, and the unfinished month", () => {
  const rows = [...run("2026-10-01", 31, () => 1000), ...run("2026-11-01", 30, () => 1500), ...run("2026-12-01", 20, () => 1200)];
  const months = monthlySales([...rows, ...rows], TO); // two apps
  assert.deepEqual(months.map((month) => [month.month, month.days, month.average, month.unfinished]), [
    ["2026-10-01", 31, 2000, false], ["2026-11-01", 30, 3000, false], ["2026-12-01", 20, 2400, true],
  ]);
  assert.deepEqual(months.map((month) => month.change === null ? null : Math.round(month.change * 100)), [null, 50, -20]);
});

test("a closed month is shown as such and nothing is compared with it", () => {
  const months = monthlySales([...run("2026-10-01", 31), ...run("2026-12-01", 20)], TO);
  assert.deepEqual(months.map((month) => [month.days, month.average, month.change]), [[31, 1000, null], [0, null, null], [20, 1000, null]]);
});

test("a month of only a few days is not compared", () => {
  const months = monthlySales([...run("2026-11-01", 30), ...run("2026-12-01", 3, () => 3000)], "2026-12-03");
  assert.equal(months[1].average, 3000);
  assert.equal(months[1].change, null);
});

test("at most six months are shown, the sixth still knows its change, and enough days are read", () => {
  const months = monthlySales(run("2026-01-01", 354), TO);
  assert.deepEqual([months.length, months[0].month, months[0].change], [6, "2026-07-01", 0]);
  assert.equal(firstTrendDay(TO), "2026-06-01");
  assert.equal(firstTrendDay("2027-01-31"), "2026-07-01");
  // The last day of a month finishes it.
  assert.equal(monthlySales(run("2026-11-01", 30), "2026-11-30")[0].unfinished, false);
  assert.deepEqual(monthlySales([], TO), []);
});
