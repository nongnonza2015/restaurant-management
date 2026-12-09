import assert from "node:assert/strict";
import { test } from "node:test";
import {
  APP_CHANNELS,
  CHANNEL_LABELS,
  SALES_CHANNELS,
  VAT_REGISTRATION_THRESHOLD,
  WALK_IN_CHANNEL,
  dayOfYear,
  isAppChannel,
  isMissingFeature,
  isMissingFinanceTable,
  projectYearSales,
  vatStatus,
} from "./finance.ts";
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
