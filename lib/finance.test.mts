import assert from "node:assert/strict";
import { test } from "node:test";
import {
  APP_CHANNELS,
  CHANNEL_LABELS,
  EXPENSE_CATEGORIES,
  SALES_CHANNELS,
  VAT_REGISTRATION_THRESHOLD,
  WALK_IN_CHANNEL,
  dayOfYear,
  isAppChannel,
  isMissingFeature,
  isMissingFinanceTable,
  breakEven,
  equalProfitPrices,
  profitByChannel,
  projectYearSales,
  suggestExpenseCategory,
  vatStatus,
} from "./finance.ts";
import { formatAuditValue } from "./audit.ts";
import { addDays, daysBetween, formatThaiDate, signedBaht } from "./format.ts";

test("vatStatus warns at 80% and flags 100%", () => {
  assert.equal(vatStatus(0).level, "ok");
  assert.equal(vatStatus(VAT_REGISTRATION_THRESHOLD * 0.79).level, "ok");
  assert.equal(vatStatus(VAT_REGISTRATION_THRESHOLD * 0.8).level, "near");
  assert.equal(vatStatus(VAT_REGISTRATION_THRESHOLD - 1).level, "near");
  assert.equal(vatStatus(VAT_REGISTRATION_THRESHOLD).level, "over");
  assert.equal(vatStatus(-500).ratio, 0);
});

test("dayOfYear counts from January 1st, including leap years", () => {
  assert.equal(dayOfYear("2026-01-01"), 1);
  assert.equal(dayOfYear("2026-12-31"), 365);
  assert.equal(dayOfYear("2028-12-31"), 366);
  assert.equal(dayOfYear("2026-03-01"), 60);
});

test("projectYearSales waits for 30 days of data, then extrapolates", () => {
  assert.equal(projectYearSales(100_000, "2026-01-15"), null);
  assert.equal(projectYearSales(0, "2026-06-30"), null);
  const projected = projectYearSales(300_000, "2026-03-01");
  assert.ok(projected !== null);
  assert.equal(Math.round(projected), Math.round((300_000 / 60) * 365));
});

test("isMissingFinanceTable recognises the missing-migration error codes only", () => {
  assert.equal(isMissingFinanceTable({ code: "42P01" }), true);
  assert.equal(isMissingFinanceTable({ code: "PGRST202" }), true);
  assert.equal(isMissingFinanceTable({ code: "42501" }), false);
  assert.equal(isMissingFinanceTable(null), false);
});

test("walk-in is a sales channel but not an app: it needs no GP and has no payouts", () => {
  assert.deepEqual([...SALES_CHANNELS], [...APP_CHANNELS, WALK_IN_CHANNEL]);
  assert.equal(isAppChannel("grab"), true);
  assert.equal(isAppChannel(WALK_IN_CHANNEL), false);
  assert.equal(isAppChannel("facebook"), false);
  for (const channel of SALES_CHANNELS) assert.ok(CHANNEL_LABELS[channel], `${channel} has a label`);
});

test("isMissingFeature also recognises a missing column, so pages survive an unrun migration", () => {
  assert.equal(isMissingFeature({ code: "42703" }), true); // undefined_column
  assert.equal(isMissingFeature({ code: "PGRST204" }), true);
  assert.equal(isMissingFeature({ code: "42P01" }), true);
  assert.equal(isMissingFeature({ code: "42501" }), false); // a permission problem is not "not installed"
  assert.equal(isMissingFeature(undefined), false);
});

test("date helpers work on calendar days without timezone drift", () => {
  assert.equal(addDays("2026-12-31", 1), "2027-01-01");
  assert.equal(addDays("2026-03-01", -1), "2026-02-28");
  assert.equal(daysBetween("2026-12-01", "2026-12-09"), 8);
  assert.equal(formatThaiDate("2026-12-08"), "8 ธ.ค. 2569");
  assert.equal(formatThaiDate("not a date"), "not a date");
});

test("signedBaht keeps the sign visible and treats tiny differences as zero", () => {
  assert.equal(signedBaht(12), "+฿12.00");
  assert.equal(signedBaht(-3.5), "−฿3.50");
  assert.equal(signedBaht(0.001), "฿0.00");
});

test("a shop that opened in July is projected from July", () => {
  assert.equal(projectYearSales(30 * 6000, "2026-07-30", "2026-07-01"), 184 * 6000);
  assert.equal(projectYearSales(29 * 6000, "2026-07-29", "2026-07-01"), null, "not in its first 30 days");
});

test("break-even spreads the bills over the days the shop was open", () => {
  // 22,000 baht of bills, open 22 of 30 days, 20 plates a day that leave 45 baht each: a loss of 100 baht a day.
  const result = breakEven({ expenses: 22_000, net: 22 * 20 * 75, foodCost: 22 * 20 * 30, plates: 440, salesDays: 22 });
  assert.equal(result.needed, 23);
  assert.equal(result.platesPerDay, 20);
  assert.equal(result.billsPerDay, 1000);
  assert.equal(breakEven({ expenses: 100, net: 10, foodCost: 20, plates: 1, salesDays: 1 }).needed, null);
  assert.equal(breakEven({ expenses: 100, net: 0, foodCost: 0, plates: 0, salesDays: 0 }).needed, null);
});

