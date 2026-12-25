import assert from "node:assert/strict";
import { test } from "node:test";
import { hasUnsaved } from "./unsaved.ts";

const day = { lines: { a: { quantity: "3", price: "80" }, b: { quantity: "", price: "95" } }, orderCount: "2", note: "" };

test("a form as it was loaded has nothing unsaved", () => {
  assert.equal(hasUnsaved(structuredClone(day), day), false);
});

test("a changed amount, price or note is unsaved", () => {
  assert.equal(hasUnsaved({ ...day, lines: { ...day.lines, b: { quantity: "17", price: "95" } } }, day), true);
  assert.equal(hasUnsaved({ ...day, lines: { ...day.lines, a: { quantity: "3", price: "81" } } }, day), true);
  assert.equal(hasUnsaved({ ...day, note: "ฝนตก" }, day), true);
});

test("clearing a saved amount is unsaved too", () => {
  assert.equal(hasUnsaved({ ...day, lines: { ...day.lines, a: { quantity: "", price: "80" } } }, day), true);
});

test("typing and deleting again leaves nothing unsaved", () => {
  assert.equal(hasUnsaved({ gp: { grab: "" }, prices: { "grab:a": "" } }, { gp: {}, prices: {} }), false);
  assert.equal(hasUnsaved({ note: "" }, { note: null }), false);
});

test("0 and false are values, not empty", () => {
  assert.equal(hasUnsaved({ gp: "0" }, { gp: "" }), true);
  assert.equal(hasUnsaved({ gp: 0 }, {}), true);
  assert.equal(hasUnsaved({ isActive: false }, { isActive: true }), true);
  assert.equal(hasUnsaved({ isActive: false }, {}), true);
});

test("the order of names and the key of a row do not count", () => {
  assert.equal(hasUnsaved({ b: "2", a: "1" }, { a: "1", b: "2" }), false);
  assert.equal(hasUnsaved([{ key: "row-9", id: "x", qty: "5" }], [{ key: "row-1", id: "x", qty: "5" }]), false);
});

test("an added, removed or moved row is unsaved", () => {
  const rows = [{ id: "x", qty: "5" }, { id: "y", qty: "6" }];
  assert.equal(hasUnsaved([...rows, { id: "z", qty: "" }], rows), true);
  assert.equal(hasUnsaved(rows.slice(1), rows), true);
  assert.equal(hasUnsaved([rows[1], rows[0]], rows), true);
  assert.equal(hasUnsaved([...rows, { key: "row-3", id: "", qty: "" }], rows), false);
});
