// Prices recorded in the price-compare folders (/price-compare) and what they mean for a purchase.
// A quote may hold only when the shop buys at least a minimum amount in one go, e.g. "chicken breast 89 ฿/kg,
// 79 ฿/kg from 5 kg", or only for a while (a supplier promotion: "69 ฿/kg until 31 December").
// Used by /price-compare, the new purchase order page and /stock-receiving. Plain logic without imports, so
// node --test can load it: unit tested in bulk-price.test.mts. Quantities in tiers are in the comparison unit of
// the dimension (kg, litre or piece).

/** Prices are compared per this many base units of a dimension: 1 kg (1000 g), 1 litre (1000 ml), 1 piece. */
export const PER_UNIT: Record<string, { factor: number; label: string }> = {
  mass: { factor: 1000, label: "กก." },
  volume: { factor: 1000, label: "ลิตร" },
  count: { factor: 1, label: "ชิ้น" },
};

/** A unit from public.units: factor_to_base converts it to its dimension's base unit (g, ml or piece). */
export type QuoteUnit = { dimension: string; factor_to_base: number };
export type QuoteAmounts = {
  price: number;
  pack_qty: number;
  discount_amount?: number;
  shipping_amount?: number;
  min_order_qty?: number | null;
};

/** What the shop really pays for one recorded pack: shelf price − discount + delivery fee. */
export function netPrice(q: Pick<QuoteAmounts, "price" | "discount_amount" | "shipping_amount">) {
  return Number(q.price) - Number(q.discount_amount ?? 0) + Number(q.shipping_amount ?? 0);
}

/** Source names match without case or surrounding spaces ("Makro " = "makro"). */
export function sourceKey(name: string) {
  return name.trim().toLowerCase();
}

/** Net price per kg / litre / piece, or null when the unit is unknown or the numbers make no sense. */
export function quotePerUnit(q: QuoteAmounts, unit: QuoteUnit | undefined) {
  const per = unit && PER_UNIT[unit.dimension];
  if (!unit || !per) return null;
  const baseQty = Number(q.pack_qty) * Number(unit.factor_to_base);
  const value = (netPrice(q) / baseQty) * per.factor;
  if (!Number.isFinite(baseQty) || baseQty <= 0 || !Number.isFinite(value) || value <= 0) return null;
  return { value, label: per.label, dimension: unit.dimension };
}

/** The quote's minimum purchase in kg / litre / piece (min_order_qty is in the quote's own unit); 0 = no minimum. */
export function quoteMinQty(q: Pick<QuoteAmounts, "min_order_qty">, unit: QuoteUnit | undefined) {
  const per = unit && PER_UNIT[unit.dimension];
  const min = Number(q.min_order_qty ?? 0);
  if (!unit || !per || !(min > 0) || !Number.isFinite(min)) return 0;
  return roundQty((min * Number(unit.factor_to_base)) / per.factor);
}

/** A supplier promotion's first and last day, both counted, as "YYYY-MM-DD". */
export type PromoWindow = { from: string; to: string };
export type PromoDates = { observed_on?: string; promo_starts_on?: string | null; promo_ends_on?: string | null };

/**
 * The days a recorded price is a promotion (202612190004): from promo_starts_on, or the day it was seen, to
 * promo_ends_on. Null for a normal price.
 */
export function promoWindow(q: PromoDates): PromoWindow | null {
  if (!q.promo_ends_on) return null;
  return { from: q.promo_starts_on || q.observed_on || q.promo_ends_on, to: q.promo_ends_on };
}

/** Whether a promotion runs on `today` ("YYYY-MM-DD"). An unknown day ("") counts as before every promotion. */
export function promoStatus(window: PromoWindow, today: string): "upcoming" | "active" | "ended" {
  if (!today || today < window.from) return "upcoming";
  return today > window.to ? "ended" : "active";
}

/**
 * One recorded price, already converted: price per comparison unit and the minimum to buy (0 = no minimum).
 * `promo` is set when it is a promotion (see promoWindow). `day` is the day the price was seen and `product` the
 * brand or pack it is for: two brands seen in one shop on one day are both on the shelf, so the cheaper one counts.
 */
export type TierInput<Q> = {
  quote: Q; source: string; perUnit: number; minQty: number; promo?: PromoWindow | null; day?: string; product?: string | null;
};
export type Tier<Q> = { quote: Q; perUnit: number; minQty: number; promo: PromoWindow | null };

const EPSILON = 1e-9;

/** Keeps three decimals, so 5000 g and 5 kg give the same minimum (5) instead of 4.999999999. */
export function roundQty(value: number) {
  return Math.round(value * 1000) / 1000;
}

/**
 * The price list of every source on `today`: for each minimum, the newest normal price recorded, unless a
 * promotion running that day is cheaper. A promotion never hides the normal price: once it ends, or before it
 * starts, the normal price counts again. Without `today` promotions are left out.
 * Several products seen on that newest day: the cheapest one, each at the price saved last (a correction wins).
 * A price dated after `today` is a slip of the date picker and does not count until that day.
 * `rows` must be newest first (the page reads them that way). Each list is sorted by minimum, smallest first.
 */
