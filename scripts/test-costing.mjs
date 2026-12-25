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

console.log("== 202612250001: two-step sign-in");
const SECOND_STEP = "202612250001_second_step_sign_in.sql";
await asAdmin();
/** Signed in as Supabase does it: who, and in `aal` whether the 6-digit code was given. `null`: a token without claims. */
const signIn = (user, aal) => db.exec(`RESET ROLE; SET app.uid = '${user}';
  SET request.jwt.claims = '${aal ? JSON.stringify({ sub: user, role: "authenticated", aal }) : ""}'; SET ROLE authenticated;`);
const relations = async (kinds) => (await db.query(`SELECT c.relname AS name FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
  WHERE n.nspname = 'public' AND c.relkind = ANY($1) ORDER BY 1`, [kinds])).rows.map((row) => row.name);
/** How many rows of each relation the current role sees, and their content. */
const contents = async (names) => Object.fromEntries((await db.query(names.map((name) =>
  `SELECT '${name}' AS name, count(*)::int AS n, md5(string_agg(x::text, '|' ORDER BY x::text)) AS hash FROM public."${name}" x`).join(" UNION ALL "))).rows
  .map((row) => [row.name, `${row.n} ${row.hash}`]));
const withRows = (seen) => Object.keys(seen).filter((name) => !seen[name].startsWith("0 "));
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
const readable = await relations(["r", "p", "v", "m"]), tables = await relations(["r", "p"]);
const seenBy = async (user, aal) => { await signIn(user, aal); return contents(readable); };
const enforced = async () => { await signIn(OWNER, "aal1"); return (await one("SELECT public.second_step_enforced() AS yes")).yes; };

const ownerSaw = await seenBy(OWNER, "aal1"), buyerSaw = await seenBy(BUYER, "aal1");
check("the test shop has rows in most tables and in every view", withRows(ownerSaw).length >= 25
  && (await relations(["v"])).every((name) => withRows(ownerSaw).includes(name)), `only ${withRows(ownerSaw).join(", ")}`);
await asAdmin();
await db.query("INSERT INTO auth.mfa_factors (user_id, factor_type, status) VALUES ($1, 'totp', 'unverified')", [OWNER]);
check("an app that was never confirmed changes nothing", same(await seenBy(OWNER, "aal1"), ownerSaw));
await asAdmin();
await db.exec("UPDATE auth.mfa_factors SET status = 'verified'");
const passwordOnly = withRows(await seenBy(OWNER, "aal1")), noClaims = withRows(await seenBy(OWNER, null));
check(`with only the password the owner sees no row of ${readable.length} tables and views`, passwordOnly.length === 0, passwordOnly.join(", "));
check("nor with a token that does not say how the sign-in was done", noClaims.length === 0, noClaims.join(", "));
check("after the code the owner sees everything as before", same(await seenBy(OWNER, "aal2"), ownerSaw));
check("an account without an app notices nothing", withRows(buyerSaw).length > 5 && same(await seenBy(BUYER, "aal1"), buyerSaw));

// Each call has to work after the code (and is rolled back): otherwise its refusal below could be a mistake in the call.
await asAdmin();
const cabbageLot = await one("SELECT id, remaining_qty_base AS qty FROM public.inventory_lots WHERE ingredient_id = $1 AND lot_code = 'L2'", [cabbage]);
await signIn(OWNER, "aal2");
const drafted = await newOrder(["กะหล่ำปลี โครงการหลวง"], "draft"), submitted = await newOrder(["กะหล่ำปลี โครงการหลวง"], "submitted"), approved = await newOrder(["กะหล่ำปลี โครงการหลวง"]);
await asAdmin();
const orderLine = (await one("SELECT id FROM public.purchase_order_items WHERE purchase_order_id = $1", [approved])).id;
const call = (name, ...args) => [name, () => db.query(`SELECT public.${name}(${args.map((_, i) => `$${i + 1}`).join(", ")})`,
  args.map((arg) => (arg !== null && typeof arg === "object" ? JSON.stringify(arg) : arg)))];
