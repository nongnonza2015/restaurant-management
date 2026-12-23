// Sample data for `npm run preview`: a shop that has used the app for six weeks. Names, prices and sales are made up.
// Everything is stored with the same functions the pages call, signed in as the person who would do it; only the
// time stamps are moved back afterwards, because the functions always store "now".
import { randomUUID } from "node:crypto";
import { createBaseTables, migrations, readMigration } from "../base-tables.mjs";
import { importPayload, isMenu } from "../../lib/menu-set.ts";
import { STARTER_MENU } from "../../lib/starter-menu.ts";
import { STARTER_COST_ITEMS } from "../../lib/true-cost.ts";

export const ORG = "11111111-1111-4111-8111-111111111111";
const KITCHEN_STORE = "77777777-7777-4777-8777-777777777771", FREEZER = "77777777-7777-4777-8777-777777777772";
export const USERS = ["owner", "manager", "purchasing", "kitchen"].map((role, i) => ({
  id: `22222222-2222-4222-8222-22222222222${i + 1}`, role, email: `${role}@example.com`, password: "preview",
}));

const day = (iso, days) => new Date(Date.parse(`${iso}T00:00:00Z`) + days * 86_400_000).toISOString().slice(0, 10);

/** The same "random" numbers on every run, so two runs on one day show the same shop. */
function createRandom(seed) {
  let state = seed;
  return () => { state = (state * 1664525 + 1013904223) % 4294967296; return state / 4294967296; };
}

/**
 * Builds the shop. `until`: stop after this migration (part of its file name), to see pages without the newer ones.
 * `empty`: a shop on its first day, with accounts and a warehouse only.
 */
