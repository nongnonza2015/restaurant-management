import assert from "node:assert/strict";
import test from "node:test";
import { buyQuantity, isLostReply, newOrderPath, readNeeds, startingPurchaseUnit, typedNumber } from "./purchase.ts";

const g = { code: "g", factor: 1 }, kg = { code: "kg", factor: 1000 }, pcs = { code: "pcs", factor: 1 }, tray = { code: "tray", factor: 30 };

test("a line keeps its unit when the new ingredient is sold in it, else starts with kilograms", () => {
  assert.equal(startingPurchaseUnit([g, kg], ""), "kg");
  assert.equal(startingPurchaseUnit([g, kg], "g"), "g");
  assert.equal(startingPurchaseUnit([g, kg], "kg"), "kg");
  assert.equal(startingPurchaseUnit([pcs, tray], "kg"), "pcs", "never a tray of 30 by itself");
  assert.equal(startingPurchaseUnit([g], "kg"), "g");
  assert.equal(startingPurchaseUnit([], "kg"), "");
});

test("an empty price is not a price of zero", () => {
  assert.ok(Number.isNaN(typedNumber("")));
  assert.ok(Number.isNaN(typedNumber("  ")));
  assert.equal(typedNumber("0"), 0);
  assert.equal(typedNumber("12.5"), 12.5);
});

test("what is short travels to the new order page in its address", () => {
  const chicken = "c4cc4f0c-7552-4df2-8dc6-73c422654a93", egg = "ea1bc67d-0196-4d4f-9d11-2ce57dd33263";
  const path = newOrderPath([{ ingredientId: chicken, qty: 1240.5004 }, { ingredientId: egg, qty: 12 }, { ingredientId: egg, qty: 0 }]);
  assert.equal(path, `/purchase-orders/new?need=${chicken}:1240.5,${egg}:12`);
  assert.deepEqual(readNeeds(path.slice(path.indexOf("?"))), [{ ingredientId: chicken, qty: 1240.5 }, { ingredientId: egg, qty: 12 }]);
  assert.equal(newOrderPath([]), "/purchase-orders/new");
  assert.deepEqual(readNeeds(""), []);
  assert.deepEqual(readNeeds("?need=<script>:1,abc:5,,:"), []);
  assert.deepEqual(readNeeds(`?need=${chicken}:-5,${chicken}:1e9,${egg}:3`), [{ ingredientId: egg, qty: 3 }]);
  assert.equal(readNeeds(`?need=${Array.from({ length: 40 }, (_, i) => `${chicken.slice(0, -2)}${String(i + 10)}:1`).join(",")}`).length, 30);
});

test("amounts to buy are rounded up to what a shop sells", () => {
  assert.equal(buyQuantity(1240, 1000), 1.3);
  assert.equal(buyQuantity(1200, 1000), 1.2, "no extra step for a round amount");
  assert.equal(buyQuantity(30, 1000), 0.1);
  assert.equal(buyQuantity(7.2, 1), 8, "eggs come whole");
  assert.equal(buyQuantity(31, 30), 2, "two trays of 30");
  assert.equal(buyQuantity(0, 1000), 0);
  assert.equal(buyQuantity(5, 0), 0);
});

test("a lost reply is told apart from an answer of the database", () => {
  assert.equal(isLostReply({ message: "TypeError: Failed to fetch", code: "" }), true);
  assert.equal(isLostReply({ message: "TypeError: NetworkError when attempting to fetch resource." }), true);
  assert.equal(isLostReply({ message: "Load failed" }), true, "Safari");
  assert.equal(isLostReply({ message: "Supplier not found", code: "P0001" }), false);
});
