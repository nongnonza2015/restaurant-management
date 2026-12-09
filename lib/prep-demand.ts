// Pure arithmetic behind the prep plan (no imports, so `npm run test:unit` can run it in plain Node).

export type SalesQuantity = { sale_date: string; recipe_id: string; recipe_name: string; quantity: number };
export type PrepMenu = { recipeId: string; name: string; average: number; plan: number; most: number };
export type PrepBasis = "none" | "weekday" | "all";

const num = (v: unknown) => Number(v) || 0;
export const weekdayOf = (iso: string) => new Date(`${iso}T00:00:00Z`).getUTCDay();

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
