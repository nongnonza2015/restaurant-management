import assert from "node:assert/strict";
import test from "node:test";
import { expiryLabel, expiryState } from "./expiry.ts";

test("a lot is good up to and including its expiry date", () => {
  const today = "2026-12-23";
  assert.deepEqual(["2026-12-22", "2026-12-23", "2026-12-24", "2026-12-30", "2026-12-31"].map((day) => [expiryState(day, today), expiryLabel(day, today)]), [
    ["expired", "หมดอายุแล้ว"], ["near", "หมดอายุวันนี้"], ["near", "เหลือ 1 วัน"], ["near", "เหลือ 7 วัน"], ["ok", "ปกติ"],
  ]);
  assert.equal(expiryState("2027-01-01", "2026-12-31"), "near", "across a year");
});
