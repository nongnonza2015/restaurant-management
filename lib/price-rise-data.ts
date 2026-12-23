import type { SupabaseClient } from "@supabase/supabase-js";
import { addDays } from "@/lib/format";
import { readAll } from "@/lib/read-all";
import { findPriceRises, HISTORY_DAYS, menusHit, type MenuUse } from "@/lib/price-rise";

const bangkokDate = new Intl.DateTimeFormat("sv-SE", { timeZone: "Asia/Bangkok" });
const MENUS_AT_ONCE = 15;

/** Ingredients that got more expensive, with the menus on sale that use them. `partial`: some recipes did not load. */
export async function readPriceRises(supabase: SupabaseClient, organizationId: string, today: string) {
  const lots = await readAll<{ id: string; ingredient_id: string; received_at: string; received_qty_base: number; unit_cost_base: number }>((from, to) =>
    supabase.from("inventory_lots").select("id, ingredient_id, received_at, received_qty_base, unit_cost_base", { count: "exact" })
      .eq("organization_id", organizationId).gte("received_at", `${addDays(today, -HISTORY_DAYS)}T00:00:00+07:00`)
      .order("id").range(from, to));
  const rises = findPriceRises(lots.map((lot) => ({
    ingredient_id: lot.ingredient_id,
    received_on: bangkokDate.format(new Date(lot.received_at)),
    quantity: Number(lot.received_qty_base),
    unitCost: Number(lot.unit_cost_base),
  })), today);
  if (rises.length === 0) return { rises: [], partial: false };

  const [ingredients, menus] = await Promise.all([
    readAll<{ id: string; name: string; base_unit_code: string }>((from, to) =>
      supabase.from("ingredients").select("id, name, base_unit_code", { count: "exact" })
        .eq("organization_id", organizationId).order("id").range(from, to)),
    readAll<{ id: string; name: string; yield_servings: number }>((from, to) =>
      supabase.from("menu_recipes").select("id, name, yield_servings", { count: "exact" })
        .eq("organization_id", organizationId).eq("is_active", true).order("id").range(from, to)),
  ]);
  const byId = new Map(ingredients.map((item) => [item.id, item]));

  // The same breakdown as production: waste, sub-recipes and the takeaway box included.
  const uses: MenuUse[] = [];
  let partial = false;
  for (let i = 0; i < menus.length; i += MENUS_AT_ONCE) {
    const some = menus.slice(i, i + MENUS_AT_ONCE);
    const results = await Promise.all(some.map((menu) =>
      supabase.rpc("calculate_recipe_cost", { p_recipe_id: menu.id, p_service_mode: "takeaway" })));
    results.forEach(({ data, error }, index) => {
      const servings = Number(some[index].yield_servings);
      if (error || !(servings > 0)) { partial = true; return; }
      const perServing = new Map<string, number>();
      for (const line of (data ?? []) as { ingredient_id: string; raw_quantity_to_deduct_base: number }[]) {
        perServing.set(line.ingredient_id, (perServing.get(line.ingredient_id) ?? 0) + Number(line.raw_quantity_to_deduct_base) / servings);
      }
      uses.push({ recipeId: some[index].id, name: some[index].name, perServing });
    });
  }
  return {
    partial,
    rises: rises.map((rise) => ({
      ...rise,
      name: byId.get(rise.ingredientId)?.name ?? "วัตถุดิบที่ถูกลบ",
      unit: byId.get(rise.ingredientId)?.base_unit_code ?? "",
      menus: menusHit(rise, uses),
    })),
  };
}
