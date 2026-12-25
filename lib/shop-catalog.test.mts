import assert from "node:assert/strict";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import test from "node:test";
import { boxes, deliverySlots, EXTRAS, menu, zones } from "../app/shop/catalog.ts";
import { faq } from "../app/shop/faq.ts";
import { OCCASIONS, SETS, setSummary } from "../app/shop/sets.ts";
import { isMenu, rawQuantities, recipeNutrition } from "./menu-set.ts";
import { addToCart, cartParam, DELIVERY_FEE, deliverySelection, FREE_DELIVERY_BOXES, ORDER_DAYS, parseCartParam, summarize } from "./shop-cart.ts";
import { STARTER_MENU } from "./starter-menu.ts";

const recipes = STARTER_MENU.recipes.filter(isMenu);
const byCode = new Map(recipes.map((recipe) => [recipe.code, recipe]));

test("the storefront sells every menu and extra of the menu set, with the same names and direct-sale prices", () => {
  assert.deepEqual(menu.map((dish) => dish.code).sort(), recipes.map((recipe) => recipe.code).sort());
  for (const dish of menu) {
    const recipe = byCode.get(dish.code)!;
    assert.equal(dish.name, recipe.name, dish.code);
    assert.equal(dish.price, recipe.price, dish.code);
    assert.equal(dish.category, recipe.category, dish.code);
    assert.equal(Boolean(dish.extra), recipe.category === EXTRAS, dish.code);
  }
  assert.equal(boxes.length, 14);
});

test("calories and protein shown are the recipe's, rounded to 10 kcal and 1 g", () => {
  for (const dish of menu) {
    const nutrition = recipeNutrition(STARTER_MENU, byCode.get(dish.code)!);
    assert.equal(dish.kcal, Math.round(nutrition.calories_kcal / 10) * 10, `${dish.code} kcal`);
    assert.equal(dish.protein, Math.round(nutrition.protein_g), `${dish.code} protein`);
  }
});

test("every dish has a link-safe id and a picture for the website, and every box one for LINE", () => {
  const ids = menu.map((dish) => dish.id);
  assert.equal(new Set(ids).size, ids.length);
  for (const id of ids) {
    assert.match(id, /^[a-z0-9-]{1,40}$/);
    assert.ok(existsSync(new URL(`../public/lablarr/shop/${id}.webp`, import.meta.url)), `${id}.webp: npm run shop:art`);
  }
  for (const { id } of boxes) {
    assert.ok(existsSync(new URL(`../public/lablarr/line/${id}.jpg`, import.meta.url)), `${id}.jpg: npm run line:images`);
  }
});

test("nothing is promised before the shop really buys it", () => {
  // The owner's rule: no Royal Project, keto or no-sugar claims on the website until bought (HANDOVER section 0).
  const questions = faq({ fee: DELIVERY_FEE, freeBoxes: FREE_DELIVERY_BOXES, zones, slots: deliverySlots, days: ORDER_DAYS });
  const published = JSON.stringify({ menu, SETS, OCCASIONS, questions });
  for (const word of ["โครงการหลวง", "คีโต", "ไม่เติมน้ำตาล", "รักษา", "ป้องกันโรค", "ลดน้ำหนักได้"]) {
    assert.ok(!published.includes(word), word);
  }
});

test("sets hold boxes from the menu, name only ingredients their dishes really have, and say results are not guaranteed", () => {
  const ids = SETS.map((set) => set.id);
  assert.equal(new Set(ids).size, ids.length);
  for (const set of SETS) {
    assert.match(set.id, /^[a-z0-9-]{1,40}$/);
    assert.ok(set.dishes.length > 0 && set.ingredients.length > 0, set.id);
    assert.match(set.disclaimer, /^ไม่การันตี/, set.id);
    const keys = new Set<string>();
    for (const [id, quantity] of set.dishes) {
      const dish = boxes.find((item) => item.id === id);
      assert.ok(dish, `${set.id}: ${id} is not a box on the menu`);
      assert.ok(Number.isInteger(quantity) && quantity >= 1, `${set.id}: ${id}`);
      for (const ingredient of rawQuantities(STARTER_MENU, byCode.get(dish.code)!).keys()) keys.add(ingredient.key);
    }
    for (const ingredient of set.ingredients) {
      assert.ok(ingredient.keys.length > 0, `${set.id}: ${ingredient.name}`);
      for (const key of ingredient.keys) assert.ok(keys.has(key), `${set.id}: ${ingredient.name} → ${key} is not in its dishes`);
    }
    const summary = setSummary(set, menu);
    assert.equal(summary.lines.length, set.dishes.length);
    assert.equal(summary.total, set.dishes.reduce((sum, [id, quantity]) => sum + menu.find((dish) => dish.id === id)!.price * quantity, 0));
  }
  for (const occasion of OCCASIONS) {
    if (occasion.action.kind === "set") assert.ok(SETS.some((set) => set.id === (occasion.action as { id: string }).id), occasion.id);
  }
});

