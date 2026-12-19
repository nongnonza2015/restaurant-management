import assert from "node:assert/strict";
import test from "node:test";
import { autoLotDates, lotDates } from "./receipt-dates.ts";

const fresh = { shelf_life_days: 7 };
const received = "2026-12-19";

test("production defaults to receipt day and expiration is production plus the ingredient's days", () => {
  assert.deepEqual(lotDates(received, fresh, autoLotDates), {
    manufacture_date: received, expiry_date: "2026-12-26",
  });
  assert.equal(lotDates("2026-12-30", fresh, autoLotDates).expiry_date, "2027-01-06");
  assert.equal(lotDates("2028-02-22", fresh, autoLotDates).expiry_date, "2028-02-29");
  assert.equal(lotDates("2027-02-22", fresh, autoLotDates).expiry_date, "2027-03-01");
});

test("editing production recalculates only automatic expiry, and an override can be reset", () => {
  const draft = { manufacture_date: "2026-12-17", expiry_date: "2026-12-21" };
  assert.deepEqual(lotDates(received, fresh, draft), draft);
  assert.equal(lotDates(received, fresh, { ...draft, expiry_date: null }).expiry_date, "2026-12-24");
  assert.equal(lotDates(received, fresh, autoLotDates).expiry_date, "2026-12-26");
});

test("a cleared or incomplete date stays blank and is never silently replaced", () => {
  assert.deepEqual(lotDates(received, fresh, { ...autoLotDates, manufacture_date: "" }), {
    manufacture_date: "", expiry_date: "",
  });
  assert.equal(lotDates(received, fresh, { ...autoLotDates, expiry_date: "" }).expiry_date, "");
  const manual = { manufacture_date: "", expiry_date: "2026-12-28" };
  assert.deepEqual(lotDates(received, fresh, manual), manual);
});

test("food without usable shelf life needs a label date, packaging keeps its five-year fallback", () => {
  for (const days of [null, 0, -1, 0.5, 2147483647]) {
    assert.equal(lotDates(received, { shelf_life_days: days }, autoLotDates).expiry_date, "");
  }
  const packaging = { item_type: "packaging" as const, shelf_life_days: null };
  assert.equal(lotDates(received, packaging, autoLotDates).expiry_date, "2031-12-19");
  assert.equal(lotDates(received, { ...packaging, shelf_life_days: 30 }, autoLotDates).expiry_date, "2027-01-18");
});
