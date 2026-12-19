import assert from "node:assert/strict";
import test from "node:test";
import { autoLotDates, editLotDates, lotDates, lotDateView, parseShelfDays, type LotDateDraft } from "./receipt-dates.ts";

const fresh = { shelf_life_days: 7 };
const unset = { shelf_life_days: null };
const received = "2026-12-19";

function edit(draft: LotDateDraft, ...steps: Array<[keyof LotDateDraft, string]>) {
  return steps.reduce((next, [field, value]) => editLotDates(next, field, value), draft);
}

test("production defaults to receipt day and expiration is production plus the ingredient's days", () => {
  assert.deepEqual(lotDates(received, fresh, autoLotDates), {
    manufacture_date: received, expiry_date: "2026-12-26",
  });
  assert.equal(lotDates("2026-12-30", fresh, autoLotDates).expiry_date, "2027-01-06");
  assert.equal(lotDates("2028-02-22", fresh, autoLotDates).expiry_date, "2028-02-29");
  assert.equal(lotDates("2027-02-22", fresh, autoLotDates).expiry_date, "2027-03-01");
});

test("editing production recalculates only automatic expiry, and an override can be reset", () => {
  const draft = { ...autoLotDates, manufacture_date: "2026-12-17", expiry_date: "2026-12-21" };
  assert.deepEqual(lotDates(received, fresh, draft), { manufacture_date: "2026-12-17", expiry_date: "2026-12-21" });
  assert.equal(lotDates(received, fresh, { ...draft, expiry_date: null }).expiry_date, "2026-12-24");
  assert.equal(lotDates(received, fresh, autoLotDates).expiry_date, "2026-12-26");
});

test("a cleared or incomplete date stays blank and is never silently replaced", () => {
  assert.deepEqual(lotDates(received, fresh, { ...autoLotDates, manufacture_date: "" }), {
    manufacture_date: "", expiry_date: "",
  });
  assert.equal(lotDates(received, fresh, { ...autoLotDates, expiry_date: "" }).expiry_date, "");
  const manual = { ...autoLotDates, manufacture_date: "", expiry_date: "2026-12-28" };
  assert.deepEqual(lotDates(received, fresh, manual), { manufacture_date: "", expiry_date: "2026-12-28" });
});

test("food without usable shelf life needs a label date, packaging keeps its five-year fallback", () => {
  for (const days of [null, 0, -1, 0.5, 2147483647]) {
    assert.equal(lotDates(received, { shelf_life_days: days }, autoLotDates).expiry_date, "");
  }
  const packaging = { item_type: "packaging" as const, shelf_life_days: null };
  assert.equal(lotDates(received, packaging, autoLotDates).expiry_date, "2031-12-19");
  assert.equal(lotDates(received, { ...packaging, shelf_life_days: 30 }, autoLotDates).expiry_date, "2027-01-18");
  // An emptied shelf-life box is the same as none; a typed one replaces the fallback.
  assert.equal(lotDates(received, packaging, edit(autoLotDates, ["shelf_days", " "])).expiry_date, "2031-12-19");
  assert.equal(lotDates(received, packaging, edit(autoLotDates, ["shelf_days", "365"])).expiry_date, "2027-12-19");
  assert.equal(lotDates(received, packaging, edit(autoLotDates, ["shelf_days", "abc"])).expiry_date, "");
});

test("shelf life accepts whole days 0 to 3650 in Arabic or Thai digits", () => {
  assert.equal(parseShelfDays("14"), 14);
  assert.equal(parseShelfDays(" ๑๔ "), 14);
  assert.equal(parseShelfDays("0"), 0);
  assert.equal(parseShelfDays("3650"), 3650);
  for (const bad of ["", " ", "3651", "-1", "1.5", "7 วัน", "1e3", "๑๔.๕"]) {
    assert.ok(Number.isNaN(parseShelfDays(bad)), bad);
  }
});