export async function createSampleShop(db, { until, empty } = {}) {
  await createBaseTables(db);
  const last = until ? migrations.findLastIndex((file) => file.includes(until)) : migrations.length - 1;
  if (last < 0) throw new Error(`No migration is called ${until}`);
  for (const file of migrations.slice(0, last + 1)) await db.exec(readMigration(file));

  const rows = async (sql, args = []) => (await db.query(sql, args)).rows;
  const as = (role) => db.exec(`RESET ROLE; SET app.uid = '${USERS.find((user) => user.role === role).id}'; SET ROLE authenticated;`);
  const asAdmin = () => db.exec("RESET ROLE");
  const call = async (name, args) => (await rows(
    `SELECT to_jsonb(r) AS result FROM public.${name}(${Object.keys(args).map((arg, i) => `${arg} => $${i + 1}`).join(", ")}) r`, Object.values(args)))[0]?.result;
  const insert = async (table, row) => (await rows(
    `INSERT INTO public.${table} (${Object.keys(row).join(", ")}) VALUES (${Object.keys(row).map((_, i) => `$${i + 1}`).join(", ")}) RETURNING *`, Object.values(row)))[0];
  /** Everything stored since the last call happened `days` ago. */
  const happened = async (days) => {
    await asAdmin();
    await db.exec("SET session_replication_role = replica"); // stock history cannot be changed any other way
    for (const [table, column] of [["stock_movements", "created_at"], ["inventory_lots", "received_at"], ["production_batches", "created_at"], ["purchase_orders", "created_at"], ["audit_log", "at"]]) {
      await db.exec(`UPDATE public.${table} SET ${column} = now() - interval '${days} days' WHERE ${column} > now() - interval '1 hour'`);
    }
    await db.exec("SET session_replication_role = DEFAULT");
  };

  const today = (await rows("SELECT (now() AT TIME ZONE 'Asia/Bangkok')::date::text AS d"))[0].d;
  await db.exec(`
    INSERT INTO auth.users VALUES ${USERS.map((user) => `('${user.id}')`).join(", ")};
    INSERT INTO public.organization_members VALUES ${USERS.map((user) => `('${ORG}', '${user.id}', '${user.role}')`).join(", ")};
    INSERT INTO public.warehouses (id, organization_id, name) VALUES ('${KITCHEN_STORE}', '${ORG}', 'ครัวหลัก'), ('${FREEZER}', '${ORG}', 'ตู้แช่แข็ง');`);
  if (empty) return;

  // ---- items, menus, suppliers
  await as("owner");
  const categoryIds = {};
  for (const name of new Set(STARTER_MENU.ingredients.map((item) => item.group))) {
    categoryIds[name] = (await insert("ingredient_categories", { organization_id: ORG, name })).id;
  }
  if (last >= migrations.findIndex((file) => file.includes("true_cost_and_menu_set"))) {
    const { p_ingredients, p_recipes } = importPayload(STARTER_MENU, STARTER_MENU.recipes.map((recipe) => recipe.code), { categoryIds });
    await call("import_menu_set", { p_organization_id: ORG, p_ingredients, p_recipes });
    for (const item of STARTER_COST_ITEMS) {
      const { description, basis, price, pack_qty, qty_used, skip_if_packaged, is_estimate, note } = item;
      await insert("true_cost_items", { organization_id: ORG, description, basis, price, pack_qty, qty_used, skip_if_packaged, is_estimate, note });
    }
  } else throw new Error("The sample menus need migration 202612190002 or later");
  const items = Object.fromEntries((await rows("SELECT id, name FROM public.ingredients")).map((row) => [STARTER_MENU.ingredients.find((item) => item.name === row.name).key, row.id]));
  const recipes = Object.fromEntries((await rows("SELECT id, recipe_code FROM public.menu_recipes")).map((row) => [row.recipe_code, row.id]));
  await db.query("UPDATE public.ingredients SET min_stock_qty = 5000 WHERE id = ANY($1)", [[items.rice, items.chicken, items.pork_mince]]);
  await db.query("UPDATE public.ingredients SET min_stock_qty = 60 WHERE id = ANY($1)", [[items.egg, items.box]]);

  const suppliers = {};
  for (const [key, name, contact_name, phone] of [
    ["meat", "ร้านเนื้อสดตัวอย่าง", "คุณเอ", "080-000-0001"],
    ["market", "ตลาดสดตัวอย่าง แผงผัก", null, null],
    ["store", "ห้างค้าส่งตัวอย่าง", "ฝ่ายขาย", "02-000-0002"],
    ["pack", "ร้านบรรจุภัณฑ์ตัวอย่าง", "คุณบี", "080-000-0003"],
  ]) suppliers[key] = (await insert("suppliers", { organization_id: ORG, name, contact_name, phone })).id;

  // ---- stock: received, bought with purchase orders, cooked, counted, thrown away
  let lots = 0;
  const nextLot = () => `LOT-${String(++lots).padStart(3, "0")}`;
  const receive = (supplier, warehouse, list) => call("receive_stock", {
    p_warehouse_id: warehouse, p_supplier_id: suppliers[supplier], p_supplier_invoice_no: `INV-${randomUUID().slice(0, 4)}`, p_notes: null, p_idempotency_key: randomUUID(),
    p_items: list.map(([key, qty, unit, total, keeps]) => ({
      ingredient_id: items[key], purchase_unit_code: unit, purchase_qty: qty, total_cost: total, lot_code: nextLot(), manufacture_date: null, expiry_date: day(today, keeps),
    })),
  });
  const order = async (role, supplier, expected, list) => (await call("create_purchase_order", {
    p_warehouse_id: KITCHEN_STORE, p_supplier_id: suppliers[supplier], p_expected_delivery_date: expected, p_notes: null,
    p_items: list.map(([key, qty, unit, price]) => ({ ingredient_id: items[key], purchase_unit_code: unit, ordered_qty: qty, unit_price: price })),
  }, await as(role)));
  const cook = (code, servings) => call("record_production", {
    p_warehouse_id: KITCHEN_STORE, p_recipe_id: recipes[code], p_servings: servings, p_notes: null, p_idempotency_key: randomUUID(), p_service_mode: "takeaway",
  });
  const receiveOrder = async (id, share, keeps) => {
    const lines = await rows("SELECT id, ordered_qty FROM public.purchase_order_items WHERE purchase_order_id = $1", [id]);
    return call("receive_purchase_order_stock", {
      p_purchase_order_id: id, p_supplier_invoice_no: `INV-${randomUUID().slice(0, 4)}`, p_notes: null, p_idempotency_key: randomUUID(),
      p_items: lines.map((line) => ({ purchase_order_item_id: line.id, purchase_qty: Number(line.ordered_qty) * share, lot_code: nextLot(), manufacture_date: null, expiry_date: day(today, keeps) })),
    });
  };
  const idOf = (result) => result.purchase_order_id ?? result.id;

  await as("purchasing");
  await receive("store", KITCHEN_STORE, [["rice", 20, "kg", 860, 300], ["riceberry", 5, "kg", 345, 300], ["oil", 5, "l", 348, 300], ["fish_sauce", 1.4, "l", 54, 400],
    ["soy", 0.9, "l", 255, 200], ["oyster", 1.05, "kg", 249, 200], ["erythritol", 1, "kg", 175, 500], ["curry_paste", 1, "kg", 110, 120], ["tamarind", 1, "kg", 85, 60],
    ["pepper", 0.5, "kg", 172, 300], ["chili_flakes", 0.5, "kg", 95, 200], ["roasted_rice", 0.5, "kg", 65, 90], ["garlic", 2, "kg", 205, 20], ["shallot", 1, "kg", 98, 20]]);
  await receive("pack", KITCHEN_STORE, [["box", 200, "pcs", 512, 900], ["cutlery", 200, "pcs", 338, 900], ["cup", 100, "pcs", 109, 900]]);
  await happened(24);

  const first = idOf(await order("purchasing", "meat", day(today, 1), [["chicken", 12, "kg", 84], ["pork_mince", 6, "kg", 130], ["egg", 120, "pcs", 4.6]]));
  await call("submit_purchase_order", { p_purchase_order_id: first });
  await as("owner");
  await call("approve_purchase_order", { p_purchase_order_id: first });
  await as("purchasing");
  await receiveOrder(first, 1, 12);
  await receive("market", KITCHEN_STORE, [["cabbage", 5, "kg", 290, 9], ["carrot", 2, "kg", 230, 9], ["cucumber", 2, "kg", 68, 2], ["basil", 1, "kg", 98, 1], ["chili", 0.5, "kg", 48, 5],
    ["long_bean", 2, "kg", 155, 3], ["onion", 2, "kg", 95, 15], ["spring_onion", 0.5, "kg", 42, 2], ["coriander", 0.5, "kg", 78, 2]]);
  await receive("meat", FREEZER, [["pork_neck", 4, "kg", 520, 40], ["shrimp", 2, "kg", 430, 40]]);
  await happened(6);

  await as("kitchen");
  for (const [code, servings] of [["LL-M01", 12], ["LL-M02", 8], ["LL-M12", 6]]) await cook(code, servings);
  await happened(4);
  await as("kitchen");
  for (const [code, servings] of [["LL-M01", 10], ["LL-M06", 6], ["LL-M04", 5]]) await cook(code, servings);
  await call("issue_stock", { p_warehouse_id: KITCHEN_STORE, p_ingredient_id: items.basil, p_qty_base: 120, p_movement_type: "WASTE_OUT", p_reason: "ใบช้ำ", p_idempotency_key: randomUUID() });
  await happened(1);
  await as("kitchen");
  await cook("LL-M02", 5);
  await as("manager");
  const [lot] = await rows("SELECT id, remaining_qty_base::float8 AS qty FROM public.inventory_lots WHERE ingredient_id = $1 AND remaining_qty_base > 0", [items.egg]);
  await call("record_stock_count", { p_lot_id: lot.id, p_expected_qty: lot.qty, p_counted_qty: lot.qty - 2, p_reason: "นับจริง แตก 2 ฟอง", p_request_id: randomUUID() });

  // Chicken bought in a hurry at the market costs more than usual: the dashboard warns about it.
  await as("purchasing");
  await receive("market", KITCHEN_STORE, [["chicken", 2, "kg", 196, 5]]);
  const partial = idOf(await order("purchasing", "store", day(today, 1), [["rice", 10, "kg", 43], ["oil", 5, "l", 69]]));
  await call("submit_purchase_order", { p_purchase_order_id: partial });
  await as("owner");
  await call("approve_purchase_order", { p_purchase_order_id: partial });
  await as("purchasing");
  await receiveOrder(partial, 0.5, 200);
  const waiting = idOf(await order("purchasing", "meat", day(today, 1), [["chicken", 10, "kg", 85], ["pork_neck", 3, "kg", 129]]));
  await call("submit_purchase_order", { p_purchase_order_id: waiting });
  await as("owner");
  await call("approve_purchase_order", { p_purchase_order_id: waiting });
  const asked = idOf(await order("purchasing", "pack", day(today, 3), [["box", 100, "pcs", 2.58], ["cup", 100, "pcs", 1.09]]));
  await call("submit_purchase_order", { p_purchase_order_id: asked });
  await order("purchasing", "market", day(today, 2), [["cabbage", 3, "kg", 58]]);

  // ---- selling prices, sales, payouts
  await as("owner");
  await call("save_sales_channel_settings", {
    p_organization_id: ORG, p_prices: [],
    p_settings: [{ channel: "lineman", gp_percent: 32.1 }, { channel: "grab", gp_percent: 32.1 }, { channel: "shopee", gp_percent: 30 }],
  });
  const random = createRandom(20261223);
  const menus = STARTER_MENU.recipes.filter(isMenu);
  const popular = ["LL-M01", "LL-M01", "LL-M02", "LL-M02", "LL-M06", "LL-M07", "LL-M08", "LL-M12", "LL-M04", "LL-M13", "LL-M05", "LL-M09", "LL-A01"];
  for (let ago = 42; ago >= 0; ago--) {
    const date = day(today, -ago);
    const weekday = new Date(`${date}T00:00:00Z`).getUTCDay();
    const busy = (weekday === 0 || weekday === 6 ? 0.6 : 1) * (1 + (42 - ago) / 90);
    for (const [channel, share, since] of [["lineman", 1, 42], ["grab", 0.6, 42], ["shopee", 0.3, 25], ["walkin", 0.5, 14]]) {
      if (ago > since || (ago === 0 && channel !== "walkin") || random() < 0.06) continue;
      const boxes = Math.max(1, Math.round(9 * share * busy * (0.6 + random() * 0.8)));
      const sold = {};
      for (let i = 0; i < boxes; i++) { const code = popular[Math.floor(random() * popular.length)]; sold[code] = (sold[code] ?? 0) + 1; }
      await call("save_daily_sales", {
        p_organization_id: ORG, p_channel: channel, p_sale_date: date, p_order_count: Math.max(1, Math.round(boxes / 1.5)),
        p_shop_discount: channel !== "walkin" && random() < 0.4 ? Math.round(boxes * 6) : 0, p_payout_amount: null, p_note: null,
        p_items: Object.entries(sold).map(([code, quantity]) => {
          const menu = menus.find((item) => item.code === code);
          return { recipe_id: recipes[code], quantity, unit_price: channel === "walkin" ? menu.price : menu.appPrice };
        }),
      });
    }
  }
  for (const weeks of [4, 3]) {
    const from = day(today, -7 * weeks), to = day(from, 6);
    const [{ net }] = await rows("SELECT sum(net_received)::float8 AS net FROM public.daily_sales_summaries WHERE channel = 'lineman' AND sale_date BETWEEN $1 AND $2", [from, to]);
    await call("reconcile_payout", {
      p_organization_id: ORG, p_channel: "lineman", p_period_start: from, p_period_end: to, p_received_on: day(to, 3), p_amount: Math.round(net * (weeks === 4 ? 0.98 : 1) * 100) / 100, p_note: null,
    });
  }

  // ---- expenses, marketing, prices compared
  const monthStart = `${today.slice(0, 7)}-01`;
  for (const start of [day(monthStart, -30), monthStart]) {
    for (const [offset, category, description, amount] of [[0, "rent", "ค่าเช่าครัว", 6000], [2, "labor", "ค่าแรงผู้ช่วย", 4500], [5, "utilities", "ค่าไฟ", 1280], [5, "utilities", "ค่าน้ำ", 210],
      [8, "gas", "แก๊สหุงต้ม 15 กก.", 423], [12, "marketing", "ค่าโฆษณาในแอป", 600]]) {
      if (day(start, offset) <= today) await insert("expenses", { organization_id: ORG, expense_date: day(start, offset), category, description, amount });
    }
  }
  await insert("promotions", { organization_id: ORG, name: "ลด 20 บาท เมื่อสั่ง 2 กล่อง", channel: "lineman", kind: "discount", start_date: day(today, -10), end_date: day(today, -4) });
  await insert("promotions", { organization_id: ORG, name: "ส่งฟรีสัปดาห์สิ้นปี", channel: null, kind: "free_delivery", start_date: day(today, -1), end_date: day(today, 5) });
  for (const [channel, ago, rating, review_count] of [["lineman", 30, 4.6, 18], ["lineman", 5, 4.8, 41], ["grab", 30, 4.4, 9], ["grab", 5, 4.5, 20]]) {
    await insert("channel_ratings", { organization_id: ORG, channel, rated_on: day(today, -ago), rating, review_count });
  }
  await insert("menu_price_promotions", { organization_id: ORG, recipe_id: recipes["LL-M01"], channel: "lineman", start_date: day(today, -2), end_date: day(today, 4), price: 109 });

  for (const [name, key, quotes] of [
    ["อกไก่", "chicken", [["supplier", "ร้านเนื้อสดตัวอย่าง", 85, 1, "kg", null], ["supplier", "ร้านเนื้อสดตัวอย่าง", 80, 1, "kg", 10], ["wholesale", "ห้างค้าส่งตัวอย่าง", 172, 2, "kg", null], ["market", "ตลาดสดใกล้ร้าน", 90, 1, "kg", null]]],
    ["หมูสับ", "pork_mince", [["supplier", "ร้านเนื้อสดตัวอย่าง", 130, 1, "kg", null], ["wholesale", "ห้างค้าส่งตัวอย่าง", 127, 1, "kg", null]]],
    ["ไข่ไก่", "egg", [["supplier", "ร้านเนื้อสดตัวอย่าง", 138, 30, "pcs", null], ["wholesale", "ห้างค้าส่งตัวอย่าง", 129, 30, "pcs", 4]]],
    ["ข้าวหอมมะลิ", "rice", [["wholesale", "ห้างค้าส่งตัวอย่าง", 215, 5, "kg", null]]],
    ["กล่องชานอ้อย", "box", [["supplier", "ร้านบรรจุภัณฑ์ตัวอย่าง", 129, 50, "pcs", null], ["online", "ร้านออนไลน์ตัวอย่าง", 240, 100, "pcs", null]]],
  ]) {
    const folder = await insert("price_compare_folders", { organization_id: ORG, name, ingredient_id: items[key] });
    for (const [source_type, source_name, price, pack_qty, unit_code, min_order_qty] of quotes) {
      await insert("price_quotes", { organization_id: ORG, folder_id: folder.id, source_type, source_name, price, pack_qty, unit_code, observed_on: day(today, -3), ...(min_order_qty ? { min_order_qty } : {}) });
    }
  }
  await asAdmin();
  // One lot that is past its date, which receiving would have refused.
  await db.query("UPDATE public.inventory_lots SET expiry_date = $1 WHERE ingredient_id = $2", [day(today, -1), items.coriander]);
}