test("the numbers a set claims match its dishes", () => {
  const protein = setSummary(SETS.find((set) => set.id === "protein")!, menu);
  const grams = protein.lines.map(({ dish }) => dish.protein);
  assert.match(SETS.find((set) => set.id === "protein")!.pitch, new RegExp(`${Math.min(...grams)}–${Math.max(...grams)} กรัม`));
  const light = setSummary(SETS.find((set) => set.id === "light")!, menu);
  const kcal = light.lines.map(({ dish }) => dish.kcal);
  assert.match(SETS.find((set) => set.id === "light")!.pitch, new RegExp(`${Math.min(...kcal)}–${Math.max(...kcal)} กิโลแคลอรี`));
});

test("a set goes into the cart in one tap, and a cart survives a link from LINE", () => {
  const week = SETS.find((set) => set.id === "week")!;
  const cart = addToCart({ "kaprao-chicken": 1 }, week.dishes);
  assert.ok(cart);
  assert.equal(cart["kaprao-chicken"], 2);
  assert.equal(summarize(menu, cart).count, 6);
  const withEgg = { ...cart, "add-egg": 2 };
  assert.deepEqual(parseCartParam(cartParam(withEgg), menu), withEgg);
  assert.deepEqual(parseCartParam("add-egg:2", menu), {}, "an extra alone is dropped");
  assert.deepEqual(parseCartParam("kaprao-pork:2, kaprao-pork:1", menu), { "kaprao-pork": 3 });
  assert.deepEqual(parseCartParam(null, menu), {});
});

test("the cart takes the whole set or LINE order, never just the dishes that fit", () => {
  const current = { "fried-rice-chicken": 98 };
  const incoming = parseCartParam("fried-rice-shrimp:1,fried-rice-chicken:2", menu);
  assert.equal(addToCart(current, Object.entries(incoming)), null);
  assert.deepEqual(current, { "fried-rice-chicken": 98 });
  const elders = SETS.find((set) => set.id === "elders")!;
  const full = addToCart(current, elders.dishes);
  assert.ok(full);
  assert.equal(summarize(menu, full).count, 101);
  assert.equal(addToCart(full, elders.dishes), null);
  assert.equal(addToCart(current, [["fried-rice-chicken", 1], ["fried-rice-chicken", 1]]), null);
  assert.equal(addToCart({ ...current, "add-egg": 99 }, [["fried-rice-shrimp", 1], ["add-egg", 1]]), null);
  assert.deepEqual(parseCartParam("fried-rice-chicken:98,fried-rice-chicken:2", menu), {});
  assert.deepEqual(parseCartParam(Array(51).fill("fried-rice-chicken:1").join(","), menu), {});
  for (const invalid of ["old-dish:1", "add-egg:0", "kaprao-chicken:100", "<b>:1", ""]) {
    assert.deepEqual(parseCartParam(`fried-rice-shrimp:1,${invalid}`, menu), {}, invalid);
  }
});

test("a delivery left open past its start or past midnight cannot turn into an undated request", () => {
  const today = "2026-12-25", tomorrow = "2026-12-26";
  const request = (day: string, slot: string, now: string, date = today) =>
    deliverySelection(deliverySlots, day, slot, date, now).when;
  assert.equal(request(today, "17:00–19:00", "16:59"), "วันนี้ ศ. 25 ธ.ค. ช่วง 17:00–19:00");
  assert.equal(request(today, "17:00–19:00", "17:00"), null);
  assert.equal(request(today, "", "17:00"), null);
  assert.equal(request(today, "11:00–12:00", "11:00"), null);
  assert.equal(request(today, "11:00–12:00", "00:01", tomorrow), null);
  assert.equal(request(tomorrow, "11:00–12:00", "00:01", tomorrow), "วันนี้ ส. 26 ธ.ค. ช่วง 11:00–12:00");
  assert.equal(request("", "11:00–12:00", "17:00"), "ช่วง 11:00–12:00");
  assert.equal(request("", "", "17:00"), "");
});

test("the public storefront and the LINE bot never load the staff recipe file", () => {
  const files = [
    ...readdirSync(new URL("../app/shop/", import.meta.url)).map((name) => `app/shop/${name}`),
    "lib/line-oa.ts", "lib/line-shop-info.ts", "app/api/line/webhook/route.ts", "lib/shop-cart.ts",
  ].filter((file) => /\.(ts|tsx)$/.test(file));
  for (const file of files) {
    assert.doesNotMatch(readFileSync(new URL(`../${file}`, import.meta.url), "utf8"), /(?:from|import)\s*\(?\s*["'][^"']*starter-menu/, file);
  }
});
