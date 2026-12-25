import assert from "node:assert/strict";
import { test } from "node:test";
import { hasUnsaved, mergeUnsaved } from "./unsaved.ts";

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

test("after reading again, what was typed stays and everything else is as just read", () => {
  const typed = { ...day, note: "ฝนตก" };
  const latest = { lines: { a: { quantity: "5", price: "80" }, b: { quantity: "", price: "70" } }, orderCount: "4", note: "" };
  assert.deepEqual(mergeUnsaved(typed, day, latest), { ...latest, note: "ฝนตก" }, "5 boxes saved on another phone are not turned back into 3");
  const both = mergeUnsaved({ ...day, lines: { ...day.lines, b: { quantity: "2", price: "95" } } }, day, latest);
  assert.deepEqual(both.lines.b, { quantity: "2", price: "70" }, "typed boxes, at the price that is set now");
});

test("the same value changed in both places stays as typed", () => {
  assert.equal(mergeUnsaved({ ...day, orderCount: "9" }, day, { ...day, orderCount: "4" }).orderCount, "9");
  assert.equal(mergeUnsaved({ ...day, orderCount: "" }, day, { ...day, orderCount: "4" }).orderCount, "", "emptying a box is typing too");
});

test("rows that came or went elsewhere come and go, unless something was typed in them", () => {
  const { a, b } = day.lines;
  const typed = { ...day, lines: { a, b: { ...b, quantity: "7" } } };
  const merged = mergeUnsaved<{ lines: Record<string, unknown> }>(typed, day, { ...day, lines: { c: { quantity: "", price: "60" } } });
  assert.deepEqual(merged.lines, { b: { quantity: "7", price: "95" }, c: { quantity: "", price: "60" } });
});

test("the rows of a list are merged one by one", () => {
  const [rice, oil, egg, salt] = [["rice", "100"], ["oil", "5"], ["egg", "1"], ["salt", "2"]].map(([id, qty]) => ({ key: id, id, qty }));
  const loaded = { name: "ผัด", items: [rice, oil, egg] };
  const latest = { name: "ผัดใหม่", items: [{ ...rice, qty: "200" }, oil, salt] }; // elsewhere: more rice, no egg, salt added
  const typed = [rice, { ...oil, qty: "8" }, egg, { key: "row-1", id: "pork", qty: "80" }];
  assert.deepEqual(mergeUnsaved({ ...loaded, items: typed }, loaded, latest), {
    name: "ผัดใหม่", items: [{ ...rice, qty: "200" }, { ...oil, qty: "8" }, { key: "row-1", id: "pork", qty: "80" }, salt],
  });
  assert.deepEqual(mergeUnsaved({ ...loaded, items: [oil, egg] }, loaded, latest).items, [oil, salt], "a row removed here stays away");
  assert.deepEqual(mergeUnsaved({ ...loaded, items: [rice, oil, { ...egg, qty: "3" }] }, loaded, latest).items.at(2), { ...egg, qty: "3" },
    "a row that was typed in stays, also when it was removed elsewhere");
});

test("a row is one value: a new ingredient does not take over the amount of the old one", () => {
  const loaded = [{ key: "rice", id: "rice", qty: "100" }];
  const typed = [{ key: "rice", id: "noodles", qty: "100" }];
  assert.deepEqual(mergeUnsaved(typed, loaded, [{ key: "rice", id: "rice", qty: "200" }]), typed);
});
