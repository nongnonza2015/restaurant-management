// Bulk prices in the price-compare folders (/price-compare): a quote may hold only when the shop buys at
// least a minimum amount in one go, e.g. "chicken breast 89 ฿/kg, 79 ฿/kg from 5 kg". Plain logic, unit tested
// in bulk-price.test.mts. Quantities here are in the comparison unit of the folder (kg, litre or piece).

/** One recorded price, already converted: price per comparison unit and the minimum to buy (0 = no minimum). */
export type TierInput<Q> = { quote: Q; source: string; perUnit: number; minQty: number };
export type Tier<Q> = { quote: Q; perUnit: number; minQty: number };

const EPSILON = 1e-9;

/** Keeps three decimals, so 5000 g and 5 kg give the same minimum (5) instead of 4.999999999. */
export function roundQty(value: number) {
  return Math.round(value * 1000) / 1000;
}

/**
 * The current price list of every source: for each minimum, the newest price recorded.
 * `rows` must be newest first (the page reads them that way). Each list is sorted by minimum, smallest first.
 */
export function currentTiers<Q>(rows: TierInput<Q>[]): Tier<Q>[][] {
  const bySource = new Map<string, Map<number, Tier<Q>>>();
  for (const row of rows) {
    if (!Number.isFinite(row.perUnit) || row.perUnit <= 0) continue;
    const minQty = Number.isFinite(row.minQty) && row.minQty > 0 ? roundQty(row.minQty) : 0;
    let tiers = bySource.get(row.source);
    if (!tiers) bySource.set(row.source, (tiers = new Map()));
    if (!tiers.has(minQty)) tiers.set(minQty, { quote: row.quote, perUnit: row.perUnit, minQty });
  }
  return [...bySource.values()].map((tiers) => [...tiers.values()].sort((a, b) => a.minQty - b.minQty));
}

/**
 * The price a source charges for `quantity`: the cheapest tier whose minimum is reached.
 * A quantity of 0 (nothing entered) only reaches the tiers without a minimum. Null when no tier is reached.
 */
export function priceForQuantity<Q>(tiers: Tier<Q>[], quantity: number): Tier<Q> | null {
  const planned = Number.isFinite(quantity) && quantity > 0 ? quantity : 0;
  let best: Tier<Q> | null = null;
  for (const tier of tiers) {
    if (tier.minQty > planned + EPSILON) continue;
    if (!best || tier.perUnit < best.perUnit) best = tier;
  }
  return best;
}

/** The nearest tier not reached yet that is cheaper than what `quantity` pays now, or null. */
export function nextCheaperTier<Q>(tiers: Tier<Q>[], quantity: number): Tier<Q> | null {
  const planned = Number.isFinite(quantity) && quantity > 0 ? quantity : 0;
  const current = priceForQuantity(tiers, planned);
  let next: Tier<Q> | null = null;
  for (const tier of tiers) {
    if (tier.minQty <= planned + EPSILON) continue;
    if (current && tier.perUnit >= current.perUnit) continue;
    if (!next || tier.minQty < next.minQty || (tier.minQty === next.minQty && tier.perUnit < next.perUnit)) next = tier;
  }
  return next;
}
