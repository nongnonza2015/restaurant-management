import assert from "node:assert/strict";
import test from "node:test";
import { arrivals, buildPrepDemand, type SalesQuantity, menusOnSale, stillToBuy } from "./prep-demand.ts";

// 2026-12-14 is a Monday; 2026-12-07 and 2026-11-30 are Mondays too.
const row = (sale_date: string, recipe_id: string, quantity: number, recipe_name = recipe_id): SalesQuantity =>
  ({ sale_date, recipe_id, recipe_name, quantity });

test("no sales gives an empty plan", () => {
  assert.deepEqual(buildPrepDemand([], "2026-12-14"), { basis: "none", days: 0, menus: [] });
});

test("uses the same weekday when there are at least two such days", () => {
  const rows = [
    row("2026-11-30", "a", 10), row("2026-12-07", "a", 20),   // Mondays
    row("2026-12-08", "a", 100), row("2026-12-09", "a", 100), // other days must be ignored
  ];
  const result = buildPrepDemand(rows, "2026-12-14");
  assert.equal(result.basis, "weekday");
  assert.equal(result.days, 2);
  assert.equal(result.menus[0].average, 15);
  assert.equal(result.menus[0].plan, 15);
  assert.equal(result.menus[0].most, 20);
});

test("falls back to every sales day when the weekday has fewer than two samples", () => {
  const rows = [row("2026-12-07", "a", 10), row("2026-12-08", "a", 20), row("2026-12-09", "a", 30)];
  const result = buildPrepDemand(rows, "2026-12-14");
  assert.equal(result.basis, "all");
  assert.equal(result.days, 3);
  assert.equal(result.menus[0].average, 20);
});

test("a menu missing on some days counts as zero for them, and the plan rounds up", () => {
  const rows = [row("2026-11-30", "a", 5), row("2026-12-07", "a", 4), row("2026-12-07", "b", 3)];
  const result = buildPrepDemand(rows, "2026-12-14");
  const b = result.menus.find((m) => m.recipeId === "b")!;
  assert.equal(b.average, 1.5);
  assert.equal(b.plan, 2);
  assert.equal(b.most, 3);
  assert.equal(result.menus[0].recipeId, "a"); // sorted by average, highest first
});

test("quantities of the same menu on one day are added up and the newest name wins", () => {
  const rows = [
    row("2026-11-30", "a", 2, "Old name"), row("2026-12-07", "a", 3, "New name"), row("2026-12-07", "a", 1, "New name"),
  ];
  const result = buildPrepDemand(rows, "2026-12-14");
  assert.equal(result.menus[0].name, "New name");
  assert.equal(result.menus[0].most, 4);
});

test("a menu that is switched off is not prepared, and is named", () => {
  const menu = (recipeId: string) => ({ recipeId, name: recipeId, average: 1, plan: 1, most: 1 });
  const result = menusOnSale([menu("shrimp"), menu("rice")], new Set(["rice"]));
  assert.deepEqual(result.menus.map((item) => item.recipeId), ["rice"]);
  assert.deepEqual(result.stopped, ["shrimp"]);
});

test("what is in stock or on its way is not bought again", () => {
  assert.equal(stillToBuy({ qty: 1000, have: 300, onOrder: 500 }), 200);
  assert.equal(stillToBuy({ qty: 1000, have: 300, onOrder: 5000 }), 0);
  assert.equal(stillToBuy({ qty: 0.3, have: 0.1, onOrder: 0.2 }), 0, "no rounding dust");
});

test("an order that arrives after the planned day does not hide what is missing for it", () => {
  const line = (quantity: number, expected: string | null, ingredientId = "coriander") => ({ ingredientId, quantity, expected });
  const coming = arrivals([line(100, "2026-12-31"), line(50, "2027-01-02"), line(4, "2026-12-24"), line(3, null), line(0, "2026-12-30", "rice")], "2026-12-24");
  assert.deepEqual(coming.get("coriander"), { onOrder: 7, later: { quantity: 150, on: "2026-12-31" } });
  assert.deepEqual(coming.get("rice"), undefined, "nothing left to arrive");
  assert.equal(stillToBuy({ qty: 10, have: 1.2, onOrder: arrivals([line(100, "2026-12-31")], "2026-12-24").get("coriander")!.onOrder }), 8.8);
});
