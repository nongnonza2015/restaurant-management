// Pure arithmetic behind the prep plan (no imports, so `npm run test:unit` can run it in plain Node).

export type SalesQuantity = { sale_date: string; recipe_id: string; recipe_name: string; quantity: number };
export type PrepMenu = { recipeId: string; name: string; average: number; plan: number; most: number };
export type PrepBasis = "none" | "weekday" | "all";

const num = (v: unknown) => Number(v) || 0;
export const weekdayOf = (iso: string) => new Date(`${iso}T00:00:00Z`).getUTCDay();

/** Splits the plan into menus still on sale and the names of those that were switched off or deleted. */
export function menusOnSale(menus: PrepMenu[], activeIds: ReadonlySet<string>) {
  return {
    menus: menus.filter((menu) => activeIds.has(menu.recipeId)),
    stopped: menus.filter((menu) => !activeIds.has(menu.recipeId)).map((menu) => menu.name),
  };
}

/** `quantity`: not received yet, in stock units. `expected`: the promised delivery date, if the order has one. */
export type OrderedLine = { ingredientId: string; quantity: number; expected: string | null };
/** `onOrder` is in time for the planned day; `later` is not, and `on` is the first of its delivery dates. */
export type Arriving = { onOrder: number; later: { quantity: number; on: string } | null };

/** What open purchase orders still bring, per ingredient. An order without a delivery date is taken to be in time. */
export function arrivals(lines: readonly OrderedLine[], plannedDay: string) {
  const coming = new Map<string, Arriving>();
  for (const { ingredientId, quantity, expected } of lines) {
    if (!(quantity > 0)) continue;
    const item = coming.get(ingredientId) ?? { onOrder: 0, later: null };
    if (expected === null || expected <= plannedDay) item.onOrder += quantity;
    else {
      item.later = {
        quantity: (item.later?.quantity ?? 0) + quantity,
        on: item.later && item.later.on < expected ? item.later.on : expected,
      };
    }
    coming.set(ingredientId, item);
  }
  return coming;
}

/** What is still missing after the stock and what was ordered and arrives in time. */
export const stillToBuy = (item: { qty: number; have: number; onOrder: number }) =>
  Math.max(0, Math.round((item.qty - item.have - item.onOrder) * 1000) / 1000);

/**
 * Turn past sales into "how many plates of each menu to prepare tomorrow".
 * Uses the same weekday when there are at least two such days (Mondays sell like Mondays),
 * otherwise every sales day. A menu that did not sell on one of those days counts as 0 for it.
 */
export function buildPrepDemand(rows: SalesQuantity[], tomorrow: string) {
  const salesDates = [...new Set(rows.map((r) => r.sale_date))];
  if (salesDates.length === 0) return { basis: "none" as PrepBasis, days: 0, menus: [] as PrepMenu[] };

  const sameWeekday = salesDates.filter((d) => weekdayOf(d) === weekdayOf(tomorrow));
  const useWeekday = sameWeekday.length >= 2;
  const basisDates = new Set(useWeekday ? sameWeekday : salesDates);

  const byRecipe = new Map<string, { name: string; total: number; perDay: Map<string, number>; latest: string }>();
  for (const row of rows) {
    if (!basisDates.has(row.sale_date)) continue;
    const entry = byRecipe.get(row.recipe_id) ?? { name: row.recipe_name, total: 0, perDay: new Map(), latest: "" };
    entry.total += num(row.quantity);
    entry.perDay.set(row.sale_date, (entry.perDay.get(row.sale_date) ?? 0) + num(row.quantity));
    if (row.sale_date >= entry.latest) { entry.latest = row.sale_date; entry.name = row.recipe_name; } // newest name wins
    byRecipe.set(row.recipe_id, entry);
  }

  const menus = [...byRecipe].map(([recipeId, e]) => {
    const average = e.total / basisDates.size;
    return { recipeId, name: e.name, average, plan: Math.ceil(average), most: Math.max(...e.perDay.values()) };
  }).filter((m) => m.plan > 0).sort((a, b) => b.average - a.average);

  return { basis: (useWeekday ? "weekday" : "all") as PrepBasis, days: basisDates.size, menus };
}