const key = () => crypto.randomUUID();
const lot = { purchase_qty: 1, lot_code: "MFA", manufacture_date: null, expiry_date: "2027-06-30" };
const reads = [
  call("get_finance_report", ORG, "2026-12-01", "2026-12-31"), call("get_cost_analysis_report", ORG, "2026-12-01", "2026-12-31"),
  call("get_production_cost_report", ORG, "2026-12-01", "2026-12-31"), call("get_recipe_profit_report", ORG, "takeaway"),
  call("get_sales_quantities", ORG, "2026-12-01", "2026-12-31"),
];
const writes = [
  call("receive_stock", WAREHOUSE, null, null, null, key(), [{ ...lot, ingredient_id: cabbage, purchase_unit_code: "kg", total_cost: 50 }]),
  call("save_menu_recipe_with_packaging", null, "สูตรทดสอบรหัส", null, null, null, 1, "serving", true, [{ ingredient_id: cabbage, quantity_base: 1, packaging_for: "all" }], [], 10),
  call("issue_stock", WAREHOUSE, cabbage, 1, "WASTE_OUT", "ทดสอบ", key()),
  call("record_stock_count", cabbageLot.id, cabbageLot.qty, 1, "ทดสอบ", key()),
  call("create_purchase_order", WAREHOUSE, supplier, null, null, [{ ingredient_id: cabbage, purchase_unit_code: "kg", ordered_qty: 1, unit_price: 1 }]),
  call("submit_purchase_order", drafted), call("approve_purchase_order", submitted), call("close_purchase_order", drafted),
  call("receive_purchase_order_stock", approved, null, null, key(), [{ ...lot, purchase_order_item_id: orderLine }]),
  call("save_daily_sales", ORG, "walkin", "2026-12-18", 1, 0, null, null, []),
  call("save_daily_sales_if_unchanged", ORG, "walkin", "2026-12-18", 1, 0, null, null, [], null),
  call("set_recipe_selling_price", kaprao, 1), call("set_accounting_lock", ORG, "2026-10-31"),
  ["insert into suppliers", () => db.query("INSERT INTO public.suppliers (organization_id, name) VALUES ($1, 'x')", [ORG])],
  ["insert into expenses", () => spend("other")],
];
const unusable = [], allowed = [];
for (const [name, run] of [...reads, ...writes]) {
  await db.exec("BEGIN");
  await signIn(OWNER, "aal2");
  const error = await fails(run);
  await db.exec("ROLLBACK");
  if (error) unusable.push(`${name}: ${error.message}`);
}
check(`after the code ${reads.length} reports and ${writes.length} ways to write work`, unusable.length === 0, unusable.join(" | "));
await asAdmin();
const untouched = await contents(tables);
await signIn(OWNER, "aal1");
for (const [name, run] of [...reads, ...writes]) if (!(await fails(run))) allowed.push(name);
for (const name of tables) { // rows that cannot be seen cannot be changed either
  for (const sql of [`UPDATE public."${name}" SET ${name === "units" ? "code = code" : "organization_id = organization_id"}`, `DELETE FROM public."${name}"`]) await fails(() => db.query(sql));
}
await asAdmin();
const changed = await contents(tables);
check("with only the password every one of them is refused", allowed.length === 0, allowed.join(", "));
check("and nothing was written, updated or deleted", same(changed, untouched), tables.filter((name) => changed[name] !== untouched[name]).join(", "));

// These two run as their owner and leave the check to the function they pass the work to.
const PASS_ON = { receive_stock: "private.receive_stock", save_menu_recipe_with_packaging: "public.save_menu_recipe" };
const definers = (await db.query(`SELECT p.proname AS name, p.prosrc AS source FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
  WHERE n.nspname = 'public' AND p.prosecdef AND p.prorettype <> 'trigger'::regtype AND has_function_privilege('authenticated', p.oid, 'EXECUTE')`)).rows;
const unguarded = definers.filter(({ name, source }) => !/has_org_role|is_org_member/.test(source) && !(PASS_ON[name] && source.includes(`${PASS_ON[name]}(`))).map((row) => row.name);
check(`all ${definers.length} functions that skip row security check the membership`, definers.length > 15 && unguarded.length === 0, unguarded.join(", "));
const passedTo = (await db.query("SELECT p.oid::regproc::text AS name, p.prosrc AS source FROM pg_proc p WHERE p.oid::regproc::text = ANY($1)",
  [["private.receive_stock", "save_menu_recipe"]])).rows;
check("so do the functions that two of them pass the work to", passedTo.length === 2 && passedTo.every((row) => /has_org_role|is_org_member/.test(row.source)), JSON.stringify(passedTo.map((row) => row.name)));

const baseOpen = (await db.query(`SELECT r.role || ' ' || p.oid::regprocedure AS open FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace, (VALUES ('anon'), ('authenticated')) r(role)
  WHERE n.nspname = 'private' AND p.proname IN ('has_org_role_base', 'is_org_member_base') AND has_function_privilege(r.role, p.oid, 'EXECUTE')`)).rows.map((row) => row.open);
await signIn(OWNER, "aal1");
e = await fails(() => db.query("SELECT private.is_org_member_base($1)", [ORG]));
check("the check without the second step cannot be called directly", baseOpen.length === 0 && e?.code === "42501", `${baseOpen.join(", ")} ${e?.message}`);

// A table made later is covered after running the file again, also when its policy lets a person in without asking the
// helper: the tables made by hand before the first migration may have such a policy.
await asAdmin();
await db.exec(`CREATE TABLE public.handmade_notes (organization_id uuid, user_id uuid); INSERT INTO public.handmade_notes VALUES ('${ORG}', '${OWNER}');
  ALTER TABLE public.handmade_notes ENABLE ROW LEVEL SECURITY; GRANT SELECT ON public.handmade_notes TO authenticated;
  CREATE POLICY own ON public.handmade_notes TO authenticated USING (user_id = auth.uid() OR private.is_org_member(organization_id))`);
