import assert from "node:assert/strict";
import test from "node:test";
import {
  importPayload, isMenu, matchIngredients, matchRecipe, rawQuantities, recipeCost, sharedIngredients, unitCost, withSubrecipes, type MenuSet,
} from "./menu-set.ts";
import { EXTRAS, STARTER_MENU } from "./starter-menu.ts";

const small: MenuSet = {
  ingredients: [
    { key: "rice", name: "ข้าว", aliases: ["ข้าวสาร"], unit: "g", group: "ข้าว", price: 40, pack: 1000, source: "" },
    { key: "garlic", name: "กระเทียม", aliases: [], unit: "g", group: "ผัก", price: 100, pack: 1000, yield: 50, source: "" },
    { key: "box", name: "กล่อง", aliases: [], unit: "pcs", group: "บรรจุภัณฑ์", price: 100, pack: 50, source: "" },
  ],
  recipes: [
    { code: "S1", name: "ข้าวสุก", category: "", blurb: "", steps: [], yield: 2000, unit: "g", items: [["rice", 1000]] },
    { code: "S2", name: "ข้าวกระเทียม", category: "", blurb: "", steps: [], yield: 100, unit: "g", items: [["garlic", 10]], components: [["S1", 90]] },
    { code: "M1", name: "เมนู", category: "", blurb: "", steps: ["ก", "ข"], price: 50, appPrice: 75, items: [["garlic", 5], ["box", 1]], components: [["S2", 200]] },
  ],
};
const menu = small.recipes[2];

test("subrecipes are expanded and trimming loss is added once per use", () => {
  const raw = Object.fromEntries([...rawQuantities(small, menu)].map(([item, quantity]) => [item.key, quantity]));
  assert.ok(Math.abs(raw.rice - 90) < 1e-9, String(raw.rice)); // 200 g of S2 = 180 g cooked rice = 90 g raw
  assert.equal(raw.garlic, 50); // (5 + 2 x 10) / 50%
  assert.equal(raw.box, 1);
});

test("cost = raw quantity x price per unit, with packaging shown apart", () => {
  const cost = recipeCost(small, menu);
  assert.deepEqual([cost.food, cost.packaging, cost.total], [8.6, 2, 10.6]); // 90 x 0.04 + 50 x 0.1
  assert.equal(unitCost({ ...small.ingredients[0], price: 35, pack: 300 }), 0.116667);
});

test("a menu brings its subrecipes, in the order they have to be saved", () => {
  assert.deepEqual(withSubrecipes(small, ["M1", "M1"]).map((recipe) => recipe.code), ["S1", "S2", "M1"]);
  assert.throws(() => withSubrecipes(small, ["nope"]), /Unknown recipe/);
});

test("the shop's own items are found by name or other name, in the same unit only", () => {
  const existing = [
    { id: "a", name: " ข้าว สาร (ถุง 5 กก.)", base_unit_code: "g" },
    { id: "b", name: "กระเทียม", base_unit_code: "pcs" },
  ];
  assert.deepEqual(matchIngredients(small, existing), { rice: "a", garlic: "", box: "" });
});

test("an existing recipe is recognised by code first, then by name with the same unit", () => {
  const rows = [
    { id: "1", name: "เมนู", recipe_code: null, yield_unit_code: "g" },
    { id: "2", name: "เมนู", recipe_code: "X", yield_unit_code: "serving" },
    { id: "3", name: "ชื่อใหม่", recipe_code: "M1", yield_unit_code: "serving" },
  ];
  assert.equal(matchRecipe(menu, rows)?.id, "3");
  assert.equal(matchRecipe(menu, rows.slice(0, 2))?.id, "2");
  assert.equal(matchRecipe(menu, rows.slice(0, 1)), undefined);
});

