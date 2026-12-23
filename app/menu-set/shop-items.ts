import { PACKAGING_GROUP } from "@/lib/menu-set";
import type { createClient } from "@/lib/supabase/server";

type Supabase = Awaited<ReturnType<typeof createClient>>;

// The shop's own ingredient category for each group of the set, found by a word in its name. None is ever created.
const CATEGORY_WORDS: Record<string, string[]> = {
  "ข้าว": ["ข้าว", "ธัญพืช", "ของแห้ง"],
  "เนื้อสัตว์": ["เนื้อ", "โปรตีน"],
  "ผัก": ["ผัก"],
  "เครื่องปรุง": ["เครื่องปรุง", "ซอส"],
  [PACKAGING_GROUP]: ["บรรจุ", "แพ็ก", "แพ็ค", "กล่อง"],
};

/** The signed-in person's shop, if they may add menus to it. */
export async function readMenuManager(supabase: Supabase) {
  const { data: auth } = await supabase.auth.getClaims();
  if (!auth?.claims.sub) return { signedIn: false as const };
  const { data, error } = await supabase.from("organization_members")
    .select("organization_id, role").eq("user_id", auth.claims.sub).limit(1).maybeSingle();
  return {
    signedIn: true as const, error,
    organizationId: data?.role === "owner" || data?.role === "manager" ? data.organization_id as string : null,
  };
}

/** What the shop already has, to match the menu set against. Null when it cannot be read. */
export async function readShopItems(supabase: Supabase, organizationId: string) {
  const [ingredients, recipes, categories] = await Promise.all([
    supabase.from("ingredients").select("id, name, base_unit_code").eq("organization_id", organizationId).order("name"),
    supabase.from("menu_recipes").select("id, name, recipe_code, yield_unit_code").eq("organization_id", organizationId),
    supabase.from("ingredient_categories").select("id, name").eq("organization_id", organizationId).eq("is_active", true).order("name"),
  ]);
  if (ingredients.error || recipes.error || categories.error) return null;
  return {
    ingredients: ingredients.data,
    recipes: recipes.data,
    categoryIds: Object.fromEntries(Object.entries(CATEGORY_WORDS).map(([group, words]) =>
      [group, categories.data.find((row) => words.some((word) => row.name.includes(word)))?.id as string | undefined])),
  };
}