test("break-even of a shop that has just opened: a month of rent is not paid by a few days", () => {
  // Rent 10,000, 20 plates a day at 45 baht. Open for a whole month, 22 days of selling: 11 plates a day.
  const after = (salesDays: number, openDays: number, expenses = 10_000) =>
    breakEven({ expenses, net: salesDays * 20 * 75, foodCost: salesDays * 20 * 30, plates: salesDays * 20, salesDays, openDays });
  assert.equal(after(22, 30).needed, 11);
  assert.equal(after(8, 10).needed, 10, "ten days open: 24 days of selling a month, not 8");
  assert.equal(after(22, 30).enough, true);
  assert.equal(after(8, 10).enough, true);
  assert.equal(after(3, 3).enough, false, "three days say little about a month");
  // Two months of rent over 90 days: open for 40 of them, both rents were for days it was open.
  assert.equal(after(30, 40, 20_000).billsPerDay, 20_000 / 30);
});

test("the description of a bill points to its category", () => {
  const cases = {
    "ค่าไฟเดือน ธ.ค.": "utilities", "ทิชชู่ 6 ม้วน": "supplies", "น้ำยาล้างจาน": "supplies", "ค่าน้ำแข็ง": "supplies", "ค่าน้ำยาล้างจาน": "supplies", "ค่าน้ำยาถูพื้น": "supplies",
    "ค่าน้ำ": "utilities", "ค่าน้ำมัน": "transport", "ค่าน้ำมันรถ": "transport", "ค่าเน็ตไฟเบอร์": "utilities",
    "แก๊สถัง 15 กก.": "gas", "หมึกเติมตรายาง": "bags", "ต่ออายุโดเมน": "software", "LINE OA รายเดือน": "software",
    "ค่าส่งให้ลูกค้า": "transport", "น้ำมันรถ": "transport", "ซื้อของทดลองสูตรใหม่": "testing", "คืนเงินลูกค้า": "refund", "ซ่อมเตาแก๊ส": "equipment", "ค่าเช่าที่จอดรถ": "rent",
  };
  for (const [text, category] of Object.entries(cases)) assert.equal(suggestExpenseCategory(text), category, text);
  for (const text of ["ค่าไฟเบอร์", "ค่าน้ำมันพืช", "ค่าน้ำปลา", "ค่าน้ำตาล"]) assert.equal(suggestExpenseCategory(text), null, text);
  assert.equal(suggestExpenseCategory("ซื้อของ"), null, "no guess is better than a wrong one");
});

test("the change history shows every expense category by the same name as the expenses page", () => {
  for (const { value, label } of EXPENSE_CATEGORIES) assert.equal(formatAuditValue("category", value), label);
});

test("equal profit: the app with the higher GP gets the higher price", () => {
  // 100 baht at 20% leaves 40 after a cost of 40; at 35% the same dish needs 80 / 0.65 = 123.08.
  assert.deepEqual(equalProfitPrices(40, [{ price: 100, gp: 0.2 }, { price: 100, gp: 0.35 }]), [null, 124]);
  assert.deepEqual(equalProfitPrices(40, [{ price: 100, gp: 0.3 }, { price: 100, gp: 0.3 }]), [null, null]);
  assert.deepEqual(equalProfitPrices(40, [{ price: 100, gp: 0.2 }, { price: 100, gp: null }]), [null, null], "one known app has nothing to match");
  assert.deepEqual(equalProfitPrices(90, [{ price: 100, gp: 0.2 }, { price: 100, gp: 0.3 }]), [null, null], "a loss on every app");
  assert.deepEqual(equalProfitPrices(0, [{ price: 70, gp: 0 }, { price: 70, gp: 0.3 }]), [null, 100], "no rounding dust");
});

test("profit per channel uses the money that really came in", () => {
  const day = (channel: string, order_count: number, plates: number, net_received: number, food_cost: number) =>
    ({ channel, order_count, plates, net_received, food_cost, gross_amount: 100 * plates });
  const rows = profitByChannel([day("grab", 5, 10, 680, 400), day("grab", 5, 10, 680, 400), day("walk_in", 0, 2, 200, 80), day("lineman", 0, 0, 0, 0)]);
  assert.deepEqual(rows.map((row) => [row.channel, row.perPlate, row.perOrder]), [["walk_in", 60, null], ["grab", 28, 56]]);
  // The number of orders is optional on /sales: days without it must not raise the profit per order.
  const [grab] = profitByChannel([day("grab", 5, 10, 680, 400), day("grab", 0, 10, 680, 400)]);
  assert.deepEqual([grab.perPlate, grab.perOrder, grab.someDaysWithoutOrders], [28, 56, true]);
  assert.equal(rows[1].someDaysWithoutOrders, false);
  // A day with only the app's transfer has money but no plates: it must not raise the profit per plate.
  const [paidOnly] = profitByChannel([day("grab", 0, 7, 500, 200), day("grab", 0, 0, 400, 0)]);
  assert.deepEqual([Math.round(paidOnly.perPlate), paidOnly.profit, paidOnly.someDaysWithoutPlates], [43, 700, true]);
  assert.equal(grab.someDaysWithoutPlates, false);
});
