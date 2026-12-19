// What a designed menu set costs, and the payload that import_menu_set() (202612190002) stores.
// Pure functions, no imports, so `npm run test:unit` and scripts/test-costing.mjs can run them in plain Node.

export type SetLine = [key: string, quantity: number, note?: string];

export type SetIngredient = {
  key: string;
  name: string;
  /** Other names the shop may already use for it. */
  aliases: string[];
  unit: "g" | "ml" | "pcs";
  group: string;
  /** Price of one pack and how many g / ml / pieces are in it. */
  price: number;
  pack: number;
  /** % left after trimming, peeling or shelling. */
  yield?: number;
  /** Days it keeps in the fridge. Fresh goods only: everything else has a date on the label. */
  days?: number;
  source: string;
  nutrition?: Record<string, number>;
};

/** A menu is one box. A subrecipe (with a unit) is one batch that gives `yield` grams. */
export type SetRecipe = {
  code: string;
  name: string;
  category: string;
  blurb: string;
  steps: string[];
  yield?: number;
  unit?: "g";
  items: SetLine[];
  components?: [code: string, quantity: number][];
  price?: number;
  appPrice?: number;
  /** Suggested for the first weeks. */
  start?: boolean;
};

export type MenuSet = { ingredients: SetIngredient[]; recipes: SetRecipe[] };

export const PACKAGING_GROUP = "บรรจุภัณฑ์";
const ESTIMATED_ON = "ประเมิน ธ.ค. 2569";
const APPS = ["lineman", "grab", "shopee"];

const round = (value: number, digits: number) => Math.round((value + Number.EPSILON) * 10 ** digits) / 10 ** digits;

export const isMenu = (recipe: SetRecipe) => !recipe.unit;

/** Baht per g / ml / piece, with the precision the database keeps. */
export const unitCost = (ingredient: SetIngredient) => round(ingredient.price / ingredient.pack, 6);

/** The recipe itself and every subrecipe under it, subrecipes first (the order they must be saved in). */
export function withSubrecipes(set: MenuSet, codes: Iterable<string>): SetRecipe[] {
  const byCode = new Map(set.recipes.map((recipe) => [recipe.code, recipe]));
  const ordered: SetRecipe[] = [];
  const visit = (code: string) => {
    const recipe = byCode.get(code);
    if (!recipe) throw new Error(`Unknown recipe ${code}`);
    if (ordered.includes(recipe)) return;
    for (const [child] of recipe.components ?? []) visit(child);
    ordered.push(recipe);
  };
  for (const code of codes) visit(code);
  return ordered;
}

/** What has to leave the stock room for one batch: subrecipes expanded, trimming loss added. */
export function rawQuantities(set: MenuSet, recipe: SetRecipe) {
  const ingredients = new Map(set.ingredients.map((item) => [item.key, item]));
  const recipes = new Map(set.recipes.map((item) => [item.code, item]));
  const raw = new Map<SetIngredient, number>();
  const add = (current: SetRecipe, scale: number) => {
    for (const [key, quantity] of current.items) {
      const item = ingredients.get(key);
      if (!item) throw new Error(`Unknown ingredient ${key} in ${current.code}`);
      raw.set(item, (raw.get(item) ?? 0) + (quantity * scale * 100) / (item.yield ?? 100));
    }
    for (const [code, quantity] of current.components ?? []) {
      const child = recipes.get(code);
      if (!child) throw new Error(`Unknown recipe ${code} in ${current.code}`);
      add(child, (scale * quantity) / (child.yield ?? 1));
    }
  };
  add(recipe, 1);
  return raw;
}

export type Nutrition = { calories_kcal: number; protein_g: number; carbohydrate_g: number; fat_g: number; sodium_mg: number };
const NUTRIENTS: (keyof Nutrition)[] = ["calories_kcal", "protein_g", "carbohydrate_g", "fat_g", "sodium_mg"];

/**
 * What one serving holds (one box for a menu), on the same basis as calculate_recipe_nutrition() in SQL: the edible
 * quantity in the recipe, pieces × grams_per_piece, ml counted as g, packaging left out. A subrecipe adds its share
 * of the batch (grams used ÷ batch yield). Ingredients without nutrition data (most seasonings) count as nothing,
 * so the figures are a little low: show them as approximate.
 */
export function recipeNutrition(set: MenuSet, recipe: SetRecipe): Nutrition {
  const ingredients = new Map(set.ingredients.map((item) => [item.key, item]));
  const recipes = new Map(set.recipes.map((item) => [item.code, item]));
  const total: Nutrition = { calories_kcal: 0, protein_g: 0, carbohydrate_g: 0, fat_g: 0, sodium_mg: 0 };
  const add = (current: SetRecipe, scale: number) => {
    for (const [key, quantity] of current.items) {
      const item = ingredients.get(key);
      if (!item) throw new Error(`Unknown ingredient ${key} in ${current.code}`);
      if (item.group === PACKAGING_GROUP || !item.nutrition) continue;
      const grams = item.unit === "pcs" ? quantity * (item.nutrition.grams_per_piece ?? 0) : quantity;
      for (const nutrient of NUTRIENTS) total[nutrient] += (grams * scale * (item.nutrition[nutrient] ?? 0)) / 100;
    }
    for (const [code, quantity] of current.components ?? []) {
      const child = recipes.get(code);
      if (!child) throw new Error(`Unknown recipe ${code} in ${current.code}`);
      add(child, (scale * quantity) / (child.yield ?? 1));
    }
  };
  add(recipe, 1 / (recipe.yield ?? 1));
  return total;
}

