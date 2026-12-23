import assert from "node:assert/strict";
import test from "node:test";
import { findPriceRises, menusHit, type PurchaseLot } from "./price-rise.ts";

const lot = (received_on: string, unitCost: number, quantity = 1000, ingredient_id = "chicken"): PurchaseLot => ({ ingredient_id, received_on, quantity, unitCost });
const TODAY = "2026-12-23";

test("a purchase more than 10% above the 30 days before it is reported", () => {
  const [rise] = findPriceRises([lot("2026-12-01", 0.1), lot("2026-12-10", 0.1), lot("2026-12-22", 0.12)], TODAY);
  assert.equal(rise.comparedWith, "average");
  assert.ok(Math.abs(rise.rise - 0.2) < 1e-9);
  assert.deepEqual(findPriceRises([lot("2026-12-10", 0.1), lot("2026-12-22", 0.11)], TODAY), [], "exactly 10% is not above 10%");
  assert.deepEqual(findPriceRises([lot("2026-12-10", 0.12), lot("2026-12-22", 0.1)], TODAY), [], "cheaper");
});

test("large purchases weigh more, and purchases older than 30 days are left out of the average", () => {
  const [rise] = findPriceRises([lot("2026-11-01", 0.01), lot("2026-12-05", 0.1, 3000), lot("2026-12-10", 0.2, 1000), lot("2026-12-22", 0.2)], TODAY);
  assert.ok(Math.abs(rise.usual - 0.125) < 1e-9);
});

test("without a purchase in those 30 days the one before is used", () => {
  const [rise] = findPriceRises([lot("2026-10-20", 0.1), lot("2026-12-22", 0.15)], TODAY);
  assert.equal(rise.comparedWith, "previous");
  assert.equal(rise.usual, 0.1);
});

test("no news: first purchase, free lots, or a rise from more than 30 days ago", () => {
  assert.deepEqual(findPriceRises([lot("2026-12-22", 0.2)], TODAY), []);
  assert.deepEqual(findPriceRises([lot("2026-12-10", 0), lot("2026-12-22", 0.2)], TODAY), []);
  assert.deepEqual(findPriceRises([lot("2026-10-20", 0.1), lot("2026-11-01", 0.2)], TODAY), []);
});

test("menus that use the ingredient lose the extra cost of one serving", () => {
  const menus = [
    { recipeId: "a", name: "A", perServing: new Map([["chicken", 100]]) },
    { recipeId: "b", name: "B", perServing: new Map([["chicken", 200]]) },
    { recipeId: "c", name: "C", perServing: new Map([["pork", 200]]) },
  ];
  const hit = menusHit({ ingredientId: "chicken", latest: 0.12, usual: 0.1 }, menus);
  assert.deepEqual(hit.map((menu) => [menu.recipeId, Math.round(menu.lost * 100) / 100]), [["b", 4], ["a", 2]]);
});
