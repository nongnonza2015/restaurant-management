import assert from "node:assert/strict";
import test from "node:test";
import {
  comparisonPerPurchaseUnit, currentTiers, nextCheaperTier, priceForQuantity, purchaseUnitPrice, quoteMinQty, quotePerUnit, roundQty, sourceKey, supplierTiers, type TierInput,
} from "./bulk-price.ts";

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

test("price per kg includes discount and delivery, whatever unit the pack was recorded in", () => {
  const kg = { dimension: "mass", factor_to_base: 1000 };
  const g = { dimension: "mass", factor_to_base: 1 };
  assert.equal(quotePerUnit({ price: 189, pack_qty: 2 }, kg)?.value, 94.5);
  assert.equal(quotePerUnit({ price: 100, pack_qty: 500, discount_amount: 10, shipping_amount: 5 }, g)?.value, 190);
  assert.equal(quotePerUnit({ price: 100, pack_qty: 1 }, undefined), null);
  assert.equal(quotePerUnit({ price: 100, pack_qty: 0 }, kg), null);
  assert.equal(quotePerUnit({ price: 100, pack_qty: 1 }, { dimension: "other", factor_to_base: 1 }), null);
});

test("a minimum recorded in grams becomes kilograms", () => {
  const g = { dimension: "mass", factor_to_base: 1 };
  assert.equal(quoteMinQty({ min_order_qty: 5000 }, g), 5);
  assert.equal(quoteMinQty({ min_order_qty: null }, g), 0);
  assert.equal(quoteMinQty({ min_order_qty: 5 }, undefined), 0);
  assert.equal(sourceKey("  Makro Bangna "), "makro bangna");
});

test("a purchase order line gets the bulk price once it reaches the minimum", () => {
  const [tiers] = currentTiers([row("normal", "s", 89), row("bulk5", "s", 79, 5)]);
  // Bought in kg (1 kg = 1 comparison unit).
  assert.deepEqual(
    { ...purchaseUnitPrice(tiers, 3, 1), tier: purchaseUnitPrice(tiers, 3, 1).tier?.quote, next: purchaseUnitPrice(tiers, 3, 1).next?.quote },
    { tier: "normal", next: "bulk5", comparisonQty: 3, unitPrice: 89, total: 267 },
  );
  assert.equal(purchaseUnitPrice(tiers, 5, 1).unitPrice, 79);
  assert.equal(purchaseUnitPrice(tiers, 5, 1).next, null);
  // Bought in grams: 5000 g reaches the 5 kg tier, priced per gram with 4 decimals.
  assert.equal(purchaseUnitPrice(tiers, 4999, 0.001).unitPrice, 0.089);
  assert.equal(purchaseUnitPrice(tiers, 5000, 0.001).unitPrice, 0.079);
  // A 2 kg bag as the purchase unit: 3 bags = 6 kg.
  assert.equal(purchaseUnitPrice(tiers, 3, 2).unitPrice, 158);
});

test("a purchase order line below a bulk-only minimum gets no price, only the minimum to reach", () => {
  const [tiers] = currentTiers([row("bulk10", "s", 60, 10)]);
  const result = purchaseUnitPrice(tiers, 4, 1);
  assert.equal(result.unitPrice, null);
  assert.equal(result.next?.minQty, 10);
  assert.equal(purchaseUnitPrice(tiers, 4, Number.NaN).unitPrice, null);
  assert.equal(purchaseUnitPrice(tiers, Number.NaN, 1).unitPrice, null);
});

test("a received line costs the bulk price times its quantity, rounded to satang", () => {
  const [tiers] = currentTiers([row("normal", "s", 89), row("bulk5", "s", 79, 5)]);
  assert.equal(purchaseUnitPrice(tiers, 4.999, 1).total, 444.91);
  assert.equal(purchaseUnitPrice(tiers, 5, 1).total, 395);
  // Received in grams: the total must not carry the rounding of the 4-decimal price per gram.
  const [odd] = currentTiers([row("odd", "s", 79.55)]);
  assert.equal(purchaseUnitPrice(odd, 5000, 0.001).total, 397.75);
  // Nothing typed yet: the normal price is known, the cost is not.
  assert.equal(purchaseUnitPrice(tiers, 0, 1).total, null);
  assert.equal(purchaseUnitPrice(tiers, 0, 1).tier?.quote, "normal");
});

test("two lots of one ingredient reach the bulk minimum together", () => {
  const [tiers] = currentTiers([row("normal", "s", 89), row("bulk5", "s", 79, 5)]);
  assert.equal(purchaseUnitPrice(tiers, 3, 1).total, 267);
  assert.equal(purchaseUnitPrice(tiers, 3, 1, 6).total, 237);
  assert.equal(purchaseUnitPrice(tiers, 3, 1, 4).next?.quote, "bulk5");
  assert.equal(purchaseUnitPrice(tiers, 3, 1, 4).comparisonQty, 4);
});

test("a supplier's price list comes from linked folders with the same source name and kind of unit", () => {
  const units: Record<string, { dimension: string; factor_to_base: number }> = {
    g: { dimension: "mass", factor_to_base: 1 }, kg: { dimension: "mass", factor_to_base: 1000 },
    pcs: { dimension: "count", factor_to_base: 1 },
  };
  const quote = (id: string, folder_id: string, source_name: string, price: number, unit_code = "kg", min_order_qty: number | null = null) =>
    ({ id, folder_id, source_name, price, pack_qty: 1, unit_code, min_order_qty });
  const lists = supplierTiers("Makro", [
    quote("bulk", "f1", " makro ", 79, "kg", 5),
    quote("normal", "f1", "Makro", 89),
    quote("other-shop", "f1", "ตลาด", 60),
    quote("pieces", "f1", "Makro", 10, "pcs"),
    quote("unlinked", "f2", "Makro", 50),
  ], { f1: "chicken" }, () => units.g, (code) => units[code]);
  assert.deepEqual([...lists.keys()], ["chicken"]);
  assert.deepEqual(lists.get("chicken")?.map((tier) => tier.quote.id), ["normal", "bulk"]);
  assert.equal(supplierTiers("", [quote("a", "f1", "Makro", 1)], { f1: "x" }, () => units.g, (code) => units[code]).size, 0);
});

test("a purchase unit is converted through the ingredient's stock unit", () => {
  const g = { dimension: "mass", factor_to_base: 1 };
  assert.equal(comparisonPerPurchaseUnit(g, 1), 0.001);
  assert.equal(comparisonPerPurchaseUnit(g, 2000), 2);
  assert.equal(comparisonPerPurchaseUnit(g, undefined), null);
  assert.equal(comparisonPerPurchaseUnit(undefined, 1), null);
});
