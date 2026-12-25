// Regression tests for the money-related SQL, run in an in-memory Postgres (PGlite).
//
//   npm run test:sql
//
// The real base tables (organizations, ingredients, ...) are not in this repo, so the
// handful this test touches are stubbed below. The migrations under test are the real files.
import { PGlite } from "@electric-sql/pglite";
import { btree_gist } from "@electric-sql/pglite/contrib/btree_gist";
import { readdirSync, readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const read = (f) => readFileSync(resolve(root, "supabase/migrations", f), "utf8");

const db = new PGlite({ extensions: { btree_gist } });
let failures = 0;
const check = (name, ok, extra = "") => {
  console.log(`${ok ? "PASS" : "FAIL"}  ${name}${!ok && extra ? "  -> " + extra : ""}`);
  if (!ok) failures++;
};
const fails = async (fn) => {
  try { await fn(); return null; } catch (e) { return e; }
};
const near = (a, b) => Math.abs(Number(a) - b) < 0.005;

// Every menu costs 10 baht: recipe costing itself is tested in test-costing.mjs.
const fixedRecipeCost = `CREATE FUNCTION public.get_recipe_total_cost(p uuid, m text)
    RETURNS TABLE (cost_per_serving numeric, has_missing_cost_data boolean) LANGUAGE sql
    AS $$ SELECT 10::numeric, false $$;`;

await db.exec(`
  CREATE ROLE anon; CREATE ROLE authenticated;
  CREATE SCHEMA auth;
  CREATE TABLE auth.users (id uuid PRIMARY KEY);
  CREATE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql STABLE
    AS $$ SELECT nullif(current_setting('app.uid', true), '')::uuid $$;
  CREATE SCHEMA private;
  CREATE FUNCTION private.has_org_role(o uuid, roles text[]) RETURNS boolean LANGUAGE sql STABLE
    AS $$ SELECT current_setting('app.role', true) = ANY(roles)
      AND (NULLIF(current_setting('app.organization_id', true), '') IS NULL
        OR o = NULLIF(current_setting('app.organization_id', true), '')::uuid) $$;
  CREATE TABLE public.menu_recipes (
    organization_id uuid NOT NULL, id uuid NOT NULL, name text NOT NULL, is_active boolean NOT NULL DEFAULT true,
    PRIMARY KEY (organization_id, id));
  ${fixedRecipeCost}
  CREATE TABLE public.ingredients (
    organization_id uuid NOT NULL, id uuid NOT NULL, name text, base_unit_code text NOT NULL DEFAULT 'g',
    PRIMARY KEY (organization_id, id));
  CREATE TABLE public.inventory_lots (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(), organization_id uuid NOT NULL, ingredient_id uuid NOT NULL);
  CREATE TABLE public.stock_receipts (organization_id uuid, id uuid, received_at timestamptz, supplier_id uuid);
  CREATE TABLE public.stock_receipt_items (organization_id uuid, receipt_id uuid, total_cost numeric);
`);

const org = "11111111-1111-1111-1111-111111111111";
const user = "22222222-2222-2222-2222-222222222222";
const menu = "33333333-3333-3333-3333-333333333333";
await db.exec(`
  INSERT INTO auth.users VALUES ('${user}');
  INSERT INTO public.menu_recipes (organization_id, id, name) VALUES ('${org}', '${menu}', 'Test menu');
  SET app.uid = '${user}'; SET app.role = 'owner';
`);

// Same order as production.
for (const f of [
  "202612090002_sales_and_accounting.sql",
  "202612090006_sales_history.sql",
  "202612090007_shopee_channel.sql",
  "202612090008_atomic_channel_settings.sql",
]) await db.exec(read(f));

const save = (channel, date, payout, qty = 1, discount = 0) =>
  db.query(
    `SELECT public.save_daily_sales($1, $2, $3, 5, $4, $5, NULL, $6::jsonb) AS r`,
    [org, channel, date, discount, payout,
      JSON.stringify(qty ? [{ recipe_id: menu, quantity: qty, unit_price: 100 }] : [])],
  );

console.log("== 0011: GP guard");
let e = await fails(() => save("lineman", "2026-12-01", null));
check("(baseline, before 0011) unset GP is silently treated as 0%", e === null);
await db.exec(`DELETE FROM public.daily_sales_summaries`);

await db.exec(read("202612090011_harden_sales_and_units.sql"));
await db.exec(read("202612090011_harden_sales_and_units.sql"));
check("0011 runs twice without error", true);

e = await fails(() => save("lineman", "2026-12-02", null));
check("unset GP, no payout, items -> rejected", !!e && /GP is not set/.test(e.message), e?.message);

let r = (await save("lineman", "2026-12-02", 70)).rows[0].r;
check("unset GP + real payout -> accepted, net = payout", near(r.net_received, 70), JSON.stringify(r));

console.log("== 0012: walk-in channel + explicit GP 0");
e = await fails(() => save("walkin", "2026-12-05", null));
check("(baseline, before 0012) walk-in is not a known channel", !!e && /Invalid daily sales/.test(e.message), e?.message);

await db.exec(read("202612090012_walkin_channel.sql"));
await db.exec(read("202612090012_walkin_channel.sql"));
check("0012 runs twice without error", true);

r = (await save("walkin", "2026-12-05", null, 2, 20)).rows[0].r;
check("walk-in with no GP row is accepted, net = gross - discount (200 - 20)", near(r.net_received, 180), JSON.stringify(r));

e = await fails(() => save("shopee", "2026-12-05", null));
check("an app with unset GP is still refused", !!e && /GP is not set/.test(e.message), e?.message);

const settings = (list) => db.query(
  `SELECT public.save_sales_channel_settings($1, $2::jsonb, '[]'::jsonb)`, [org, JSON.stringify(list)]);
await settings([{ channel: "shopee", gp_percent: 0 }]);
r = (await save("shopee", "2026-12-05", null, 1)).rows[0].r;
check("an explicit GP of 0 is accepted for an app (net = gross)", near(r.net_received, 100), JSON.stringify(r));

await settings([{ channel: "walkin", gp_percent: 2.5 }]);
r = (await save("walkin", "2026-12-06", null, 4)).rows[0].r;
check("a walk-in fee % (card/QR) is applied like a GP (400 - 10 = 390)", near(r.net_received, 390), JSON.stringify(r));

e = await fails(() => settings([{ channel: "facebook", gp_percent: 5 }]));
check("unknown channels are still refused", !!e && /Invalid sales channel/.test(e.message), e?.message);
await settings([{ channel: "walkin", gp_percent: null }, { channel: "shopee", gp_percent: null }]);
await db.exec(`DELETE FROM public.daily_sales_summaries WHERE sale_date IN ('2026-12-05', '2026-12-06')`);

console.log("== 0013: payout reconciliation");
await db.exec(read("202612090013_payout_reconciliation.sql"));
await db.exec(read("202612090013_payout_reconciliation.sql"));
check("0013 runs twice without error", true);

await settings([{ channel: "lineman", gp_percent: 30 }, { channel: "grab", gp_percent: 32.1 }]);
const reconcile = (channel, from, to, received, amount) => db.query(
  `SELECT public.reconcile_payout($1, $2, $3, $4, $5, $6, NULL) AS r`, [org, channel, from, to, received, amount]);
const days = async (channel, from, to) => (await db.query(
  `SELECT sale_date::text AS d, net_received::numeric AS n, payout_batch_id AS b
   FROM public.daily_sales_summaries WHERE channel = $1 AND sale_date BETWEEN $2 AND $3 ORDER BY sale_date`,
  [channel, from, to])).rows;

await save("lineman", "2026-11-02", null, 1);
await save("lineman", "2026-11-03", null, 2);
await save("lineman", "2026-11-04", null, 3);
let rows = await days("lineman", "2026-11-02", "2026-11-04");
check("before reconciling, days hold the GP estimate (70 + 140 + 210)",
  near(rows.reduce((t, x) => t + Number(x.n), 0), 420), JSON.stringify(rows));

r = (await reconcile("lineman", "2026-11-02", "2026-11-04", "2026-11-10", 400)).rows[0].r;
check("result reports expected 420, received 400, difference -20, 3 days",
  near(r.expected_amount, 420) && near(r.amount, 400) && near(r.difference, -20) && r.days === 3, JSON.stringify(r));
rows = await days("lineman", "2026-11-02", "2026-11-04");
check("the transfer is spread over the days and adds up exactly (400.00)",
  near(rows.reduce((t, x) => t + Number(x.n), 0), 400) && rows.every((x) => x.b === r.batch_id), JSON.stringify(rows));
check("spread is proportional to the estimate (66.67 / 133.33 / 200.00)",
  near(rows[0].n, 66.67) && near(rows[1].n, 133.33) && near(rows[2].n, 200), JSON.stringify(rows));

e = await fails(() => save("lineman", "2026-11-03", null, 5));
check("a confirmed day cannot be re-saved", !!e && /confirmed payout/.test(e.message), e?.message);
e = await fails(() => save("lineman", "2026-11-03", null, 0));
check("a confirmed day cannot be cleared", !!e && /confirmed payout/.test(e.message), e?.message);
e = await fails(() => db.exec(`DELETE FROM public.daily_sales_summaries WHERE sale_date = '2026-11-02' AND channel = 'lineman'`));
check("a confirmed day cannot be deleted directly either", !!e && /confirmed payout/.test(e.message), e?.message);

await save("lineman", "2026-11-05", 90, 1);
e = await fails(() => reconcile("lineman", "2026-11-02", "2026-11-05", "2026-11-10", 100));
check("days already confirmed or with a typed payout are not counted again",
  !!e && /No unreconciled sales/.test(e.message), e?.message);

await save("grab", "2026-11-12", null, 1);
await save("grab", "2026-11-13", null, 1);
await save("grab", "2026-11-14", null, 1);
r = (await reconcile("grab", "2026-11-12", "2026-11-14", "2026-11-20", 100)).rows[0].r;
rows = await days("grab", "2026-11-12", "2026-11-14");
check("rounding cents land on one day so the total is exactly 100.00",
  near(rows.reduce((t, x) => t + Number(x.n), 0), 100), JSON.stringify(rows));

const nov = (await db.query(`SELECT public.get_finance_report($1, '2026-11-01', '2026-11-30') AS r`, [org])).rows[0].r.totals;
check("reports use the real money (400 + 90 + 100 = 590)", near(nov.net_received, 590), JSON.stringify(nov));

e = await fails(() => reconcile("lineman", "2026-11-02", "2026-11-04", "2026-11-01", 100));
check("a transfer cannot arrive before its period starts", !!e && /Invalid payout/.test(e.message), e?.message);
e = await fails(() => reconcile("walkin", "2026-11-02", "2026-11-04", "2026-11-10", 100));
check("walk-in sales have no payouts", !!e && /Invalid payout/.test(e.message), e?.message);

await db.exec(`SET app.role = 'kitchen'`);
e = await fails(() => reconcile("lineman", "2026-11-02", "2026-11-04", "2026-11-10", 100));
check("kitchen cannot reconcile payouts", !!e && /owners and managers/.test(e.message), e?.message);
e = await fails(() => db.query(`SELECT public.delete_payout_batch($1, $2)`, [org, r.batch_id]));
check("kitchen cannot remove a payout either", !!e && /owners and managers/.test(e.message), e?.message);
await db.exec(`SET app.role = 'owner'`);

const batchLineman = (await db.query(
  `SELECT id FROM public.payout_batches WHERE channel = 'lineman'`)).rows[0].id;
r = (await db.query(`SELECT public.delete_payout_batch($1, $2) AS r`, [org, batchLineman])).rows[0].r;
rows = await days("lineman", "2026-11-02", "2026-11-04");
check("removing a payout restores each day's own estimate (70 / 140 / 210) and unlocks it",
  r.days === 3 && near(rows[0].n, 70) && near(rows[1].n, 140) && near(rows[2].n, 210) && rows.every((x) => x.b === null),
  JSON.stringify([r, rows]));
r = (await save("lineman", "2026-11-03", null, 5)).rows[0].r;
check("an unlocked day can be edited again (500 x 0.70 = 350)", near(r.net_received, 350), JSON.stringify(r));
e = await fails(() => db.query(`SELECT public.delete_payout_batch($1, $2)`, [org, batchLineman]));
check("removing the same payout twice is refused", !!e && /not found/.test(e.message), e?.message);

await db.exec(`DELETE FROM public.daily_sales_summaries WHERE sale_date >= '2026-11-01' AND sale_date <= '2026-11-30' AND payout_batch_id IS NULL`);
await db.exec(`SET app.payout_reconcile = 'on'; DELETE FROM public.daily_sales_summaries WHERE sale_date >= '2026-11-01' AND sale_date <= '2026-11-30'; SET app.payout_reconcile = 'off'; DELETE FROM public.payout_batches;`);
await settings([{ channel: "lineman", gp_percent: null }, { channel: "grab", gp_percent: null }]);

console.log("== 0014: audit log + period close");
await db.exec(read("202612090014_audit_log_and_period_close.sql"));
await db.exec(read("202612090014_audit_log_and_period_close.sql"));
check("0014 runs twice without error", true);

const audit = async (table) => (await db.query(
  `SELECT action, label, old_data, new_data FROM public.audit_log WHERE table_name = $1 ORDER BY id`, [table])).rows;
await db.exec(`DELETE FROM public.audit_log`);

await settings([{ channel: "grab", gp_percent: 35 }]);
await settings([{ channel: "grab", gp_percent: 40 }]);
let a = await audit("sales_channel_settings");
check("a GP change is logged with the old and the new value",
  a.length === 2 && a[1].action === "UPDATE" && Number(a[1].old_data.gp_percent) === 35 && Number(a[1].new_data.gp_percent) === 40,
  JSON.stringify(a));

await save("grab", "2026-11-20", null, 1);
a = await audit("daily_sales_summaries");
check("a new sales day produces one log row (no empty INSERT row)",
  a.length === 1 && a[0].action === "UPDATE" && Number(a[0].new_data.gross_amount) === 100, JSON.stringify(a));
await save("grab", "2026-11-20", null, 2);
a = await audit("daily_sales_summaries");
check("re-saving the day adds one merged row with before and after",
  a.length === 2 && Number(a[1].old_data.gross_amount) === 100 && Number(a[1].new_data.gross_amount) === 200, JSON.stringify(a[1]));
check("the row names the app and the date", /grab/.test(a[1].label) && /2026-11-20/.test(a[1].label), a[1].label);

await db.exec(`INSERT INTO public.expenses (organization_id, expense_date, category, description, amount)
               VALUES ('${org}', '2026-11-21', 'rent', 'test rent', 10)`);
await db.exec(`DELETE FROM public.expenses WHERE description = 'test rent'`);
a = await audit("expenses");
check("expense insert and delete are both logged, delete keeps the old values",
  a.map((x) => x.action).join() === "INSERT,DELETE" && Number(a[1].old_data.amount) === 10, JSON.stringify(a));

await db.exec(`GRANT USAGE ON SCHEMA private, public TO authenticated`);
await db.exec(`SET ROLE authenticated; SET app.role = 'owner'`);
let n = (await db.query(`SELECT count(*)::int AS n FROM public.audit_log`)).rows[0].n;
check("the owner can read the audit log", n > 0, String(n));
await db.exec(`SET app.role = 'manager'`);
n = (await db.query(`SELECT count(*)::int AS n FROM public.audit_log`)).rows[0].n;
check("a manager cannot read the audit log", n === 0, String(n));
e = await fails(() => db.exec(`DELETE FROM public.audit_log`));
check("nobody can delete from the audit log", !!e && /permission denied/.test(e.message), e?.message);
e = await fails(() => db.exec(`INSERT INTO public.audit_log (organization_id, table_name, action) VALUES ('${org}', 'x', 'INSERT')`));
check("nobody can write the audit log directly", !!e && /permission denied/.test(e.message), e?.message);
e = await fails(() => db.exec(`UPDATE public.accounting_locks SET closed_through = '2020-01-01'`));
check("the closing date cannot be edited directly", !!e && /permission denied/.test(e.message), e?.message);
await db.exec(`RESET ROLE; SET app.role = 'manager'`);

e = await fails(() => db.query(`SELECT public.set_accounting_lock($1, '2026-10-31')`, [org]));
check("a manager cannot close the books", !!e && /Only owners/.test(e.message), e?.message);
await db.exec(`SET app.role = 'owner'`);
e = await fails(() => db.query(`SELECT public.set_accounting_lock($1, '2999-01-01')`, [org]));
check("the closing date cannot be in the future", !!e && /Invalid closing date/.test(e.message), e?.message);

await save("lineman", "2026-10-15", 50, 1);
await db.query(`SELECT public.set_accounting_lock($1, '2026-10-31')`, [org]);
e = await fails(() => save("lineman", "2026-10-16", 50, 1));
check("a new day inside a closed period is refused", !!e && /accounting period is closed/.test(e.message), e?.message);
e = await fails(() => save("lineman", "2026-10-15", 60, 1));
check("an existing day inside a closed period cannot be edited", !!e && /accounting period is closed/.test(e.message), e?.message);
e = await fails(() => save("lineman", "2026-10-15", null, 0));
check("...or cleared", !!e && /accounting period is closed/.test(e.message), e?.message);
e = await fails(() => db.exec(`INSERT INTO public.expenses (organization_id, expense_date, category, description, amount)
                                VALUES ('${org}', '2026-10-20', 'rent', 'late rent', 10)`));
check("expenses inside a closed period are refused", !!e && /accounting period is closed/.test(e.message), e?.message);
r = (await save("lineman", "2026-11-22", 70, 1)).rows[0].r;
check("days after the closing date still work", near(r.net_received, 70), JSON.stringify(r));
a = await audit("accounting_locks");
check("closing the books is itself logged", a.length === 1 && a[0].new_data.closed_through === "2026-10-31", JSON.stringify(a));

await db.query(`SELECT public.set_accounting_lock($1, NULL)`, [org]);
r = (await save("lineman", "2026-10-15", 60, 1)).rows[0].r;
check("reopening the period allows edits again", near(r.net_received, 60), JSON.stringify(r));
a = await audit("accounting_locks");
check("reopening is logged too", a.length === 2 && a[1].action === "DELETE", JSON.stringify(a));

await db.exec(`DELETE FROM public.daily_sales_summaries WHERE sale_date BETWEEN '2026-10-01' AND '2026-11-30'`);
await db.exec(`DELETE FROM public.audit_log`);
await settings([{ channel: "grab", gp_percent: null }]);

console.log("== 0015: sales quantities for the kitchen");
await db.exec(read("202612090015_sales_quantities_for_prep.sql"));
await db.exec(read("202612090015_sales_quantities_for_prep.sql"));
check("0015 runs twice without error", true);

await save("grab", "2026-11-25", 50, 3);
await save("lineman", "2026-11-25", 50, 4);
await settings([{ channel: "walkin", gp_percent: null }]);
await save("walkin", "2026-11-25", null, 2);
await db.exec(`SET app.role = 'kitchen'`);
const qty = (await db.query(
  `SELECT * FROM public.get_sales_quantities($1, '2026-11-25', '2026-11-25')`, [org])).rows;
check("the kitchen gets one row per day and menu, summed over every channel (3 + 4 + 2 = 9)",
  qty.length === 1 && Number(qty[0].quantity) === 9, JSON.stringify(qty));
check("the result carries quantities only, no prices or costs",
  Object.keys(qty[0]).sort().join() === "quantity,recipe_id,recipe_name,sale_date", Object.keys(qty[0]).join());
await db.exec(`SET app.role = 'stranger'`);
e = await fails(() => db.query(`SELECT * FROM public.get_sales_quantities($1, '2026-11-25', '2026-11-25')`, [org]));
check("someone outside the shop is refused", !!e && /Not a member/.test(e.message), e?.message);
await db.exec(`SET app.role = 'owner'`);
e = await fails(() => db.query(`SELECT * FROM public.get_sales_quantities($1, '2026-01-01', '2026-12-31')`, [org]));
check("a range longer than 92 days is refused", !!e && /Invalid date range/.test(e.message), e?.message);
await db.exec(`DELETE FROM public.daily_sales_summaries WHERE sale_date = '2026-11-25'`);

console.log("== 0017: consistent payout allocation");
const previousReconcile = (await db.query(`SELECT pg_get_functiondef(
  'public.reconcile_payout(uuid,text,date,date,date,numeric,text)'::regprocedure) AS definition`)).rows[0].definition;
await db.exec(read("202612090017_payout_reconciliation_consistency.sql"));
await db.exec(read("202612090017_payout_reconciliation_consistency.sql"));
check("0017 runs twice without error", true);

await settings([{ channel: "lineman", gp_percent: 30 }]);
for (const d of ["2026-10-01", "2026-10-02", "2026-10-03", "2026-10-04"]) {
  await save("lineman", d, null);
}
r = (await reconcile("lineman", "2026-10-01", "2026-10-04", "2026-10-05", 0.02)).rows[0].r;
rows = await days("lineman", "2026-10-01", "2026-10-04");
check("two cents over four equal days stays nonnegative and totals two cents",
  rows.map((x) => Number(x.n)).join() === "0.01,0.01,0,0", JSON.stringify(rows));
check("batch metadata matches the four linked sales days",
  r.days === 4 && near(r.expected_amount, 280) && rows.every((x) => x.b === r.batch_id), JSON.stringify([r, rows]));

await save("lineman", "2026-10-06", null, 1, 70);
await save("lineman", "2026-10-07", null, 2, 140);
r = (await reconcile("lineman", "2026-10-06", "2026-10-07", "2026-10-08", 0.025)).rows[0].r;
rows = await days("lineman", "2026-10-06", "2026-10-07");
check("zero estimates split the rounded transfer evenly, with the extra cent on the first date",
  near(r.amount, 0.03) && near(r.expected_amount, 0) && rows.map((x) => Number(x.n)).join() === "0.02,0.01",
  JSON.stringify([r, rows]));

await save("lineman", "2026-10-09", null);
await save("lineman", "2026-10-10", null, 1, 100);
r = (await reconcile("lineman", "2026-10-09", "2026-10-10", "2026-10-11", 13.01)).rows[0].r;
rows = await days("lineman", "2026-10-09", "2026-10-10");
check("signed estimates keep their weights when the total estimate is positive",
  near(r.expected_amount, 40) && rows.map((x) => Number(x.n)).join() === "22.77,-9.76", JSON.stringify([r, rows]));

// PGlite has one database connection. Insert a day between the batch insert and allocation
// from a test-only trigger to exercise the invariant that both use the same sales set.
await save("lineman", "2026-10-12", null);
await db.exec(`
  CREATE FUNCTION public.add_sale_after_batch_insert() RETURNS trigger LANGUAGE plpgsql AS $$
  BEGIN
    INSERT INTO public.daily_sales_summaries (organization_id, channel, sale_date, net_received, created_by)
    VALUES (NEW.organization_id, NEW.channel, NEW.period_end, 140, NEW.created_by);
    RETURN NEW;
  END;
  $$;
  CREATE TRIGGER fixture_add_sale AFTER INSERT ON public.payout_batches
    FOR EACH ROW EXECUTE FUNCTION public.add_sale_after_batch_insert();
`);
r = (await reconcile("lineman", "2026-10-12", "2026-10-13", "2026-10-15", 100)).rows[0].r;
await db.exec(`
  DROP TRIGGER fixture_add_sale ON public.payout_batches;
  DROP FUNCTION public.add_sale_after_batch_insert();
`);
rows = await days("lineman", "2026-10-12", "2026-10-13");
check("a sale added after selecting the candidate days remains available for a later transfer",
  r.days === 1 && near(r.expected_amount, 70) && near(rows[0].n, 100) && rows[0].b === r.batch_id
    && near(rows[1].n, 140) && rows[1].b === null, JSON.stringify([r, rows]));

console.log("== dated menu promotion prices");
await db.exec(read("202612110001_menu_price_promotions.sql"));
await db.exec(read("202612110001_menu_price_promotions.sql"));
check("menu price promotion migration runs twice without error", true);

const otherOrg = "66666666-6666-4666-8666-666666666666";
const otherMenu = "77777777-7777-4777-8777-777777777777";
await db.query("INSERT INTO public.menu_recipes (organization_id, id, name) VALUES ($1, $2, 'Other shop menu')",
  [otherOrg, otherMenu]);
await save("lineman", "2026-09-12", null);
await db.exec(`SET ROLE authenticated; SET app.organization_id = '${org}'`);

const addPromo = (from, to, price, channel = "lineman", orgId = org, recipe = menu) => db.query(
  `INSERT INTO public.menu_price_promotions (organization_id, recipe_id, channel, start_date, end_date, price)
    VALUES ($1, $2, $3, $4, $5, $6) RETURNING id`,
  [orgId, recipe, channel, from, to, price],
);
const promoPrice = async (date, channel = "lineman") => (await db.query(
  `SELECT price FROM public.menu_price_promotions
    WHERE organization_id = $1 AND recipe_id = $2 AND channel = $3 AND start_date <= $4 AND end_date >= $4`,
  [org, menu, channel, date],
)).rows[0]?.price;

const promoId = (await addPromo("2026-09-12", "2026-09-14", 79.50)).rows[0].id;
check("a promotional price applies on both endpoints and outside neither",
  (await promoPrice("2026-09-11")) === undefined &&
  near(await promoPrice("2026-09-12"), 79.50) &&
  near(await promoPrice("2026-09-14"), 79.50) &&
  (await promoPrice("2026-09-15")) === undefined);

e = await fails(() => addPromo("2026-09-14", "2026-09-17", 50));
check("a promotion sharing an endpoint on the same menu and channel is refused", e?.code === "23P01", e?.message);
const adjacentId = (await addPromo("2026-09-15", "2026-09-16", 50)).rows[0].id;
await addPromo("2026-09-14", "2026-09-14", 0, "walkin");
check("adjacent periods and a same-day zero price in another channel work",
  near(await promoPrice("2026-09-15"), 50) && near(await promoPrice("2026-09-14", "walkin"), 0));
e = await fails(() => db.query(
  "UPDATE public.menu_price_promotions SET start_date = '2026-09-14' WHERE id = $1", [adjacentId]));
check("editing a promotion cannot create an overlap", e?.code === "23P01", e?.message);

const invalid = await Promise.all([
  fails(() => addPromo("2026-09-19", "2026-09-18", 10)),
  fails(() => addPromo("2026-09-18", "infinity", 10)),
  fails(() => addPromo("2026-09-18", "2026-09-19", -1)),
  fails(() => addPromo("2026-09-18", "2026-09-19", 1000000)),
  fails(() => addPromo("2026-09-18", "2026-09-19", 10, "invalid")),
]);
check("backwards or infinite periods, invalid channels, and out-of-range prices are refused",
  invalid.every((error) => error?.code === "23514"), JSON.stringify(invalid.map((error) => error?.message)));
e = await fails(() => addPromo("2026-09-18", "2026-09-19", 10, "lineman", org, otherMenu));
check("a promotion cannot reference another shop's menu", e?.code === "23503", e?.message);
e = await fails(() => addPromo("2026-09-18", "2026-09-19", 10, "lineman", otherOrg, otherMenu));
check("an owner cannot insert a promotion for another shop", e?.code === "42501", e?.message);

await db.exec("SET app.role = 'manager'");
await db.query("UPDATE public.menu_price_promotions SET price = $1 WHERE id = $2", [75.25, promoId]);
const savedPromoDay = (await db.query(
  `SELECT i.unit_price FROM public.daily_sales_items i
    JOIN public.daily_sales_summaries s ON s.organization_id = i.organization_id AND s.id = i.summary_id
    WHERE s.organization_id = $1 AND s.channel = 'lineman' AND s.sale_date = '2026-09-12' AND i.recipe_id = $2`,
  [org, menu],
)).rows[0];
check("a manager can change a promotional price without repricing an existing sale",
  near(await promoPrice("2026-09-12"), 75.25) && near(savedPromoDay?.unit_price, 100));
e = await fails(() => db.query("UPDATE public.menu_price_promotions SET organization_id = $1 WHERE id = $2", [otherOrg, promoId]));
check("promo ownership columns cannot be changed by authenticated users", e?.code === "42501", e?.message);

await db.exec(`SET app.organization_id = '${otherOrg}'`);
check("a manager of another shop cannot read this shop's promotions",
  (await promoPrice("2026-09-12")) === undefined);
await db.exec(`SET app.organization_id = '${org}'; SET app.role = 'kitchen'`);
e = await fails(() => addPromo("2026-09-18", "2026-09-19", 10));
check("kitchen cannot see or create promotional prices",
  e?.code === "42501" && (await promoPrice("2026-09-12")) === undefined, e?.message);

await db.exec("SET ROLE anon");
e = await fails(() => promoPrice("2026-09-12"));
check("anon cannot read promotional prices", e?.code === "42501", e?.message);
await db.exec("RESET ROLE; RESET app.organization_id; SET app.role = 'owner'");

console.log("== audit log for promotional prices (202612110003)");
await db.exec(read("202612110003_audit_menu_price_promotions.sql"));
await db.exec(read("202612110003_audit_menu_price_promotions.sql"));
await db.exec("DELETE FROM public.audit_log");
const auditedPromo = (await db.query(
  `INSERT INTO public.menu_price_promotions (organization_id, recipe_id, channel, start_date, end_date, price)
   VALUES ($1, $2, 'grab', '2025-01-05', '2025-01-06', 55) RETURNING id`, [org, menu])).rows[0].id;
await db.query("UPDATE public.menu_price_promotions SET price = 50 WHERE id = $1", [auditedPromo]);
await db.query("DELETE FROM public.menu_price_promotions WHERE id = $1", [auditedPromo]);
const promoAudit = (await db.query(
  "SELECT action FROM public.audit_log WHERE table_name = 'menu_price_promotions' ORDER BY id")).rows.map((row) => row.action);
check("adding, changing and deleting a promotional price is written to the audit log",
  JSON.stringify(promoAudit) === JSON.stringify(["INSERT", "UPDATE", "DELETE"]), JSON.stringify(promoAudit));

console.log("== bulk prices in price-compare folders (202612110002)");
// Stand-in for price_quotes as 202612090001 + 0004 leave it: column grants, members add, buyers edit.
await db.exec(`
  CREATE TABLE public.price_quotes (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(), organization_id uuid NOT NULL, folder_id uuid NOT NULL,
    source_name text NOT NULL, price numeric(14,2) NOT NULL CHECK (price > 0),
    pack_qty numeric(14,3) NOT NULL CHECK (pack_qty > 0), unit_code text NOT NULL,
    observed_on date NOT NULL DEFAULT current_date);
  ALTER TABLE public.price_quotes ENABLE ROW LEVEL SECURITY;
  REVOKE ALL ON TABLE public.price_quotes FROM PUBLIC, anon, authenticated;
  GRANT SELECT, DELETE ON TABLE public.price_quotes TO authenticated;
  GRANT INSERT (organization_id, folder_id, source_name, price, pack_qty, unit_code, observed_on)
    ON public.price_quotes TO authenticated;
  GRANT UPDATE (source_name, price, pack_qty, unit_code, observed_on) ON public.price_quotes TO authenticated;
  CREATE POLICY price_quotes_select ON public.price_quotes FOR SELECT TO authenticated
    USING ((SELECT private.has_org_role(organization_id, ARRAY['owner', 'manager', 'purchasing', 'kitchen'])));
  CREATE POLICY price_quotes_insert ON public.price_quotes FOR INSERT TO authenticated
    WITH CHECK ((SELECT private.has_org_role(organization_id, ARRAY['owner', 'manager', 'purchasing', 'kitchen'])));
  CREATE POLICY price_quotes_update ON public.price_quotes FOR UPDATE TO authenticated
    USING ((SELECT private.has_org_role(organization_id, ARRAY['owner', 'manager', 'purchasing'])))
    WITH CHECK ((SELECT private.has_org_role(organization_id, ARRAY['owner', 'manager', 'purchasing'])));
`);
await db.exec(read("202612110002_price_quote_bulk_tiers.sql"));
await db.exec(read("202612110002_price_quote_bulk_tiers.sql"));
check("bulk price migration runs twice without error", true);

const priceFolder = "88888888-8888-4888-8888-888888888888";
const addQuote = (minQty) => db.query(
  `INSERT INTO public.price_quotes (organization_id, folder_id, source_name, price, pack_qty, unit_code, min_order_qty)
   VALUES ($1, $2, 'Makro', 79, 1, 'kg', $3) RETURNING id, min_order_qty`, [org, priceFolder, minQty]);
await db.exec(`SET ROLE authenticated; SET app.organization_id = '${org}'; SET app.role = 'kitchen'`);
const bulkQuote = (await addQuote("5")).rows[0];
check("any member can record a price that holds from 5 kg", near(bulkQuote?.min_order_qty, 5), JSON.stringify(bulkQuote));
const normalQuote = (await addQuote(null)).rows[0];
check("a price without a minimum stays the normal price", normalQuote?.min_order_qty === null, JSON.stringify(normalQuote));
const badMinimums = [];
for (const bad of ["0", "-1", "NaN", "Infinity", "1000000"]) {
  if (!(await fails(() => addQuote(bad)))) badMinimums.push(bad);
}
check("zero, negative, NaN, infinite and too-large minimums are refused", badMinimums.length === 0, badMinimums.join(", "));
let changed = await db.query("UPDATE public.price_quotes SET min_order_qty = 10 WHERE id = $1 RETURNING id", [bulkQuote.id]);
check("kitchen cannot change the minimum of a recorded price", changed.rows.length === 0, JSON.stringify(changed.rows));
await db.exec("SET app.role = 'purchasing'");
changed = await db.query("UPDATE public.price_quotes SET min_order_qty = 10 WHERE id = $1 RETURNING min_order_qty", [bulkQuote.id]);
check("purchasing can change the minimum", near(changed.rows[0]?.min_order_qty, 10), JSON.stringify(changed.rows));
await db.exec("SET ROLE anon");
e = await fails(() => addQuote("5"));
check("anon cannot record prices", e?.code === "42501", e?.message);
await db.exec("RESET ROLE; RESET app.organization_id; SET app.role = 'owner'");

console.log("== supplier promotions in price-compare folders (202612190004)");
await db.exec(read("202612190004_price_quote_promotions.sql"));
await db.exec(read("202612190004_price_quote_promotions.sql"));
check("supplier promotion migration runs twice without error", true);
const addSupplierPromo = (startsOn, endsOn, observedOn = "2026-12-19") => db.query(
  `INSERT INTO public.price_quotes (organization_id, folder_id, source_name, price, pack_qty, unit_code, observed_on,
     promo_starts_on, promo_ends_on)
   VALUES ($1, $2, 'Makro', 69, 1, 'kg', $3, $4, $5) RETURNING id, promo_starts_on, promo_ends_on`,
  [org, priceFolder, observedOn, startsOn, endsOn]);
await db.exec(`SET ROLE authenticated; SET app.organization_id = '${org}'; SET app.role = 'kitchen'`);
const promoQuote = (await addSupplierPromo(null, "2026-12-31")).rows[0];
check("any member can record a promotion that ends on 31 December", !!promoQuote?.id && promoQuote.promo_starts_on === null,
  JSON.stringify(promoQuote));
const dated = (await addSupplierPromo("2026-12-20", "2026-12-25")).rows[0];
check("a promotion can start after the day it was seen", !!dated?.id, JSON.stringify(dated));
check("a one-day promotion and one recorded after it started are allowed",
  !(await fails(() => addSupplierPromo(null, "2026-12-19"))) && !(await fails(() => addSupplierPromo("2026-12-01", "2026-12-24"))));
const badPromos = [];
for (const [label, startsOn, endsOn] of [
  ["start without an end", "2026-12-20", null], ["end before start", "2026-12-25", "2026-12-20"],
  ["end before the day it was seen", null, "2026-12-18"], ["longer than a year", null, "2027-12-21"],
]) {
  if (!(await fails(() => addSupplierPromo(startsOn, endsOn)))) badPromos.push(label);
}
check("a promotion without an end, ending before it starts or lasting over a year is refused",
  badPromos.length === 0, badPromos.join(", "));
changed = await db.query("UPDATE public.price_quotes SET promo_ends_on = '2026-12-30' WHERE id = $1 RETURNING id", [promoQuote.id]);
check("kitchen cannot change a recorded promotion", changed.rows.length === 0, JSON.stringify(changed.rows));
await db.exec("SET app.role = 'purchasing'");
changed = await db.query("UPDATE public.price_quotes SET promo_ends_on = '2026-12-30' WHERE id = $1 RETURNING promo_ends_on",
  [promoQuote.id]);
check("purchasing can change when a promotion ends", changed.rows[0]?.promo_ends_on instanceof Date
  || changed.rows[0]?.promo_ends_on === "2026-12-30", JSON.stringify(changed.rows));
await db.exec("SET ROLE anon");
e = await fails(() => addSupplierPromo(null, "2026-12-31"));
check("anon cannot record promotions", e?.code === "42501", e?.message);
await db.exec("RESET ROLE; RESET app.organization_id; SET app.role = 'owner'");

console.log("== delete unused ingredients, suppliers and recipes (202612190001)");
await db.exec("CREATE TABLE public.suppliers (organization_id uuid NOT NULL, id uuid NOT NULL, name text, PRIMARY KEY (organization_id, id))");
await db.exec(read("202612190001_delete_unused_items.sql"));
check("202612190001 installs before every referencing table exists", true);
// Stand-ins for the tables that refer to these items, with the same foreign keys as the real ones.
const refTables = ["menu_recipe_items", "stock_movements", "purchase_order_items", "purchase_orders", "menu_recipe_components", "ingredient_unit_conversions", "ingredient_nutrition", "mystery"];
await db.exec(`
  CREATE TABLE public.menu_recipe_items (organization_id uuid, recipe_id uuid, ingredient_id uuid,
    FOREIGN KEY (organization_id, recipe_id) REFERENCES public.menu_recipes ON DELETE CASCADE,
    FOREIGN KEY (organization_id, ingredient_id) REFERENCES public.ingredients ON DELETE RESTRICT);
  CREATE TABLE public.menu_recipe_components (organization_id uuid, recipe_id uuid, child_recipe_id uuid,
    FOREIGN KEY (organization_id, recipe_id) REFERENCES public.menu_recipes ON DELETE CASCADE,
    FOREIGN KEY (organization_id, child_recipe_id) REFERENCES public.menu_recipes ON DELETE RESTRICT);
  CREATE TABLE public.stock_movements (organization_id uuid, ingredient_id uuid);
  CREATE TABLE public.purchase_order_items (organization_id uuid, ingredient_id uuid);
  CREATE TABLE public.purchase_orders (organization_id uuid, supplier_id uuid);
  CREATE TABLE public.ingredient_unit_conversions (organization_id uuid, ingredient_id uuid, unit_code text,
    FOREIGN KEY (organization_id, ingredient_id) REFERENCES public.ingredients);
  CREATE TABLE public.ingredient_nutrition (organization_id uuid, ingredient_id uuid);
  CREATE TABLE public.mystery (organization_id uuid, ingredient_id uuid,
    FOREIGN KEY (organization_id, ingredient_id) REFERENCES public.ingredients ON DELETE RESTRICT);
`);
await db.exec(read("202612190001_delete_unused_items.sql"));
const del = { // ids
  unused: "d0000000-0000-0000-0000-000000000001", stocked: "d0000000-0000-0000-0000-000000000002",
  inRecipe: "d0000000-0000-0000-0000-000000000003", odd: "d0000000-0000-0000-0000-000000000004",
  foreign: "d0000000-0000-0000-0000-000000000005",
  supplier: "d0000000-0000-0000-0000-000000000011", orderedFrom: "d0000000-0000-0000-0000-000000000012",
  dish: "d0000000-0000-0000-0000-000000000021", sauce: "d0000000-0000-0000-0000-000000000022", sold: "d0000000-0000-0000-0000-000000000023",
};
await db.exec(`
  INSERT INTO public.ingredients (organization_id, id, name) VALUES
    ('${org}', '${del.unused}', 'unused'), ('${org}', '${del.stocked}', 'stocked'), ('${org}', '${del.inRecipe}', 'in recipe'),
    ('${org}', '${del.odd}', 'odd'), ('${otherOrg}', '${del.foreign}', 'other shop');
  INSERT INTO public.suppliers VALUES ('${org}', '${del.supplier}', 'typo'), ('${org}', '${del.orderedFrom}', 'Makro');
  INSERT INTO public.menu_recipes (organization_id, id, name) VALUES
    ('${org}', '${del.dish}', 'dish'), ('${org}', '${del.sauce}', 'sauce'), ('${org}', '${del.sold}', 'sold');
  INSERT INTO public.ingredient_unit_conversions VALUES ('${org}', '${del.unused}', 'kg'), ('${org}', '${del.odd}', 'kg');
  INSERT INTO public.ingredient_nutrition VALUES ('${org}', '${del.unused}');
  INSERT INTO public.inventory_lots (organization_id, ingredient_id) VALUES ('${org}', '${del.stocked}');
  INSERT INTO public.stock_movements VALUES ('${org}', '${del.stocked}');
  INSERT INTO public.purchase_order_items VALUES ('${org}', '${del.stocked}');
  INSERT INTO public.purchase_orders VALUES ('${org}', '${del.orderedFrom}');
  INSERT INTO public.menu_recipe_items VALUES ('${org}', '${del.dish}', '${del.inRecipe}');
  INSERT INTO public.menu_recipe_components VALUES ('${org}', '${del.dish}', '${del.sauce}');
  INSERT INTO public.mystery VALUES ('${org}', '${del.odd}');
  INSERT INTO public.menu_price_promotions (organization_id, recipe_id, channel, start_date, end_date, price)
    VALUES ('${org}', '${del.dish}', 'grab', '2025-03-01', '2025-03-30', 50);
  DELETE FROM public.audit_log;
`);
const soldDay = (await db.query(
  `INSERT INTO public.daily_sales_summaries (organization_id, channel, sale_date, created_by)
   VALUES ($1, 'walkin', '2025-03-01', $2) RETURNING id`, [org, user])).rows[0].id;
await db.query(`INSERT INTO public.daily_sales_items (organization_id, summary_id, recipe_id, recipe_name, quantity, unit_price)
                VALUES ($1, $2, $3, 'sold', 1, 10)`, [org, soldDay, del.sold]);
const remove = async (kind, id, orgId = org) =>
  (await db.query("SELECT public.delete_unused_item($1, $2, $3) AS r", [orgId, kind, id])).rows[0].r;
const rowsOf = async (table, column, id) =>
  Number((await db.query(`SELECT count(*) AS n FROM public.${table} WHERE ${column} = $1`, [id])).rows[0].n);

await db.exec(`SET app.organization_id = '${org}'; SET app.role = 'purchasing'; SET ROLE authenticated`);
e = await fails(() => remove("ingredient", del.unused));
check("purchasing cannot delete", e?.code === "42501", e?.message);
await db.exec("SET app.role = 'owner'");
e = await fails(() => remove("ingredient", del.foreign, otherOrg));
check("an owner cannot delete another shop's item", e?.code === "42501", e?.message);
e = await fails(() => remove("ingredient", del.foreign));
check("another shop's id under the own shop is not found", e?.code === "P0002", e?.message);
e = await fails(() => remove("organizations", del.unused));
check("only the three kinds can be deleted", e?.code === "22023", e?.message);
await db.exec("SET app.role = 'manager'");
let gone = await remove("ingredient", del.unused);
const kept = await remove("ingredient", del.stocked);
const inRecipe = await remove("ingredient", del.inRecipe);
const odd = await remove("ingredient", del.odd);
const supplierGone = await remove("supplier", del.supplier);
const supplierKept = await remove("supplier", del.orderedFrom);
const sauceKept = await remove("recipe", del.sauce);
const soldKept = await remove("recipe", del.sold);
const dishGone = await remove("recipe", del.dish);
await db.exec("RESET ROLE; RESET app.organization_id; SET app.role = 'owner'");
check("a manager deletes an unused ingredient with its unit conversions and nutrition",
  gone.deleted && await rowsOf("ingredients", "id", del.unused) === 0
    && await rowsOf("ingredient_unit_conversions", "ingredient_id", del.unused) === 0
    && await rowsOf("ingredient_nutrition", "ingredient_id", del.unused) === 0, JSON.stringify(gone));
check("an ingredient with history stays, and the answer says where it is used (each place once)",
  !kept.deleted && JSON.stringify(kept.used_in) === '["stock","purchase_orders"]'
    && await rowsOf("ingredients", "id", del.stocked) === 1, JSON.stringify(kept));
check("an ingredient in a recipe stays", !inRecipe.deleted && JSON.stringify(inRecipe.used_in) === '["recipes"]', JSON.stringify(inRecipe));
check("a reference the function does not know still blocks, and nothing is half deleted",
  !odd.deleted && JSON.stringify(odd.used_in) === '["other"]'
    && await rowsOf("ingredient_unit_conversions", "ingredient_id", del.odd) === 1, JSON.stringify(odd));
check("an unused supplier is deleted, one with a purchase order stays",
  supplierGone.deleted && !supplierKept.deleted && JSON.stringify(supplierKept.used_in) === '["purchase_orders"]');
check("a subrecipe in use and a recipe with sales stay",
  JSON.stringify(sauceKept.used_in) === '["recipes"]' && JSON.stringify(soldKept.used_in) === '["sales"]', JSON.stringify([sauceKept, soldKept]));
check("an unused recipe is deleted with its items and promotional prices, its ingredients stay",
  dishGone.deleted && await rowsOf("menu_recipe_items", "recipe_id", del.dish) === 0
    && await rowsOf("menu_price_promotions", "recipe_id", del.dish) === 0 && await rowsOf("ingredients", "id", del.inRecipe) === 1);
gone = (await db.query("SELECT table_name, old_data ->> 'name' AS name FROM public.audit_log WHERE action = 'DELETE' AND table_name IN ('ingredients', 'suppliers', 'menu_recipes') ORDER BY id")).rows;
check("every deletion is in the audit log with the old values",
  JSON.stringify(gone.map((row) => row.name)) === '["unused","typo","dish"]', JSON.stringify(gone));
await db.exec(`SET ROLE anon`);
e = await fails(() => remove("ingredient", del.inRecipe));
check("anon cannot call it", e?.code === "42501", e?.message);
await db.exec("RESET ROLE");
// Leave the database as the sections below expect it.
await db.exec(`
  DROP TABLE ${refTables.map((name) => `public.${name}`).join(", ")};
  DELETE FROM public.daily_sales_summaries WHERE id = '${soldDay}';
  DELETE FROM public.inventory_lots WHERE ingredient_id = '${del.stocked}';
  DELETE FROM public.ingredients WHERE id::text LIKE 'd0000000%';
  DELETE FROM public.menu_recipes WHERE id::text LIKE 'd0000000%';
`);

console.log("== true cost, menu set and expense categories (202612190002, 202612190003)");
// Installed here for the audit below. What they do is tested on a complete database in test-costing.mjs.
await db.exec("DROP FUNCTION public.get_recipe_total_cost(uuid, text); SET check_function_bodies = off");
for (const file of ["202612190002_true_cost_and_menu_set.sql", "202612190003_expense_categories.sql"]) {
  await db.exec(read(file));
  e = await fails(() => db.exec(read(file)));
  check(`${file} can be run again`, e === null, e?.message);
}

console.log("== orders, GP and costs (202612230001)");
// Closing orders, costs, units, lots and supplier names are tested on a complete database in test-costing.mjs.
await db.exec(`
  ALTER TABLE public.inventory_lots ADD COLUMN remaining_qty_base numeric, ADD COLUMN unit_cost_base numeric, ADD COLUMN expiry_date date;
  CREATE TABLE public.menu_recipe_items (organization_id uuid, ingredient_id uuid);
  CREATE TABLE public.purchase_orders (organization_id uuid, id uuid, status text);
  CREATE TABLE public.purchase_order_items (organization_id uuid, purchase_order_id uuid, ingredient_id uuid);
  ALTER TABLE public.menu_recipe_items ENABLE ROW LEVEL SECURITY;
  ALTER TABLE public.purchase_orders ENABLE ROW LEVEL SECURITY;
  ALTER TABLE public.purchase_order_items ENABLE ROW LEVEL SECURITY;
`);
await db.exec(read("202612090003_receiving_conversion.sql"));
await db.exec(`REVOKE ALL ON FUNCTION public.receive_stock(uuid, uuid, text, text, uuid, jsonb),
  public.receive_purchase_order_stock(uuid, text, text, uuid, jsonb) FROM PUBLIC`);
await db.exec(`DROP FUNCTION public.get_recipe_total_cost(uuid, text); ${fixedRecipeCost}`);
await db.exec("DELETE FROM public.sales_channel_settings; DELETE FROM public.accounting_locks");
const gpDay = async (channel, date) => (await db.query(
  `SELECT gp_percent AS gp, net_received AS net FROM public.daily_sales_summaries WHERE channel = $1 AND sale_date = $2`, [channel, date])).rows[0];
await save("grab", "2024-05-01", 70);                       // the transfer typed in before GP was set
await save("grab", "2024-05-02", null, 0, 5);               // a day without dishes
await save("grab", "2024-04-30", 70);
await db.exec(`INSERT INTO public.accounting_locks (organization_id, closed_through, updated_by) VALUES ('${org}', '2024-04-30', '${user}')`);
await settings([{ channel: "grab", gp_percent: 32.1 }, { channel: "shopee", gp_percent: 0 }]);
await save("shopee", "2024-05-01", null);
r = (await save("grab", "2024-05-01", null, 10)).rows[0].r;
check("(baseline, before 202612230001) the day keeps 0% after GP is set: 1,000 instead of 679", near(r.net_received, 1000), JSON.stringify(r));
await save("grab", "2024-05-01", 70);

// The functions installed in the real database may be laid out differently from the files here (that stopped
// 202612090012), and 202612090006 may have been run after 0007, which takes ShopeeFood out again without a word.
const insideTransaction = read("202612230001_orders_gp_and_costs.sql").replace(/^(BEGIN|COMMIT);\r?$/gm, "");
const installed = async (name) => (await db.query(
  `SELECT pg_get_functiondef(p.oid) AS src FROM pg_proc p WHERE p.pronamespace = 'public'::regnamespace AND p.proname = $1`, [name])).rows[0].src;
const patchedFunctions = ["save_daily_sales", "delete_payout_batch", "receive_purchase_order_stock"];
for (const [how, format] of Object.entries({
  "Windows line ends": (source) => source.replace(/\r?\n/g, "\r\n"),
  "no spaces around signs": (source) => source.replace(/ *(:=|<>|[*/(),]) */g, "$1"),
  "small letters and one word per line": (source) => source
    .replace(/\b(INSERT INTO|SET|EXCLUDED|COALESCE|SELECT|DISTINCT)\b/g, (word) => word.toLowerCase().replace(" ", "\n        "))
    .replace(/ ([*/]) /g, "\n        $1\n        "),
})) {
  await db.exec("BEGIN");
  for (const name of patchedFunctions) {
    const [head, body] = (await installed(name)).split("AS $function$");
    if (format(body) === body) throw new Error(`${name}: "${how}" changes nothing`);
    await db.exec(`${head}AS $function$${format(body)}`);
  }
  e = await fails(() => db.exec(insideTransaction));
  const sources = e ? [] : await Promise.all(patchedFunctions.map(installed));
  r = e ? null : (await save("grab", "2024-05-01", null, 10)).rows[0].r;
  await db.exec("ROLLBACK");
  check(`the file also changes functions with ${how} (679, not 1,000)`, !e && near(r.net_received, 679)
    && /COALESCE\(s\.gp_percent, 0\)/.test(sources[1]) && /unique per ingredient/.test(sources[2]), e?.message ?? JSON.stringify(r));
}
const withoutShopee = async () => db.exec((await installed("save_daily_sales")).replace("'grab', 'shopee', 'walkin'", "'grab', 'walkin'"));
await db.exec("BEGIN");
await withoutShopee();
await db.exec("SAVEPOINT before_file");
e = await fails(() => save("shopee", "2024-05-05", 70));
check("(baseline) with 0006 run after 0007, ShopeeFood sales are refused", /Invalid daily sales/.test(e?.message ?? ""), e?.message);
await db.exec("ROLLBACK TO before_file");
await db.exec(insideTransaction);
e = await fails(() => save("shopee", "2024-05-05", 70));
check("the file lets ShopeeFood be recorded again", e === null, e?.message);
await db.exec("ROLLBACK");

await db.exec(read("202612230001_orders_gp_and_costs.sql"));
await db.exec(read("202612230001_orders_gp_and_costs.sql"));
await db.exec("BEGIN");
await withoutShopee();
await db.exec(insideTransaction);
e = await fails(() => save("shopee", "2024-05-05", 70));
check("also when the file had been run before", e === null, e?.message);
await db.exec("ROLLBACK");
check("202612230001 runs twice without error", true);
let gpRows = [await gpDay("grab", "2024-05-01"), await gpDay("grab", "2024-05-02"), await gpDay("grab", "2024-04-30"), await gpDay("shopee", "2024-05-01")];
check("stored days without a GP are marked, no amount changes, closed periods and a real 0% stay",
  gpRows[0].gp === null && near(gpRows[0].net, 70) && gpRows[1].gp === null && near(gpRows[1].net, -5)
    && Number(gpRows[2].gp) === 0 && gpRows[2].gp !== null && gpRows[3].gp !== null && Number(gpRows[3].gp) === 0, JSON.stringify(gpRows));
r = (await save("grab", "2024-05-01", null, 10)).rows[0].r;
check("clearing the typed transfer now uses the GP that was set later (1,000 x 0.679 = 679)", near(r.net_received, 679), JSON.stringify(r));
r = (await save("grab", "2024-05-02", null, 10)).rows[0].r;
check("so does a day that was first saved without dishes", near(r.net_received, 679), JSON.stringify(r));
await settings([{ channel: "grab", gp_percent: 20 }, { channel: "shopee", gp_percent: 30 }]);
r = (await save("grab", "2024-05-01", null, 10)).rows[0].r;
const freeDay = (await save("shopee", "2024-05-01", null, 10)).rows[0].r;
check("a day with a GP still keeps it, also when it is a real 0%", near(r.net_received, 679) && near(freeDay.net_received, 1000), JSON.stringify([r, freeDay]));
await settings([{ channel: "grab", gp_percent: null }]);
await save("grab", "2024-05-03", 70);
e = await fails(() => save("grab", "2024-05-03", null, 10));
check("with GP still unset, clearing the transfer is refused instead of counting 0%", /GP is not set/.test(e?.message ?? ""), e?.message);
await save("grab", "2024-05-04", null, 0, 5);
r = (await reconcile("grab", "2024-05-04", "2024-05-04", "2024-05-05", 10)).rows[0].r;
await db.query("SELECT public.delete_payout_batch($1, $2)", [org, r.batch_id]);
check("undoing a transfer works for a day without a GP", near((await gpDay("grab", "2024-05-04")).net, -5), JSON.stringify(await gpDay("grab", "2024-05-04")));
r = (await save("walkin", "2024-05-03", null, 2)).rows[0].r;
check("the walk-in channel still needs no GP", near(r.net_received, 200) && Number((await gpDay("walkin", "2024-05-03")).gp) === 0, JSON.stringify(r));

console.log("== a day that was saved somewhere else in the meantime (202612250002)");
await db.exec(read("202612250002_sales_saved_elsewhere.sql"));
await db.exec(read("202612250002_sales_saved_elsewhere.sql"));
check("202612250002 runs twice without error", true);
const dayNow = async (date, channel = "walkin") => (await db.query(
  `SELECT s.updated_at::text AS version, s.gross_amount::float8 AS gross, s.note,
     (SELECT sum(i.quantity)::int FROM public.daily_sales_items i WHERE i.summary_id = s.id) AS boxes
   FROM public.daily_sales_summaries s WHERE s.channel = $1 AND s.sale_date = $2`, [channel, date])).rows[0];
/** What a phone sends: its figures, and the version of the day its form was filled from. */
const saveFrom = async (version, date, qty, { channel = "walkin", note = null } = {}) => {
  await new Promise((done) => setTimeout(done, 5)); // two saves within a millisecond would get the same time here
  return db.query("SELECT public.save_daily_sales_if_unchanged($1, $2, $3, 1, 0, NULL, $4, $5::jsonb, $6)", [org, channel, date, note,
    JSON.stringify(qty ? [{ recipe_id: menu, quantity: qty, unit_price: 100 }] : []), version]);
};
const elsewhere = (error) => error?.code === "PT409";
await save("walkin", "2024-06-01", null, 1);
await save("walkin", "2024-06-01", null, 5);
await save("walkin", "2024-06-01", null, 1);
check("(baseline) save_daily_sales from a screen that is out of date puts 1 box over the 5 saved since", (await dayNow("2024-06-01")).boxes === 1);
await db.exec("DELETE FROM public.daily_sales_summaries WHERE sale_date = '2024-06-01'");

await saveFrom(null, "2024-06-01", 1);
const opened = (await dayNow("2024-06-01")).version; // both phones show 1 box
await saveFrom(opened, "2024-06-01", 5);
const second = await dayNow("2024-06-01");
e = await fails(() => saveFrom(opened, "2024-06-01", 1, { note: "rain" }));
check("the second phone is told, and what the first one saved stays as it is",
  elsewhere(e) && JSON.stringify(await dayNow("2024-06-01")) === JSON.stringify(second) && second.boxes === 5, `${e?.code} ${e?.message}`);
await saveFrom(second.version, "2024-06-01", 6);
check("after it has seen those figures it can save", (await dayNow("2024-06-01")).boxes === 6);

e = await fails(() => saveFrom(null, "2024-06-01", 2));
check("a day that was still empty when it was opened is not replaced either", elsewhere(e) && (await dayNow("2024-06-01")).boxes === 6, e?.message);
const before = (await dayNow("2024-06-01")).version;
await db.exec("DELETE FROM public.daily_sales_summaries WHERE sale_date = '2024-06-01'");
e = await fails(() => saveFrom(before, "2024-06-01", 3));
check("a day that was deleted in the meantime does not come back by itself", elsewhere(e) && (await dayNow("2024-06-01")) === undefined, e?.message);
await saveFrom(null, "2024-06-01", 3);
check("but it can be saved again as a new day", (await dayNow("2024-06-01")).boxes === 3);

await settings([{ channel: "grab", gp_percent: 30 }]);
await saveFrom(null, "2024-06-02", 2, { channel: "grab" });
const estimated = (await dayNow("2024-06-02", "grab")).version;
await new Promise((done) => setTimeout(done, 5));
r = (await reconcile("grab", "2024-06-02", "2024-06-02", "2024-06-03", 130)).rows[0].r;
e = await fails(() => saveFrom(estimated, "2024-06-02", 2, { channel: "grab" }));
check("a transfer confirmed in the meantime counts as a change too", elsewhere(e), e?.message);
await db.query("SELECT public.delete_payout_batch($1, $2)", [org, r.batch_id]);

await db.exec("SET app.role = 'kitchen'");
e = await fails(() => saveFrom(null, "2024-06-03", 1));
check("only owners and managers can save", e?.code === "42501", e?.message);
await db.exec("SET app.role = 'owner'; SET ROLE anon");
e = await fails(() => saveFrom(null, "2024-06-03", 1));
await db.exec("RESET ROLE");
check("anon cannot call it", e?.code === "42501", e?.message);

await db.exec(`DELETE FROM public.accounting_locks; DELETE FROM public.daily_sales_summaries WHERE sale_date < '2025-01-01'; DELETE FROM public.sales_channel_settings`);
await db.exec(`DROP FUNCTION public.get_recipe_total_cost(uuid, text)`);
await db.exec(read("202612190002_true_cost_and_menu_set.sql")); // put the real cost function back for the audit

console.log("== scripts/audit-security.sql");
await db.exec(`
  CREATE TABLE public.organization_members (organization_id uuid, user_id uuid, role text);
  INSERT INTO public.organization_members VALUES ('${org}', '${user}', 'owner');
  CREATE TABLE auth.mfa_factors (user_id uuid, status text);
  CREATE SCHEMA storage;
  CREATE TABLE storage.buckets (name text, public boolean);
`);
// The stand-in tables above are not under test: lock them down the way the real project is.
await db.exec(`
  ALTER TABLE public.menu_recipes ENABLE ROW LEVEL SECURITY;
  ALTER TABLE public.ingredients ENABLE ROW LEVEL SECURITY;
  ALTER TABLE public.suppliers ENABLE ROW LEVEL SECURITY;
  ALTER TABLE public.inventory_lots ENABLE ROW LEVEL SECURITY;
  ALTER TABLE public.stock_receipts ENABLE ROW LEVEL SECURITY;
  ALTER TABLE public.stock_receipt_items ENABLE ROW LEVEL SECURITY;
  ALTER TABLE public.organization_members ENABLE ROW LEVEL SECURITY;
  REVOKE ALL ON FUNCTION public.get_recipe_total_cost(uuid, text) FROM PUBLIC;
`);
const auditSql = readFileSync(resolve(root, "scripts/audit-security.sql"), "utf8");
const auditRows = (await db.query(auditSql)).rows;
const byNo = Object.fromEntries(auditRows.map((r) => [r.no, r]));
check("the security audit script runs and ends with a summary row", !!byNo[99], JSON.stringify(auditRows.map((r) => r.no)));
const failing = auditRows.filter((r) => r.status === "FAIL" && r.no !== 99 && r.no !== 59 && r.no !== 60); // 59, 60: not all of the first files, nor two-step sign-in, are run here, see test-costing.mjs
check("a database with every migration applied has no FAIL row", failing.length === 0,
  JSON.stringify(failing.map((r) => [r.no, r.detail])));
await db.exec("BEGIN");
await withoutShopee();
const missingShopee = (await db.query(auditSql)).rows.find((row) => row.no === 51);
await db.exec("ROLLBACK");
check("the audit flags a save_daily_sales that refuses ShopeeFood",
  missingShopee?.status === "FAIL" && /ShopeeFood/.test(missingShopee.detail) && /202612230001/.test(missingShopee.fix), JSON.stringify(missingShopee));
check("without two-step sign-in the audit says which file to run", byNo[60]?.status === "FAIL" && /RUN-2026-12-25\.sql/.test(byNo[60].fix), JSON.stringify(byNo[60]));
const migrationChecks = [50, 51, 52, 53, 54, 55, 56, 57, 58].map((n) => byNo[n]);
check("every migration check passes (functions, triggers, sales, payout, promotion, bulk price, true cost and supplier promotion versions)",
  migrationChecks.every((row) => row?.status === "OK"), JSON.stringify(migrationChecks));

await db.exec("BEGIN");
await db.exec("ALTER TABLE public.price_quotes DROP COLUMN promo_ends_on");
const missingSupplierPromo = (await db.query(auditSql)).rows.find((row) => row.no === 57);
await db.exec("ROLLBACK");
check("the audit flags a database without supplier promotions (202612190004)",
  missingSupplierPromo?.status === "FAIL" && /promo_ends_on/.test(missingSupplierPromo.detail)
    && !/promo_starts_on/.test(missingSupplierPromo.detail) && /202612190004/.test(missingSupplierPromo.fix),
  JSON.stringify(missingSupplierPromo));

await db.exec("BEGIN");
await db.exec("ALTER TABLE public.price_quotes DROP COLUMN min_order_qty");
const missingBulkCheck = (await db.query(auditSql)).rows.find((row) => row.no === 55);
await db.exec("ROLLBACK");
check("the audit flags a database without bulk prices (202612110002)",
  missingBulkCheck?.status === "FAIL" && /min_order_qty/.test(missingBulkCheck.detail)
    && /202612110002/.test(missingBulkCheck.fix), JSON.stringify(missingBulkCheck));

await db.exec("BEGIN");
await db.exec(`DROP TABLE public.true_cost_items; ALTER TABLE public.expenses DROP CONSTRAINT expenses_category_check,
  ADD CONSTRAINT expenses_category_check CHECK (category IN ('rent', 'other'))`);
const missingTrueCost = (await db.query(auditSql)).rows.find((row) => row.no === 56);
await db.exec("ROLLBACK");
check("the audit flags a database without true costs or the new expense categories",
  missingTrueCost?.status === "FAIL" && /true_cost_items/.test(missingTrueCost.detail) && /expenses_category_check/.test(missingTrueCost.detail)
    && !/true_cost_settings/.test(missingTrueCost.detail), JSON.stringify(missingTrueCost));

await db.exec("BEGIN");
await db.exec("ALTER TABLE public.menu_price_promotions DROP CONSTRAINT menu_price_promotions_no_overlap");
const looseOverlapCheck = (await db.query(auditSql)).rows.find((row) => row.no === 54);
await db.exec("DROP TABLE public.menu_price_promotions");
const missingPromoCheck = (await db.query(auditSql)).rows.find((row) => row.no === 54);
await db.exec("ROLLBACK");
check("the audit flags a promotion table without its overlap guard",
  looseOverlapCheck?.status === "FAIL" && /no_overlap/.test(looseOverlapCheck.detail)
    && !/ตาราง menu_price_promotions/.test(looseOverlapCheck.detail), JSON.stringify(looseOverlapCheck));
check("the audit flags a database without promotional prices (202612110001)",
  missingPromoCheck?.status === "FAIL" && /ตาราง menu_price_promotions/.test(missingPromoCheck.detail)
    && /202612110001/.test(missingPromoCheck.fix), JSON.stringify(missingPromoCheck));

await db.exec("BEGIN");
await db.exec(previousReconcile);
const oldPayoutCheck = (await db.query(auditSql)).rows.find((row) => row.no === 53);
await db.exec("ROLLBACK");
check("the audit flags an outdated payout reconciliation function", oldPayoutCheck?.status === "FAIL");

// The audit must also catch real problems.
await db.exec(`
  CREATE TABLE public.leaky (organization_id uuid);
  GRANT SELECT ON public.leaky TO anon;
  GRANT INSERT ON public.daily_sales_summaries TO authenticated;
  CREATE FUNCTION public.sneaky() RETURNS int LANGUAGE sql SECURITY DEFINER AS $$ SELECT 1 $$;
`);
const bad = Object.fromEntries((await db.query(auditSql)).rows.map((r) => [r.no, r]));
check("it flags a table without RLS", bad[10].status === "FAIL" && /leaky/.test(bad[10].detail), JSON.stringify(bad[10]));
check("it flags a table readable by anon", bad[20].status === "FAIL" && /leaky/.test(bad[20].detail), JSON.stringify(bad[20]));
check("it flags money tables that users can write directly",
  bad[21].status === "FAIL" && /daily_sales_summaries/.test(bad[21].detail), JSON.stringify(bad[21]));
check("it flags SECURITY DEFINER without search_path and anon-callable functions",
  bad[30].status === "FAIL" && /sneaky/.test(bad[30].detail) && bad[31].status === "FAIL" && /sneaky/.test(bad[31].detail),
  JSON.stringify([bad[30], bad[31]]));
await db.exec(`
  DROP TABLE public.leaky; DROP FUNCTION public.sneaky();
  REVOKE INSERT ON public.daily_sales_summaries FROM authenticated;
  DROP TABLE public.organization_members; DROP SCHEMA storage CASCADE;
`);

console.log("== money math");
await db.exec(`DROP FUNCTION public.get_recipe_total_cost(uuid, text); ${fixedRecipeCost}`);
await db.exec(`INSERT INTO public.sales_channel_settings (organization_id, channel, gp_percent)
               VALUES ('${org}', 'grab', 32.1)`);
r = (await save("grab", "2026-12-02", null, 2)).rows[0].r;
check("estimate = gross - GP (200 x (1 - 0.321) = 135.80)", near(r.net_received, 135.8), JSON.stringify(r));
check("food cost = qty x cost per serving", near(r.food_cost, 20));

r = (await save("grab", "2026-12-03", null, 1, 10)).rows[0].r;
check("shop discount is deducted (100 - 10 - 32.10 = 57.90)", near(r.net_received, 57.9), JSON.stringify(r));

await db.exec(`UPDATE public.sales_channel_settings SET gp_percent = 20 WHERE channel = 'grab'`);
r = (await save("grab", "2026-12-02", null, 3)).rows[0].r;
check("re-saving a day keeps that day's GP snapshot (300 x 0.679 = 203.70)", near(r.net_received, 203.7),
  JSON.stringify(r));

console.log("== finance report");
await db.exec(`INSERT INTO public.expenses (organization_id, expense_date, category, description, amount)
               VALUES ('${org}', '2026-12-02', 'rent', 'rent', 50)`);
const rep = (await db.query(
  `SELECT public.get_finance_report($1, '2026-12-01', '2026-12-31') AS r`, [org])).rows[0].r;
const t = rep.totals;
// lineman 12-02: gross 100, payout 70 | grab 12-02: gross 300, net 203.70 | grab 12-03: gross 100, net 57.90
check("gross sales total", near(t.gross_sales, 500), JSON.stringify(t));
check("net received total", near(t.net_received, 331.6), JSON.stringify(t));
check("app fees = gross - discount - net", near(t.app_fees, 500 - 10 - 331.6), JSON.stringify(t));
check("food cost + expenses totals", near(t.food_cost, 50) && near(t.expenses, 50));
const menuNet = rep.menus.reduce((sum, m) => sum + Number(m.net), 0);
check("per-menu net adds up to total net received", near(menuNet, 331.6), String(menuNet));

console.log("== permissions");
await db.exec(`SET app.role = 'kitchen'`);
e = await fails(() => save("grab", "2026-12-04", 50));
check("kitchen cannot save sales", !!e && /owners and managers/.test(e.message), e?.message);
e = await fails(() => db.query(`SELECT public.get_finance_report($1, '2026-12-01', '2026-12-31')`, [org]));
check("kitchen cannot read the finance report", !!e && /owners and managers/.test(e.message), e?.message);
await db.exec(`SET app.role = 'owner'`);

console.log("== 0011: base unit lock");
const ing1 = "44444444-4444-4444-4444-444444444444";
const ing2 = "55555555-5555-5555-5555-555555555555";
await db.exec(`
  INSERT INTO public.ingredients (organization_id, id, name) VALUES ('${org}', '${ing1}', 'rice'), ('${org}', '${ing2}', 'oil');
  INSERT INTO public.inventory_lots (organization_id, ingredient_id) VALUES ('${org}', '${ing1}');
`);
e = await fails(() => db.exec(`UPDATE public.ingredients SET base_unit_code = 'ml' WHERE id = '${ing2}'`));
check("unit change allowed with no stock history", e === null, e?.message);
e = await fails(() => db.exec(`UPDATE public.ingredients SET base_unit_code = 'ml' WHERE id = '${ing1}'`));
check("unit change rejected once a lot exists", !!e && /base unit cannot change/.test(e.message), e?.message);
e = await fails(() => db.exec(`UPDATE public.ingredients SET name = 'jasmine rice', base_unit_code = 'g' WHERE id = '${ing1}'`));
check("rename with the same unit still allowed", e === null, e?.message);

console.log("== supabase/pending one-paste files");
// A one-paste file is a copy of migrations: it must not drift from them (a fix made to one file only would be lost).
const normalize = (text) => text.replace(/\r\n/g, "\n").trim();
for (const name of readdirSync(resolve(root, "supabase/pending")).filter((file) => file.endsWith(".sql"))) {
  const parts = readFileSync(resolve(root, "supabase/pending", name), "utf8").split(/^-- ===== file: (.+?) =====\r?$/m);
  const drifted = [];
  for (let i = 1; i < parts.length; i += 2) {
    if (normalize(parts[i + 1]) !== normalize(readFileSync(resolve(root, parts[i]), "utf8"))) drifted.push(parts[i]);
  }
  check(`${name} matches the migrations it copies`, parts.length > 1 && drifted.length === 0,
    parts.length > 1 ? drifted.join(", ") : "no -- ===== file: markers");
}

console.log(failures === 0 ? "\nALL PASSED" : `\n${failures} FAILED`);
process.exit(failures === 0 ? 0 : 1);