test("typing a shelf life fills the expiry, and the manufacture date then moves it", () => {
  // The owner's case: the ingredient has no default yet, so the expiry started blank.
  let draft = edit(autoLotDates, ["shelf_days", "3"]);
  assert.equal(lotDates(received, unset, draft).expiry_date, "2026-12-22");
  draft = edit(draft, ["manufacture_date", "2026-12-18"]);
  assert.deepEqual(lotDates(received, unset, draft), { manufacture_date: "2026-12-18", expiry_date: "2026-12-21" });
  // A typed shelf life wins over the ingredient's default, 0 days expires the day it was made.
  assert.equal(lotDates(received, fresh, edit(autoLotDates, ["shelf_days", "10"])).expiry_date, "2026-12-29");
  assert.equal(lotDates(received, fresh, edit(autoLotDates, ["shelf_days", "0"])).expiry_date, received);
});

test("a typed expiry shows its shelf life and stays put when the manufacture date changes", () => {
  let draft = edit(autoLotDates, ["expiry_date", "2027-01-02"]);
  let view = lotDateView(received, fresh, draft);
  assert.equal(view.basis, "label");
  assert.equal(view.daysText, "14");
  // Label read in the other order: expiry first, then the manufacture date.
  draft = edit(draft, ["manufacture_date", "2026-12-12"]);
  view = lotDateView(received, fresh, draft);
  assert.equal(view.expiry_date, "2027-01-02");
  assert.equal(view.daysText, "21");
  // Typing a shelf life afterwards moves the expiry again.
  draft = edit(draft, ["shelf_days", "5"]);
  assert.deepEqual(lotDates(received, fresh, draft), { manufacture_date: "2026-12-12", expiry_date: "2026-12-17" });
  assert.equal(lotDateView(received, fresh, draft).basis, "days");
});

test("the shelf-life box never refills while it is being typed", () => {
  let draft = edit(autoLotDates, ["shelf_days", ""]);
  let view = lotDateView(received, fresh, draft);
  assert.equal(view.daysText, "");
  assert.equal(view.expiry_date, "");
  assert.equal(view.daysInvalid, false);
  draft = edit(draft, ["shelf_days", "1"], ["shelf_days", "12"]);
  view = lotDateView(received, fresh, draft);
  assert.equal(view.daysText, "12");
  assert.equal(view.expiry_date, "2026-12-31");
  view = lotDateView(received, fresh, edit(draft, ["shelf_days", "12a"]));
  assert.equal(view.daysText, "12a");
  assert.equal(view.daysInvalid, true);
  assert.equal(view.expiry_date, "");
});

test("the view explains where the expiry comes from and when it cannot be right", () => {
  assert.equal(lotDateView(received, fresh, autoLotDates).basis, "days");
  assert.equal(lotDateView(received, fresh, autoLotDates).daysText, "7");
  assert.equal(lotDateView(received, fresh, autoLotDates).edited, false);
  assert.equal(lotDateView(received, unset, autoLotDates).basis, "none");
  assert.equal(lotDateView(received, unset, autoLotDates).daysText, "");
  assert.equal(lotDateView(received, { item_type: "packaging", shelf_life_days: null }, autoLotDates).basis, "packaging");
  // An unknown manufacture date leaves the shelf life unknown and the label expiry required.
  const unknown = lotDateView(received, fresh, edit(autoLotDates, ["manufacture_date", ""]));
  assert.equal(unknown.basis, "none");
  assert.equal(unknown.edited, true);
  const labelOnly = lotDateView(received, fresh, edit(autoLotDates, ["manufacture_date", ""], ["expiry_date", "2027-01-02"]));
  assert.equal(labelOnly.daysText, "");
  assert.equal(labelOnly.basis, "label");
  // An expiry before the manufacture date is flagged and shows no shelf life.
  const backwards = lotDateView(received, fresh, edit(autoLotDates, ["expiry_date", "2026-12-18"]));
  assert.equal(backwards.expiryBeforeManufacture, true);
  assert.equal(backwards.daysText, "");
  assert.equal(lotDateView(received, fresh, autoLotDates).expiryBeforeManufacture, false);
});