const notes = async (aal) => { await signIn(OWNER, aal); return Number((await one("SELECT count(*) AS n FROM public.handmade_notes")).n); };
const auditSql = readFileSync(resolve(root, "scripts/audit-security.sql"), "utf8");
const auditRow = async (no) => { await asAdmin(); return (await db.query(auditSql)).rows.find((row) => row.no === no); };
const openTable = await notes("aal1"), auditOpenTable = await auditRow(60);
check("the audit names a table that the second step does not cover", openTable === 1 && auditOpenTable.status === "FAIL" && /handmade_notes/.test(auditOpenTable.detail)
  && /RUN-2026-12-25\.sql/.test(auditOpenTable.fix), JSON.stringify(auditOpenTable));
await asAdmin();
await db.exec(read(SECOND_STEP));
check("running the file again covers it", (await notes("aal1")) === 0 && (await notes("aal2")) === 1);
await asAdmin();
await db.exec("DROP TABLE public.handmade_notes");
const helpers = (await db.query(`SELECT p.proname AS name, p.prosrc AS source FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
  WHERE n.nspname = 'private' AND p.proname ~ '^(has_org_role|is_org_member)' ORDER BY 1`)).rows;
check("and does not wrap the check twice", helpers.length === 4 && helpers.every((row) => /second_step_done/.test(row.source) === !row.name.endsWith("_base")), JSON.stringify(helpers));

// A later file that brings back the old helper switches the second step off: the page and the audit have to say so.
check("the page is told that the second step is in place", (await enforced()) === true);
await asAdmin();
const original = (await one("SELECT pg_get_functiondef('private.has_org_role_base(uuid, text[])'::regprocedure) AS sql")).sql.replace("has_org_role_base", "has_org_role");
await db.exec(original);
const auditOverwritten = await auditRow(60);
check("and that it is not once a later file has replaced has_org_role", (await enforced()) === false
  && auditOverwritten.status === "FAIL" && /private\.has_org_role/.test(auditOverwritten.detail) && !/is_org_member/.test(auditOverwritten.detail), JSON.stringify(auditOverwritten));
await asAdmin();
await db.exec(read(SECOND_STEP));
check("running the file again puts it back", (await enforced()) === true && withRows(await seenBy(OWNER, "aal1")).length === 0
  && withRows(await seenBy(OWNER, "aal2")).length === withRows(ownerSaw).length);

const ownersLinked = await auditRow(61);
await db.exec("DELETE FROM auth.mfa_factors");
const ownersOpen = await auditRow(61);
check("the audit counts the owners without an app, and does not name them", /^1 /.test(ownersLinked.detail) && /^2 /.test(ownersOpen.detail)
  && ownersOpen.status === "REVIEW" && !/@|[0-9a-f]{8}-/.test(ownersOpen.detail), JSON.stringify([ownersLinked, ownersOpen]));
await db.exec(`BEGIN; CREATE FUNCTION public.peek() RETURNS bigint LANGUAGE sql SECURITY DEFINER SET search_path = '' AS 'SELECT count(*) FROM public.expenses';
  GRANT EXECUTE ON FUNCTION private.is_org_member_base(uuid) TO authenticated`);
const peek = await auditRow(62), baseGranted = await auditRow(60);
await db.exec("ROLLBACK");
const originalMember = (await one("SELECT pg_get_functiondef('private.is_org_member_base(uuid)'::regprocedure) AS sql")).sql.replace("is_org_member_base", "is_org_member");
await db.exec(`BEGIN; DROP POLICY second_step ON public.units; DROP POLICY second_step ON public.organization_members;
  DROP FUNCTION public.second_step_enforced(); DROP FUNCTION private.second_step_done() CASCADE;
  DROP FUNCTION private.has_org_role_base(uuid, text[]); DROP FUNCTION private.is_org_member_base(uuid)`);
await db.exec(original);
await db.exec(originalMember);
const neverRun = await auditRow(60);
await db.exec("ROLLBACK");
check("the audit points at a function that skips row security without a check", peek.status === "REVIEW" && peek.detail === "peek()", JSON.stringify(peek));
check("and at an old check that was opened", baseGranted.status === "FAIL" && /is_org_member_base/.test(baseGranted.detail), JSON.stringify(baseGranted));
check("a database without this file gets FAIL, not an error", neverRun.status === "FAIL" && ["second_step_done", "has_org_role", "is_org_member", "units", "organization_members"].every((name) => neverRun.detail.includes(name)), JSON.stringify(neverRun));
await db.exec("RESET request.jwt.claims");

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