test("the payload holds only what the chosen menus need", () => {
  const all = importPayload(small, ["M1"], { ingredientIds: { rice: "own" }, categoryIds: { "ผัก": "veg" } });
  assert.deepEqual(all.p_ingredients.map((row) => [row.key, row.ingredient_id, row.category_id, row.item_type]),
    [["rice", "own", null, "food"], ["garlic", null, "veg", "food"], ["box", null, null, "packaging"]]);
  assert.deepEqual(all.p_recipes.map((row) => row.code), ["S1", "S2", "M1"]);
  assert.deepEqual(all.p_recipes[2].channel_prices, { lineman: 75, grab: 75, shopee: 75 });
  assert.match(all.p_recipes[2].description, /วิธีทำ\n1\. ก\n2\. ข$/);
  assert.deepEqual(importPayload(small, ["S1"]).p_ingredients.map((row) => row.key), ["rice"]);
  const own = [{ id: "s2", name: "x", recipe_code: "S2", yield_unit_code: "g" }, { id: "m1", name: "x", recipe_code: "M1", yield_unit_code: "serving" }];
  const rest = importPayload(small, ["M1"], { recipes: own });
  assert.deepEqual(rest.p_ingredients.map((row) => row.key), ["rice"], "recipes the shop already has need no new ingredients");
  assert.deepEqual(rest.p_recipes.map((row) => row.recipe_id), [null, "s2", "m1"]);
});

test("starter menu: names, codes and lines are consistent and fit the database rules", () => {
  const { ingredients, recipes } = STARTER_MENU;
  for (const list of [ingredients.map((row) => row.key), ingredients.map((row) => row.name), recipes.map((row) => row.code), recipes.map((row) => row.name)]) {
    assert.equal(new Set(list).size, list.length);
  }
  const codes = recipes.map((row) => row.code);
  assert.deepEqual(withSubrecipes(STARTER_MENU, codes).map((row) => row.code).sort(), [...codes].sort());
  for (const recipe of recipes) {
    const lines = [...recipe.items.map(([key]) => key), ...(recipe.components ?? []).map(([code]) => code)];
    assert.equal(new Set(lines).size, lines.length, `${recipe.code} repeats a line`);
    assert.ok(lines.length >= 1 && lines.length <= 50 && recipe.steps.length > 0, recipe.code);
    for (const [, child] of (recipe.components ?? []).entries()) {
      assert.ok(recipes.find((row) => row.code === child[0])?.unit === "g", `${recipe.code} -> ${child[0]}`);
    }
  }
  for (const row of ingredients) {
    assert.ok(`ประเมิน ธ.ค. 2569 · ${row.source}`.length <= 300 && row.price > 0 && row.pack > 0, row.key);
  }
  const used = new Set(recipes.flatMap((recipe) => recipe.items.map(([key]) => key)));
  assert.deepEqual(ingredients.filter((row) => !used.has(row.key)).map((row) => row.key), [], "no ingredient is bought for nothing");
});

test("starter menu: each box makes money on its own and through an app, and ingredients are shared", () => {
  const menus = STARTER_MENU.recipes.filter((row) => isMenu(row) && row.category !== EXTRAS);
  assert.equal(menus.length, 14);
  for (const recipe of menus) {
    const { total, packaging } = recipeCost(STARTER_MENU, recipe);
    assert.ok(packaging > 4, `${recipe.name} needs a box and cutlery`);
    assert.ok(recipe.price! - total >= 44, `${recipe.name}: direct ${recipe.price} - ${total}`);
    assert.ok(recipe.appPrice! * 0.679 - total >= 43, `${recipe.name}: app ${recipe.appPrice}`);
  }
  for (const recipe of STARTER_MENU.recipes.filter((row) => row.category === EXTRAS)) {
    assert.equal(recipeCost(STARTER_MENU, recipe).packaging, 0);
  }
  const shared = sharedIngredients(STARTER_MENU, menus);
  assert.equal(shared.length, STARTER_MENU.ingredients.length);
  assert.ok(shared.every((row) => row.usedBy.length >= 2), "everything bought is used by at least two menus");
});
