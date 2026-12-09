import assert from "node:assert/strict";
import test from "node:test";
import { buildPrepDemand, type SalesQuantity } from "./prep-demand.ts";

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
