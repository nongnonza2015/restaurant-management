/** Ingredients whose last purchase cost clearly more than usual, and what that does to the menus. */

export type PurchaseLot = { ingredient_id: string; received_on: string; quantity: number; unitCost: number };

export type PriceRise = {
  ingredientId: string;
  receivedOn: string;
  /** Price per stock unit of the last purchase day, and what it is compared with. */
  latest: number;
  usual: number;
  rise: number;
  /** "average": the 30 days before. "previous": nothing was bought in those days, so the purchase before. */
  comparedWith: "average" | "previous";
};

export const RISE_LIMIT = 0.1;
export const AVERAGE_DAYS = 30;
/** How far back lots must be read: a last purchase up to 30 days old, its 30 days, and one more month to find an earlier purchase. */
export const HISTORY_DAYS = 90;

const day = (iso: string) => Date.parse(`${iso}T00:00:00Z`) / 86_400_000;

/** Price per unit over several lots, by quantity. */
function averageCost(lots: PurchaseLot[]) {
  const quantity = lots.reduce((sum, lot) => sum + lot.quantity, 0);
  return quantity > 0 ? lots.reduce((sum, lot) => sum + lot.quantity * lot.unitCost, 0) / quantity : 0;
}

export function findPriceRises(lots: readonly PurchaseLot[], today: string): PriceRise[] {
  const byIngredient = new Map<string, PurchaseLot[]>();
  for (const lot of lots) {
    // A free sample or a lot without a price says nothing about the market price.
    if (!(lot.unitCost > 0) || !(lot.quantity > 0)) continue;
    byIngredient.set(lot.ingredient_id, [...(byIngredient.get(lot.ingredient_id) ?? []), lot]);
  }
  return [...byIngredient].flatMap(([ingredientId, own]) => {
    const receivedOn = own.reduce((last, lot) => (lot.received_on > last ? lot.received_on : last), "");
    if (day(today) - day(receivedOn) > AVERAGE_DAYS) return []; // old news
    const earlier = own.filter((lot) => lot.received_on < receivedOn);
    if (earlier.length === 0) return [];
    const recent = earlier.filter((lot) => day(receivedOn) - day(lot.received_on) <= AVERAGE_DAYS);
    const previousDay = earlier.reduce((last, lot) => (lot.received_on > last ? lot.received_on : last), "");
    const usual = averageCost(recent.length ? recent : earlier.filter((lot) => lot.received_on === previousDay));
    const latest = averageCost(own.filter((lot) => lot.received_on === receivedOn));
    const rise = latest / usual - 1;
    // The small margin keeps exactly 10% out in spite of binary fractions.
    if (!(rise > RISE_LIMIT + 1e-9)) return [];
    return [{ ingredientId, receivedOn, latest, usual, rise, comparedWith: recent.length ? "average" as const : "previous" as const }];
  }).sort((a, b) => b.rise - a.rise);
}

export type MenuUse = { recipeId: string; name: string; /** stock units bought for one serving */ perServing: ReadonlyMap<string, number> };

/** Menus that use the ingredient, with how much less one serving earns at the new price; the hardest hit first. */
export function menusHit(rise: Pick<PriceRise, "ingredientId" | "latest" | "usual">, menus: readonly MenuUse[]) {
  return menus.flatMap((menu) => {
    const amount = menu.perServing.get(rise.ingredientId) ?? 0;
    return amount > 0 ? [{ recipeId: menu.recipeId, name: menu.name, lost: amount * (rise.latest - rise.usual) }] : [];
  }).sort((a, b) => b.lost - a.lost);
}