/** Same arithmetic as calculate_recipe_cost() in SQL: one rounding per ingredient, then divided by the yield. */
export function recipeCost(set: MenuSet, recipe: SetRecipe) {
  const lines = [...rawQuantities(set, recipe)].map(([ingredient, quantity]) => ({
    ingredient, quantity, cost: round(quantity * unitCost(ingredient), 2),
  }));
  const sum = (packaging: boolean) => lines
    .filter((line) => (line.ingredient.group === PACKAGING_GROUP) === packaging)
    .reduce((total, line) => total + line.cost, 0) / (recipe.yield ?? 1);
  const food = sum(false);
  const packaging = sum(true);
  return { lines, food, packaging, total: round(food + packaging, 2) };
}

/** Which of these menus use each ingredient, most shared first. The point of the set: few items, many menus. */
export function sharedIngredients(set: MenuSet, menus: SetRecipe[]) {
  const users = new Map<SetIngredient, SetRecipe[]>();
  for (const menu of menus) {
    for (const ingredient of rawQuantities(set, menu).keys()) {
      users.set(ingredient, [...(users.get(ingredient) ?? []), menu]);
    }
  }
  return [...users].map(([ingredient, usedBy]) => ({ ingredient, usedBy }))
    .sort((a, b) => b.usedBy.length - a.usedBy.length || set.ingredients.indexOf(a.ingredient) - set.ingredients.indexOf(b.ingredient));
}

/** Upper/lower case, spaces and bracketed remarks do not make a different item. */
const normalize = (name: string) => name.toLowerCase().replace(/\([^)]*\)/g, "").replace(/\s+/g, "");

export type ExistingIngredient = { id: string; name: string; base_unit_code: string };

/** The shop's own item for each ingredient of the set: same name or a known other name, counted in the same unit. */
export function matchIngredients(set: MenuSet, existing: ExistingIngredient[]) {
  return Object.fromEntries(set.ingredients.map((item) => {
    for (const name of [item.name, ...item.aliases].map(normalize)) {
      const found = existing.find((row) => row.base_unit_code === item.unit && normalize(row.name) === name);
      if (found) return [item.key, found.id];
    }
    return [item.key, ""];
  })) as Record<string, string>;
}

export type ExistingRecipe = { id: string; name: string; recipe_code: string | null; yield_unit_code: string };

/** A recipe the shop already has: same code, or same name and unit. It is used as it is and never overwritten. */
export function matchRecipe(recipe: SetRecipe, existing: ExistingRecipe[]) {
  return existing.find((row) => row.recipe_code === recipe.code)
    ?? existing.find((row) => row.yield_unit_code === (recipe.unit ?? "serving") && normalize(row.name) === normalize(recipe.name));
}

export const recipeDescription = (recipe: SetRecipe) =>
  [recipe.blurb, "", "วิธีทำ", ...recipe.steps.map((step, index) => `${index + 1}. ${step}`)].join("\n");

/** Arguments of import_menu_set() for the chosen menus with everything they need. */
export function importPayload(set: MenuSet, codes: Iterable<string>, options: {
  ingredientIds?: Record<string, string>;
  categoryIds?: Record<string, string | undefined>;
  recipes?: ExistingRecipe[];
} = {}) {
  const recipes = withSubrecipes(set, codes).map((recipe) => ({ recipe, own: matchRecipe(recipe, options.recipes ?? []) }));
  // A recipe the shop already has is used as it is: nothing is bought for it here.
  const needed = new Set(recipes.filter(({ own }) => !own).flatMap(({ recipe }) => recipe.items.map(([key]) => key)));
  return {
    p_ingredients: set.ingredients.filter((item) => needed.has(item.key)).map((item) => ({
      key: item.key,
      ingredient_id: options.ingredientIds?.[item.key] || null,
      name: item.name,
      base_unit_code: item.unit,
      item_type: item.group === PACKAGING_GROUP ? "packaging" : "food",
      category_id: options.categoryIds?.[item.group] ?? null,
      prep_yield_percentage: item.yield ?? 100,
      shelf_life_days: item.days ?? null,
      estimated_unit_cost_base: unitCost(item),
      estimated_cost_note: `${ESTIMATED_ON} · ${item.source}`,
      nutrition: item.nutrition ? { ...item.nutrition, source_note: "ค่ากลางต่อของดิบ 100 กรัมจากฐานข้อมูล USDA โดยประมาณ" } : null,
    })),
    p_recipes: recipes.map(({ recipe, own }) => ({
      code: recipe.code,
      recipe_id: own?.id ?? null,
      name: recipe.name,
      category: recipe.category,
      description: recipeDescription(recipe),
      yield: recipe.yield ?? 1,
      unit: recipe.unit ?? "serving",
      selling_price: recipe.price ?? null,
      channel_prices: recipe.appPrice ? Object.fromEntries(APPS.map((app) => [app, recipe.appPrice])) : {},
      items: recipe.items.map(([key, quantity, notes]) => ({ key, quantity, notes: notes ?? null })),
      components: (recipe.components ?? []).map(([code, quantity]) => ({ code, quantity })),
    })),
  };
}
