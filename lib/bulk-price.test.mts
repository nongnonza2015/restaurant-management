import assert from "node:assert/strict";
import test from "node:test";
import { currentTiers, nextCheaperTier, priceForQuantity, roundQty, type TierInput } from "./bulk-price.ts";

// Rows are newest first, as the page reads them.
const row = (id: string, source: string, perUnit: number, minQty = 0): TierInput<string> => ({ quote: id, source, perUnit, minQty });

test("keeps the newest price per source and minimum, smallest minimum first", () => {
  const tiers = currentTiers([
    row("makro-bulk-new", "makro", 78, 5),
    row("makro-normal-new", "makro", 89),
    row("makro-bulk-old", "makro", 75, 5),
    row("market", "market", 85),
    row("makro-normal-old", "makro", 80),
  ]);
  assert.deepEqual(tiers.map((list) => list.map((tier) => tier.quote)), [
    ["makro-normal-new", "makro-bulk-new"],
    ["market"],
  ]);
});

test("5000 g and 5 kg are the same minimum", () => {
  assert.equal(roundQty(5000 * 1 / 1000), 5);
  assert.equal(roundQty(0.1 + 0.2), 0.3);
  const [tiers] = currentTiers([row("a", "s", 79, 4.9999999999), row("b", "s", 70, 5)]);
  assert.equal(tiers.length, 1, "both rows land on the minimum 5, so the newer one wins");
  assert.equal(tiers[0].quote, "a");
});

test("no quantity entered: only prices without a minimum count", () => {
  const [tiers] = currentTiers([row("normal", "s", 89), row("bulk", "s", 79, 5)]);
  assert.equal(priceForQuantity(tiers, 0)?.quote, "normal");
  assert.equal(priceForQuantity(tiers, Number.NaN)?.quote, "normal");
});

test("the bulk price starts exactly at its minimum", () => {
  const [tiers] = currentTiers([row("normal", "s", 89), row("bulk5", "s", 79, 5), row("bulk20", "s", 75, 20)]);
  assert.equal(priceForQuantity(tiers, 4.999)?.quote, "normal");
  assert.equal(priceForQuantity(tiers, 5)?.quote, "bulk5");
  assert.equal(priceForQuantity(tiers, 19)?.quote, "bulk5");
  assert.equal(priceForQuantity(tiers, 20)?.quote, "bulk20");
  assert.equal(priceForQuantity(tiers, 100)?.quote, "bulk20");
});

test("a bulk price that is not cheaper is never chosen over a reached cheaper one", () => {
  const [tiers] = currentTiers([row("normal", "s", 70), row("bulk", "s", 79, 5)]);
  assert.equal(priceForQuantity(tiers, 10)?.quote, "normal");
  assert.equal(nextCheaperTier(tiers, 1), null);
});

test("a source that only sells in bulk has no price below its minimum", () => {
  const [tiers] = currentTiers([row("bulk", "s", 60, 10)]);
  assert.equal(priceForQuantity(tiers, 0), null);
  assert.equal(priceForQuantity(tiers, 9), null);
  assert.equal(priceForQuantity(tiers, 10)?.quote, "bulk");
  assert.equal(nextCheaperTier(tiers, 3)?.quote, "bulk", "the minimum is what to buy to get any price");
});

test("next cheaper tier tells how much more to buy", () => {
  const [tiers] = currentTiers([row("normal", "s", 89), row("bulk5", "s", 79, 5), row("bulk20", "s", 75, 20)]);
  assert.equal(nextCheaperTier(tiers, 0)?.quote, "bulk5");
  assert.equal(nextCheaperTier(tiers, 3)?.quote, "bulk5");
  assert.equal(nextCheaperTier(tiers, 5)?.quote, "bulk20");
  assert.equal(nextCheaperTier(tiers, 20), null);
});

test("prices that cannot be compared are skipped", () => {
  assert.deepEqual(currentTiers([row("zero", "s", 0), row("nan", "s", Number.NaN), row("inf", "s", Number.POSITIVE_INFINITY)]), []);
});
