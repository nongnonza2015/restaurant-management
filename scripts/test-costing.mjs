// Recipe costing tests on a complete install: every migration in order, in an in-memory Postgres (PGlite).
//
//   npm run test:sql   (runs after test-migrations.mjs)
//
// Only the base tables that were created by hand in Supabase (organizations, ingredients, units, ...) are written
// out, in base-tables.mjs. Recipes, stock, costs and the menu import are the real functions, called as a signed-in
// owner with row level security on, and their result is compared with the calculation the website shows before importing.
import { PGlite } from "@electric-sql/pglite";
import { btree_gist } from "@electric-sql/pglite/contrib/btree_gist";
import { readdirSync, readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { createBaseTables, migrations, readMigration as read } from "./base-tables.mjs";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");

const db = new PGlite({ extensions: { btree_gist } });
let failures = 0;
const check = (name, ok, extra = "") => {
  console.log(`${ok ? "PASS" : "FAIL"}  ${name}${!ok && extra ? "  -> " + extra : ""}`);
  if (!ok) failures++;
};
const fails = async (fn) => {
  try { await fn(); return null; } catch (e) { return e; }
};

const ORG = "11111111-1111-1111-1111-111111111111", OTHER = "99999999-9999-9999-9999-999999999999";
const OWNER = "22222222-2222-2222-2222-222222222221", BUYER = "22222222-2222-2222-2222-222222222222";
const WAREHOUSE = "77777777-7777-7777-7777-777777777777";

await createBaseTables(db);
await db.exec(`
  INSERT INTO auth.users VALUES ('${OWNER}'), ('${BUYER}');
  INSERT INTO public.organization_members VALUES ('${ORG}', '${OWNER}', 'owner'), ('${ORG}', '${BUYER}', 'purchasing');
  INSERT INTO public.warehouses (id, organization_id, name) VALUES ('${WAREHOUSE}', '${ORG}', 'คลังหลัก');
`);

console.log("== every migration, in order, on an empty shop");
let installed = null;
for (const file of migrations) {
  installed = await fails(() => db.exec(read(file)));
  if (installed) { installed.message = `${file}: ${installed.message}`; break; }
}
check(`${migrations.length} migrations install from scratch`, !installed, installed?.message);
if (installed) process.exit(1);
for (const file of readdirSync(resolve(root, "supabase/pending")).filter((name) => name.endsWith(".sql"))) {
  const again = await fails(() => db.exec(readFileSync(resolve(root, "supabase/pending", file), "utf8")));
  check(`the one-paste file ${file} can be run on a database that already has all of it`, !again, again?.message);
}

const { STARTER_MENU } = await import("../lib/starter-menu.ts");
const { importPayload, matchIngredients, recipeCost, isMenu } = await import("../lib/menu-set.ts");
const { STARTER_COST_ITEMS } = await import("../lib/true-cost.ts");
const { EXPENSE_CATEGORIES } = await import("../lib/finance.ts");

const as = (user) => db.exec(`RESET ROLE; SET app.uid = '${user}'; SET ROLE authenticated;`);
const asAdmin = () => db.exec("RESET ROLE");
const importSet = async (codes, options, org = ORG) => {
  const { p_ingredients, p_recipes } = importPayload(STARTER_MENU, codes, options);
  return (await db.query("SELECT public.import_menu_set($1, $2::jsonb, $3::jsonb) AS r",
    [org, JSON.stringify(p_ingredients), JSON.stringify(p_recipes)])).rows[0].r;
};
const one = async (sql, args = []) => (await db.query(sql, args)).rows[0];
const ingredientId = async (name) => (await one("SELECT id FROM public.ingredients WHERE organization_id = $1 AND name = $2", [ORG, name])).id;
const recipeId = async (code) => (await one("SELECT id FROM public.menu_recipes WHERE organization_id = $1 AND recipe_code = $2", [ORG, code])).id;
const near = (a, b, tolerance = 0.011) => a !== null && Math.abs(Number(a) - b) <= tolerance;

console.log("== importing the starter menu into a shop that already has a few items");
await asAdmin();
await db.exec(`INSERT INTO public.ingredients (organization_id, name, base_unit_code, prep_yield_percentage, is_active, estimated_unit_cost_base, estimated_cost_note)
  VALUES ('${ORG}', 'อกไก่สด', 'g', 95, true, NULL, NULL), ('${ORG}', 'ไข่', 'pcs', 100, false, 4, 'ราคาที่ร้านกรอกเอง')`);
await as(OWNER);
const existing = (await db.query("SELECT id, name, base_unit_code FROM public.ingredients")).rows;
const ingredientIds = matchIngredients(STARTER_MENU, existing);
check("the shop's own chicken and eggs are recognised", existing.length === 2
  && ingredientIds.chicken === existing.find((row) => row.name === "อกไก่สด").id && ingredientIds.egg === existing.find((row) => row.name === "ไข่").id);
const codes = STARTER_MENU.recipes.map((recipe) => recipe.code);

let e = await fails(() => importSet(codes, {}, OTHER));
check("another shop's id is refused", e?.code === "42501", e?.message);
await as(BUYER);
e = await fails(() => importSet(codes, {}));
check("purchasing staff cannot add menus", e?.code === "42501", e?.message);
await as(OWNER);
const broken = importPayload(STARTER_MENU, codes, { ingredientIds });
broken.p_recipes.at(-1).items.push({ key: "nothing", quantity: 1 });
e = await fails(() => db.query("SELECT public.import_menu_set($1, $2::jsonb, $3::jsonb)", [ORG, JSON.stringify(broken.p_ingredients), JSON.stringify(broken.p_recipes)]));
check("a mistake anywhere stores nothing at all", /unknown items: nothing/.test(e?.message ?? "")
  && Number((await one("SELECT count(*) AS n FROM public.ingredients")).n) === 2 && Number((await one("SELECT count(*) AS n FROM public.menu_recipes")).n) === 0, e?.message);

// One box first, then everything: what is already there stays and is reused.
let result = await importSet(["LL-M01"], { ingredientIds });
check("one menu brings only its subrecipes and ingredients", result.recipes_added === 4 && result.recipes_kept === 0, JSON.stringify(result));
result = await importSet(codes, { ingredientIds });
check("the rest is added, the first four are kept", result.recipes_added === codes.length - 4 && result.recipes_kept === 4, JSON.stringify(result));
const again = await importSet(codes, { ingredientIds }); // a second press before the page has reloaded
const reloaded = await importSet(codes, { recipes: (await db.query("SELECT id, name, recipe_code, yield_unit_code FROM public.menu_recipes")).rows });
check("pressing the button again adds nothing, before or after the page has reloaded",
  [again, reloaded].every((row) => row.recipes_added === 0 && row.ingredients_added === 0 && row.recipes_kept === codes.length), JSON.stringify([again, reloaded]));
const egg = await one("SELECT name, is_active, estimated_unit_cost_base AS cost, estimated_cost_note AS note FROM public.ingredients WHERE id = $1", [ingredientIds.egg]);
check("the shop's egg keeps its name and its own price, and is switched on because a recipe needs it",
  egg.name === "ไข่" && egg.is_active && Number(egg.cost) === 4 && egg.note === "ราคาที่ร้านกรอกเอง", JSON.stringify(egg));
const chicken = await one("SELECT name, estimated_unit_cost_base AS cost, estimated_cost_note AS note FROM public.ingredients WHERE id = $1", [ingredientIds.chicken]);
check("the shop's chicken had no price: it gets the estimate and where it came from", chicken.name === "อกไก่สด" && Number(chicken.cost) === 0.0875 && /กรมการค้าภายใน/.test(chicken.note), JSON.stringify(chicken));
const prices = await one("SELECT count(*) AS n, min(price) AS low FROM public.channel_menu_prices");
check("app prices are stored for the three apps", Number(prices.n) === STARTER_MENU.recipes.filter(isMenu).length * 3, JSON.stringify(prices));

console.log("== the cost on the website equals the cost in the database");
await db.query("UPDATE public.ingredients SET estimated_unit_cost_base = 4.75 WHERE id = $1", [ingredientIds.egg]);
const report = async (mode = "takeaway") => (await one("SELECT public.get_recipe_profit_report($1, $2) AS r", [ORG, mode])).r;
let menus = await report();
const off = [];
for (const recipe of STARTER_MENU.recipes.filter(isMenu)) {
  const row = menus.find((item) => item.recipe_name === recipe.name);
  const cost = recipeCost(STARTER_MENU, recipe);
  if (!row || !near(row.cost_per_serving, cost.total, 0.021) || !near(row.packaging_cost, cost.packaging) || Number(row.selling_price) !== recipe.price
    || row.has_packaging !== cost.packaging > 0) off.push([recipe.code, row?.cost_per_serving, cost.total]);
}
check(`all ${menus.length} menus cost the same before and after importing`, menus.length === STARTER_MENU.recipes.filter(isMenu).length && off.length === 0, JSON.stringify(off));
for (const recipe of STARTER_MENU.recipes.filter((item) => item.unit)) {
  const row = await one("SELECT cost_per_serving, total_cost FROM public.get_recipe_total_cost($1, 'takeaway')", [await recipeId(recipe.code)]);
  if (!near(row.total_cost, recipeCost(STARTER_MENU, recipe).food * recipe.yield, 0.05)) off.push([recipe.code, row.total_cost]);
}
check("so do the subrecipes", off.length === 0, JSON.stringify(off));
check("every cost is marked as an estimate", menus.every((row) => row.has_estimated_cost === true));
const kaprao = await recipeId("LL-M01");
check("and the books would see it as not complete", (await one("SELECT has_missing_cost_data AS m FROM public.get_recipe_total_cost($1, 'takeaway')", [kaprao])).m === true);
check("the box is counted for dine-in too (the shop sells boxes only)", (await report("dine_in")).find((row) => row.recipe_id === kaprao).has_packaging);
const nutrition = (await db.query("SELECT * FROM public.calculate_recipe_nutrition($1)", [kaprao])).rows;
const protein = nutrition.reduce((sum, row) => sum + Number(row.protein_g ?? 0), 0);
check("nutrition comes along (chicken and egg: 30-45 g of protein)", protein > 30 && protein < 45, String(protein));

console.log("== real prices replace the estimates");
const kilograms = await one("SELECT count(*) FILTER (WHERE base_unit_code <> 'pcs') AS bulk, (SELECT count(*) FROM public.ingredient_unit_conversions WHERE factor_to_base = 1000) AS ready FROM public.ingredients");
check("every ingredient by weight or volume can be received by the kilogram or litre", Number(kilograms.bulk) > 20 && kilograms.bulk === kilograms.ready, JSON.stringify(kilograms));
const receive = async (name, qty, unit, total) => db.query(
  "SELECT public.receive_stock($1, NULL, NULL, NULL, gen_random_uuid(), $2::jsonb) AS r",
  [WAREHOUSE, JSON.stringify([{ ingredient_id: await ingredientId(name), purchase_unit_code: unit, purchase_qty: qty, total_cost: total, lot_code: "L1", manufacture_date: null, expiry_date: "2027-06-30" }])]);
const before = Number((await report()).find((row) => row.recipe_id === kaprao).cost_per_serving);
e = await fails(() => receive("อกไก่สด", 2, "kg", 160));
check("stock is received with the normal function", !e, e?.message);
const line = async (name) => one("SELECT cost_source, unit_cost_base, line_cost FROM public.calculate_recipe_cost($1, 'takeaway') WHERE ingredient_name = $2", [kaprao, name]);
let chickenLine = await line("อกไก่สด");
check("the received price wins over the estimate", chickenLine?.cost_source === "current_stock_avg" && Number(chickenLine.unit_cost_base) === 0.08, JSON.stringify(chickenLine));
const after = Number((await report()).find((row) => row.recipe_id === kaprao).cost_per_serving);
check("and the menu gets cheaper by the difference (110 g / 95% x 0.0075)", near(before - after, 0.87, 0.02), `${before} -> ${after}`);
await db.query("UPDATE public.ingredients SET estimated_unit_cost_base = NULL WHERE name = 'ใบกะเพรา'");
const missing = (await report()).find((row) => row.recipe_id === kaprao);
check("an ingredient with no price at all still hides the cost", missing.cost_per_serving === null && missing.packaging_cost === null, JSON.stringify(missing));

console.log("== the recipe cost is the cost of the stock that production takes");
// 1 kg at 0.03 that expired and 1 kg at 0.05 that did not: production can only take the second lot.
await receive("กะหล่ำปลี โครงการหลวง", 1, "kg", 30);
await asAdmin();
const cabbage = await ingredientId("กะหล่ำปลี โครงการหลวง");
await db.exec("SET session_replication_role = replica");
await db.query("UPDATE public.inventory_lots SET expiry_date = current_date - 2, received_at = now() - interval '9 days' WHERE ingredient_id = $1", [cabbage]);
await db.exec("SET session_replication_role = DEFAULT");
await as(OWNER);
const costOf = async (id) => {
  const row = await one("SELECT (SELECT avg_unit_cost_base FROM public.ingredient_current_unit_cost WHERE ingredient_id = $1) AS avg, (SELECT unit_cost_base FROM public.ingredient_latest_unit_cost WHERE ingredient_id = $1) AS latest", [id]);
  return [row.avg === null ? null : Number(row.avg), Number(row.latest)];
};
check("with only expired stock left the last received price is used", JSON.stringify(await costOf(cabbage)) === "[null,0.03]", JSON.stringify(await costOf(cabbage)));
await db.query("SELECT public.receive_stock($1, NULL, NULL, NULL, gen_random_uuid(), $2::jsonb)", [WAREHOUSE, JSON.stringify([
  { ingredient_id: cabbage, purchase_unit_code: "kg", purchase_qty: 1, total_cost: 50, lot_code: "L2", manufacture_date: null, expiry_date: "2027-06-30" }])]);
check("an expired lot is not averaged in (0.05, not 0.04)", near((await costOf(cabbage))[0], 0.05, 1e-6), JSON.stringify(await costOf(cabbage)));
await asAdmin();
await db.exec(`INSERT INTO auth.users VALUES ('22222222-2222-2222-2222-222222222223'), ('22222222-2222-2222-2222-222222222224');
  INSERT INTO public.organization_members VALUES ('${OTHER}', '22222222-2222-2222-2222-222222222223', 'owner'), ('${ORG}', '22222222-2222-2222-2222-222222222224', 'kitchen')`);
const STRANGER = "22222222-2222-2222-2222-222222222223", COOK = "22222222-2222-2222-2222-222222222224";
await as(STRANGER);
check("another shop still sees none of these costs", Number((await one("SELECT count(*) AS n FROM public.ingredient_current_unit_cost")).n) === 0);

console.log("== closing purchase orders");
await as(OWNER);
const supplier = (await one("INSERT INTO public.suppliers (organization_id, name) VALUES ($1, 'ตลาดสด') RETURNING id", [ORG])).id;
const newOrder = async (names, status = "approved") => {
  await as(OWNER);
  const items = [];
  for (const name of names) items.push({ ingredient_id: await ingredientId(name), purchase_unit_code: "kg", ordered_qty: 2, unit_price: 100 });
  const id = (await one("SELECT public.create_purchase_order($1, $2, NULL, NULL, $3::jsonb) AS r", [WAREHOUSE, supplier, JSON.stringify(items)])).r.purchase_order_id;
  if (status !== "draft") await db.query("SELECT public.submit_purchase_order($1)", [id]);
  if (status === "approved") await db.query("SELECT public.approve_purchase_order($1)", [id]);
  return id;
};
const close = async (id) => (await one("SELECT public.close_purchase_order($1) AS r", [id])).r.status;
const stored = (id) => one("SELECT status, cancelled_by, cancelled_at IS NOT NULL AS timed FROM public.purchase_orders WHERE id = $1", [id]);
const receiveLines = async (id, lots, qty = 1) => {
  const lines = (await db.query("SELECT id FROM public.purchase_order_items WHERE purchase_order_id = $1 ORDER BY id", [id])).rows;
  return db.query("SELECT public.receive_purchase_order_stock($1, NULL, NULL, gen_random_uuid(), $2::jsonb)", [id, JSON.stringify(
    lots.map((lot_code, i) => ({ purchase_order_item_id: lines[i].id, purchase_qty: qty, lot_code, manufacture_date: null, expiry_date: "2027-06-30" })))]);
};
const draft = await newOrder(["กะหล่ำปลี โครงการหลวง"], "draft"), sent = await newOrder(["กะหล่ำปลี โครงการหลวง"], "submitted");
await as(STRANGER);
e = await fails(() => close(draft));
check("another shop's order is not found", e?.code === "P0002", e?.message);
await as(COOK);
e = await fails(() => close(draft));
check("the kitchen cannot close an order", e?.code === "42501", e?.message);
await as(BUYER);
e = await fails(() => close(sent));
check("purchasing cannot close an order that was sent", e?.code === "42501", e?.message);
check("purchasing cancels a draft", await close(draft) === "cancelled");
let closed = await stored(draft);
check("who cancelled it is stored", closed.status === "cancelled" && closed.cancelled_by === BUYER && closed.timed, JSON.stringify(closed));
await as(OWNER);
check("an owner cancels an order that was sent", await close(sent) === "cancelled");
e = await fails(() => close(sent));
check("a closed order cannot be closed again", e?.code === "22023", e?.message);
const partial = await newOrder(["กะหล่ำปลี โครงการหลวง", "อกไก่สด"]);
e = await fails(() => receiveLines(partial, ["2312", "2312"]));
check("two ingredients of one order may arrive with the same lot code", !e, e?.message);
const linked = await one("SELECT count(*) FILTER (WHERE received_qty_base = 1000) AS n FROM public.purchase_order_items WHERE purchase_order_id = $1", [partial]);
check("and each amount is stored on its own line", Number(linked.n) === 2, JSON.stringify(linked));
check("a partly received order is closed as received", await close(partial) === "received");
e = await fails(() => receiveLines(partial, ["2313"]));
check("nothing more can be received on it", /Only approved or partially received/.test(e?.message ?? ""), e?.message);
const twice = await newOrder(["กะหล่ำปลี โครงการหลวง", "กะหล่ำปลี โครงการหลวง"]);
e = await fails(() => receiveLines(twice, ["2314", "2314 "]));
check("the same ingredient twice still needs different lot codes", /Lot codes must be unique/.test(e?.message ?? ""), e?.message);
await close(twice);

console.log("== the stock unit of an ingredient");
await asAdmin();
await db.exec(`INSERT INTO public.ingredients (organization_id, name, base_unit_code) VALUES ('${ORG}', 'ของใหม่', 'g');
  INSERT INTO public.ingredient_unit_conversions (organization_id, ingredient_id, unit_code, factor_to_base) SELECT organization_id, id, 'kg', 1000 FROM public.ingredients WHERE name = 'ของใหม่'`);
const setUnit = (name, unit) => fails(() => db.query("UPDATE public.ingredients SET base_unit_code = $2 WHERE name = $1", [name, unit]));
e = await setUnit("ใบกะเพรา", "pcs");
check("it is locked while a recipe uses the ingredient", e?.code === "23514" && /recipe/.test(e.message), e?.message);
const open = await newOrder(["ของใหม่"], "draft");
e = await setUnit("ของใหม่", "ml");
check("and while a purchase order for it is open", e?.code === "23514" && /purchase order/.test(e.message), e?.message);
e = await fails(() => db.query("UPDATE public.ingredients SET notes = 'x', base_unit_code = 'g' WHERE name = 'ของใหม่'"));
check("other changes are still allowed", e === null, e?.message);
await close(open);
e = await setUnit("ของใหม่", "ml");
check("closing the order unlocks it", e === null, e?.message);

console.log("== renaming a supplier");
const folder = (await one("INSERT INTO public.price_compare_folders (organization_id, name) VALUES ($1, 'ผัก') RETURNING id", [ORG])).id;
for (const name of ["ตลาดสด", " ตลาดสด ", "ร้านอื่น"]) {
  await db.query("INSERT INTO public.price_quotes (organization_id, folder_id, source_name, price, pack_qty, unit_code) VALUES ($1, $2, $3, 10, 1, 'kg')", [ORG, folder, name]);
}
await as(BUYER);
await db.query("UPDATE public.suppliers SET name = 'ตลาดไท' WHERE id = $1", [supplier]);
const sources = (await db.query("SELECT source_name FROM public.price_quotes ORDER BY source_name")).rows.map((row) => row.source_name);
check("the price book follows the new name, other sources stay", sources.length === 3 && sources.filter((name) => name === "ตลาดไท").length === 2 && sources.includes("ร้านอื่น"), JSON.stringify(sources));
await as(OWNER);

console.log("== true cost items and settings");
const insertItem = (item, org = ORG) => db.query(
  `INSERT INTO public.true_cost_items (organization_id, description, basis, price, pack_qty, qty_used, skip_if_packaged, is_estimate, note)
   VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)`,
  [org, item.description, item.basis, item.price, item.pack_qty, item.qty_used, item.skip_if_packaged, item.is_estimate, item.note]);
for (const item of STARTER_COST_ITEMS) await insertItem(item);
check("the owner stores the starter items", Number((await one("SELECT count(*) AS n FROM public.true_cost_items")).n) === STARTER_COST_ITEMS.length);
e = await fails(() => insertItem(STARTER_COST_ITEMS[0]));
check("the same item cannot be added twice", e?.code === "23505", e?.message);
e = await fails(() => insertItem({ ...STARTER_COST_ITEMS[0], description: "x", pack_qty: 0 }));
check("a pack of zero pieces is refused", e?.code === "23514", e?.message);
e = await fails(() => insertItem(STARTER_COST_ITEMS[0], OTHER));
check("items cannot be written into another shop", e?.code === "42501", e?.message);
await db.query("INSERT INTO public.true_cost_settings (organization_id, boxes_per_month) VALUES ($1, 400)", [ORG]);
await as(BUYER);
check("purchasing staff see neither the items nor the settings",
  Number((await one("SELECT (SELECT count(*) FROM public.true_cost_items) + (SELECT count(*) FROM public.true_cost_settings) AS n")).n) === 0);
await asAdmin();
const audited = (await db.query("SELECT DISTINCT table_name FROM public.audit_log WHERE table_name LIKE 'true_cost%' ORDER BY 1")).rows.map((row) => row.table_name);
check("changes are in the audit log", JSON.stringify(audited) === '["true_cost_items","true_cost_settings"]', JSON.stringify(audited));
const label = await one("SELECT label FROM public.audit_log WHERE table_name = 'true_cost_items' ORDER BY id LIMIT 1");
check("with the item's name", label.label === STARTER_COST_ITEMS[0].description, JSON.stringify(label));

console.log("== expense categories");
await as(OWNER);
const spend = (category) => db.query("INSERT INTO public.expenses (organization_id, expense_date, category, description, amount) VALUES ($1, '2026-12-19', $2, 'x', 1) RETURNING id", [ORG, category]);
const refused = [];
for (const { value } of EXPENSE_CATEGORIES) if (await fails(() => spend(value))) refused.push(value);
check(`the database accepts all ${EXPENSE_CATEGORIES.length} categories on the expenses page`, refused.length === 0, refused.join(", "));
e = await fails(() => spend("snacks"));
check("and no other", e?.code === "23514" && /expenses_category_check/.test(e.message), e?.message);
const bill = (await spend("other")).rows[0].id;
const moved = (await db.query("UPDATE public.expenses SET category = 'supplies' WHERE id = $1 AND organization_id = $2 RETURNING id", [bill, ORG])).rows;
await asAdmin();
const history = await one("SELECT action, old_data ->> 'category' AS old, new_data ->> 'category' AS new FROM public.audit_log WHERE table_name = 'expenses' ORDER BY id DESC LIMIT 1");
check("a wrong category can be corrected, and the change is in the audit log",
  moved.length === 1 && JSON.stringify(history) === '{"action":"UPDATE","old":"other","new":"supplies"}', JSON.stringify(history));
await as(OWNER);
await db.query("SELECT public.set_accounting_lock($1, '2026-12-19')", [ORG]);
e = await fails(() => db.query("UPDATE public.expenses SET category = 'rent' WHERE id = $1", [bill]));
check("not in a closed accounting period", /closed through/.test(e?.message ?? ""), e?.message);
await db.query("SELECT public.set_accounting_lock($1, NULL)", [ORG]);
await asAdmin();

console.log("== scripts/audit-security.sql on the complete install");
const audit = (await db.query(readFileSync(resolve(root, "scripts/audit-security.sql"), "utf8"))).rows;
const failing = audit.filter((row) => row.status === "FAIL");
check("the first migration files are checked too", audit.find((row) => row.no === 59)?.status === "OK");
check("no FAIL row", audit.length > 10 && failing.length === 0, JSON.stringify(failing.map((row) => [row.no, row.detail])));

await db.exec("BEGIN; DROP TABLE public.channel_ratings; DROP TRIGGER suppliers_rename_price_quotes ON public.suppliers");
const holes = (await db.query(readFileSync(resolve(root, "scripts/audit-security.sql"), "utf8"))).rows;
await db.exec("ROLLBACK");
const hole = (no) => holes.find((row) => row.no === no);
check("the audit names the file that is missing", hole(59).status === "FAIL" && /202612090010/.test(hole(59).fix) && !/202612090009/.test(hole(59).fix)
  && hole(58).status === "FAIL" && hole(58).detail === "trigger suppliers_rename_price_quotes", JSON.stringify([hole(58), hole(59)]));

console.log(failures === 0 ? "\nALL PASSED" : `\n${failures} FAILED`);
process.exit(failures === 0 ? 0 : 1);