export function currentTiers<Q>(rows: TierInput<Q>[], today = ""): Tier<Q>[][] {
  const normal = new Map<string, Map<number, Tier<Q>>>();
  const newest = new Map<string, { day?: string; products: Set<string> }>(); // per source and minimum
  const promos = new Map<string, Map<number, Tier<Q>>>();
  const listOf = (lists: Map<string, Map<number, Tier<Q>>>, source: string) => {
    let tiers = lists.get(source);
    if (!tiers) lists.set(source, (tiers = new Map()));
    return tiers;
  };
  for (const row of rows) {
    if (!Number.isFinite(row.perUnit) || row.perUnit <= 0) continue;
    const minQty = Number.isFinite(row.minQty) && row.minQty > 0 ? roundQty(row.minQty) : 0;
    const tier = { quote: row.quote, perUnit: row.perUnit, minQty, promo: row.promo ?? null };
    if (tier.promo) {
      if (promoStatus(tier.promo, today) !== "active") continue;
      // Two promotions running at once: the cheaper one.
      const tiers = listOf(promos, row.source);
      const held = tiers.get(minQty);
      if (!held || tier.perUnit < held.perUnit) tiers.set(minQty, tier);
    } else {
      if (today && row.day && row.day > today) continue;
      const tiers = listOf(normal, row.source);
      const held = tiers.get(minQty);
      const key = `${row.source}\n${minQty}`;
      const product = (row.product ?? "").trim().toLowerCase();
      const seen = newest.get(key);
      if (!held || !seen) {
        tiers.set(minQty, tier);
        newest.set(key, { day: row.day, products: new Set([product]) });
      } else if (row.day === seen.day && !seen.products.has(product)) {
        seen.products.add(product);
        if (tier.perUnit < held.perUnit) tiers.set(minQty, tier);
      }
    }
  }
  return [...new Set([...normal.keys(), ...promos.keys()])].map((source) => {
    const tiers = new Map(normal.get(source));
    for (const [minQty, promo] of promos.get(source) ?? []) {
      const held = tiers.get(minQty);
      if (!held || promo.perUnit < held.perUnit) tiers.set(minQty, promo);
    }
    return [...tiers.values()].sort((a, b) => a.minQty - b.minQty);
  });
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

/** A recorded price with what links it to an ingredient (its folder) and to a supplier (its source name). */
export type FolderQuote = QuoteAmounts & PromoDates & {
  folder_id: string; source_name: string; unit_code: string; product_name?: string | null;
};

/**
 * One supplier's price list on `today` per ingredient id, from the folders linked to an ingredient.
 * `quotes` must be newest first. Quotes in another dimension than the ingredient's stock unit are left out.
 */
export function supplierTiers<Q extends FolderQuote>(
  supplierName: string,
  quotes: Q[],
  folderIngredient: Record<string, string>,
  baseUnitOf: (ingredientId: string) => QuoteUnit | undefined,
  unitOf: (unitCode: string) => QuoteUnit | undefined,
  today = "",
) {
  const source = sourceKey(supplierName);
  const rows = new Map<string, TierInput<Q>[]>();
  for (const quote of quotes) {
    const ingredientId = folderIngredient[quote.folder_id];
    if (!ingredientId || sourceKey(quote.source_name) !== source) continue;
    const unit = unitOf(quote.unit_code);
    const perUnit = quotePerUnit(quote, unit);
    if (!perUnit || perUnit.dimension !== baseUnitOf(ingredientId)?.dimension) continue;
    const list = rows.get(ingredientId) ?? [];
    list.push({
      quote, source, perUnit: perUnit.value, minQty: quoteMinQty(quote, unit), promo: promoWindow(quote),
      day: quote.observed_on, product: quote.product_name,
    });
    rows.set(ingredientId, list);
  }
  return new Map([...rows].map(([ingredientId, list]) => [ingredientId, currentTiers(list, today)[0] ?? []]));
}

/** How many kg / litres / pieces one purchase unit holds. `factor` converts it to the ingredient's stock unit. */
export function comparisonPerPurchaseUnit(baseUnit: QuoteUnit | undefined, factor: number | undefined) {
  const per = baseUnit && PER_UNIT[baseUnit.dimension];
  if (!per || factor === undefined) return null;
  const value = (Number(factor) * Number(baseUnit.factor_to_base)) / per.factor;
  return Number.isFinite(value) && value > 0 ? value : null;
}

/**
 * What one line of a purchase costs, from one supplier's tiers.
 * `comparisonPerUnit` is how many kg / litres / pieces one purchase unit holds (0.001 for g when compared per kg).
 * `purchaseQty` is the amount of the same ingredient in the whole purchase, in kg / litres / pieces: one delivery
 * split into two lots of 3 kg still reaches a 5 kg minimum. Without it the line counts alone.
 * `unitPrice` is per purchase unit with 4 decimals, like purchase_order_items.unit_price; `total` is the line's
 * cost in baht with 2 decimals, like stock_receipt_items.total_cost. Both are null when the amount reaches no tier
 * (the supplier only sells from a bigger amount): `next` then says how much.
 */
export function purchaseUnitPrice<Q>(tiers: Tier<Q>[], lineQty: number, comparisonPerUnit: number, purchaseQty?: number) {
  const valid = Number.isFinite(comparisonPerUnit) && comparisonPerUnit > 0;
  const qty = Number.isFinite(lineQty) && lineQty > 0 ? lineQty : 0;
  const comparisonQty = valid ? roundQty(Math.max(purchaseQty ?? 0, qty * comparisonPerUnit)) : 0;
  const tier = valid ? priceForQuantity(tiers, comparisonQty) : null;
  return {
    tier,
    next: valid ? nextCheaperTier(tiers, comparisonQty) : null,
    comparisonQty,
    unitPrice: tier ? Math.round(tier.perUnit * comparisonPerUnit * 10000) / 10000 : null,
    total: tier && qty > 0 ? Math.round(tier.perUnit * comparisonPerUnit * qty * 100 + EPSILON) / 100 : null,
  };
}
