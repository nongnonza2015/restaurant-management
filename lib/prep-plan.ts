import type { SupabaseClient } from "@supabase/supabase-js";
import { isMissingFeature } from "@/lib/finance";
import { addDays } from "@/lib/format";
import { buildPrepDemand, type PrepBasis, type PrepMenu, type SalesQuantity } from "@/lib/prep-demand";
import { readAll } from "@/lib/read-all";

/** Eight weeks of history: enough same-weekday samples without being dominated by old habits. */
export const PREP_HISTORY_DAYS = 56;
export const MAX_PREP_MENUS = 20;

export const PREP_MIGRATION_HINT =
  "ยังดูแผนเตรียมของจากหน้านี้ไม่ได้ ให้เจ้าของร้านรันไฟล์ 202612090015_sales_quantities_for_prep.sql ใน Supabase (SQL Editor) ก่อน";

export type PrepIngredient = { id: string; name: string; unit: string; qty: number; have: number };
export type PrepPlan = {
  tomorrow: string;
  basis: PrepBasis;
  /** How many sales days the averages are based on. */
  days: number;
  menus: PrepMenu[];
  ingredients: PrepIngredient[];
  /** True when some menus could not be broken down into ingredients (or were cut off at MAX_PREP_MENUS). */
  partial: boolean;
};
export type PrepResult = { kind: "ok"; plan: PrepPlan } | { kind: "needs-migration" } | { kind: "error" };

const num = (v: unknown) => Number(v) || 0;

/** Quantities sold per day and menu. Prefers the role-safe RPC; owners/managers can fall back to the tables. */
async function readQuantities(supabase: SupabaseClient, organizationId: string, from: string, to: string, canReadSales: boolean) {
  try {
    const rows = await readAll<SalesQuantity>((a, b) => supabase
      .rpc("get_sales_quantities", { p_organization_id: organizationId, p_start_date: from, p_end_date: to }, { count: "exact" })
      .order("sale_date").order("recipe_id").range(a, b));
    return { kind: "ok" as const, rows };
  } catch (error) {
    if (!isMissingFeature(error as { code?: string })) throw error;
    if (!canReadSales) return { kind: "needs-migration" as const };
  }

  // Before 202612090015: read the sales tables directly (owner/manager only).
  const summaries = await readAll<{ id: string; sale_date: string }>((a, b) => supabase.from("daily_sales_summaries")
    .select("id, sale_date", { count: "exact" }).eq("organization_id", organizationId)
    .gte("sale_date", from).lte("sale_date", to).order("id").range(a, b));
  const dateById = new Map(summaries.map((s) => [s.id, s.sale_date]));
  const ids = [...dateById.keys()];
  const sums = new Map<string, SalesQuantity>();
  for (let i = 0; i < ids.length; i += 100) {
    const chunk = ids.slice(i, i + 100);
    const items = await readAll<{ summary_id: string; recipe_id: string; recipe_name: string; quantity: number }>((a, b) =>
      supabase.from("daily_sales_items").select("summary_id, recipe_id, recipe_name, quantity", { count: "exact" })
        .eq("organization_id", organizationId).in("summary_id", chunk)
        .order("summary_id").order("recipe_id").range(a, b));
    for (const item of items) {
      const date = dateById.get(item.summary_id);
      if (!date) continue;
      const key = `${date}:${item.recipe_id}`;
      const entry = sums.get(key) ?? { sale_date: date, recipe_id: item.recipe_id, recipe_name: item.recipe_name, quantity: 0 };
      entry.quantity += num(item.quantity);
      sums.set(key, entry);
    }
  }
  return { kind: "ok" as const, rows: [...sums.values()] };
}

export async function readPrepPlan(
  supabase: SupabaseClient,
  organizationId: string,
  today: string,
  role: string,
): Promise<PrepResult> {
  try {
    const tomorrow = addDays(today, 1);
    const quantities = await readQuantities(
      supabase, organizationId, addDays(today, -PREP_HISTORY_DAYS), today, role === "owner" || role === "manager");
    if (quantities.kind === "needs-migration") return { kind: "needs-migration" };

    const demand = buildPrepDemand(quantities.rows, tomorrow);
    if (demand.menus.length === 0) {
      return { kind: "ok", plan: { tomorrow, ...demand, ingredients: [], partial: false } };
    }

    // Raw ingredients for the plan, using the same breakdown as production (sub-recipes included).
    const planned = demand.menus.slice(0, MAX_PREP_MENUS);
    const { data: recipeRows } = await supabase.from("menu_recipes").select("id, yield_servings")
      .eq("organization_id", organizationId).in("id", planned.map((m) => m.recipeId));
    const yieldById = new Map(((recipeRows ?? []) as { id: string; yield_servings: number }[]).map((r) => [r.id, num(r.yield_servings)]));
    const costs = await Promise.all(planned.map((m) =>
      supabase.rpc("calculate_recipe_cost", { p_recipe_id: m.recipeId, p_service_mode: "takeaway" })));

    const need = new Map<string, { name: string; unit: string; qty: number }>();
    let partial = demand.menus.length > planned.length;
    planned.forEach((m, index) => {
      const result = costs[index];
      const servings = yieldById.get(m.recipeId) ?? 0;
      if (result.error || servings <= 0) { partial = true; return; }
      for (const line of (result.data ?? []) as { ingredient_id: string; ingredient_name: string; base_unit_code: string; raw_quantity_to_deduct_base: number }[]) {
        const entry = need.get(line.ingredient_id) ?? { name: line.ingredient_name, unit: line.base_unit_code, qty: 0 };
        entry.qty += (num(line.raw_quantity_to_deduct_base) / servings) * m.plan;
        need.set(line.ingredient_id, entry);
      }
    });

    // Match production's inclusive expiry cutoff for the day being planned.
    const stock = new Map<string, number>();
    if (need.size > 0) {
      const lots = await readAll<{ id: string; ingredient_id: string; remaining_qty_base: number }>((a, b) => supabase.from("inventory_lots")
        .select("id, ingredient_id, remaining_qty_base", { count: "exact" }).eq("organization_id", organizationId)
        .gt("remaining_qty_base", 0).gte("expiry_date", tomorrow).in("ingredient_id", [...need.keys()])
        .order("id").range(a, b));
      for (const lot of lots) stock.set(lot.ingredient_id, (stock.get(lot.ingredient_id) ?? 0) + num(lot.remaining_qty_base));
    }
    const ingredients = [...need].map(([id, e]) => ({ id, ...e, have: stock.get(id) ?? 0 }))
      .sort((a, b) => Number(b.qty > b.have) - Number(a.qty > a.have) || a.name.localeCompare(b.name, "th"));

    return { kind: "ok", plan: { tomorrow, ...demand, ingredients, partial } };
  } catch {
    return { kind: "error" };
  }
}
