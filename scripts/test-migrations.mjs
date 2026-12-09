// Regression tests for the money-related SQL, run in an in-memory Postgres (PGlite).
//
//   npm run test:sql
//
// The real base tables (organizations, ingredients, ...) are not in this repo, so the
// handful this test touches are stubbed below. The migrations under test are the real files.
import { PGlite } from "@electric-sql/pglite";
import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const read = (f) => readFileSync(resolve(root, "supabase/migrations", f), "utf8");

const db = new PGlite();
let failures = 0;
const check = (name, ok, extra = "") => {
  console.log(`${ok ? "PASS" : "FAIL"}  ${name}${!ok && extra ? "  -> " + extra : ""}`);
  if (!ok) failures++;
};
const fails = async (fn) => {
  try { await fn(); return null; } catch (e) { return e; }
};
const near = (a, b) => Math.abs(Number(a) - b) < 0.005;

await db.exec(`
  CREATE ROLE anon; CREATE ROLE authenticated;
  CREATE SCHEMA auth;
  CREATE TABLE auth.users (id uuid PRIMARY KEY);
  CREATE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql STABLE
    AS $$ SELECT nullif(current_setting('app.uid', true), '')::uuid $$;
  CREATE SCHEMA private;
  CREATE FUNCTION private.has_org_role(o uuid, roles text[]) RETURNS boolean LANGUAGE sql STABLE
    AS $$ SELECT current_setting('app.role', true) = ANY(roles) $$;
  CREATE TABLE public.menu_recipes (
    organization_id uuid NOT NULL, id uuid NOT NULL, name text NOT NULL, is_active boolean NOT NULL DEFAULT true,
    PRIMARY KEY (organization_id, id));
  CREATE FUNCTION public.get_recipe_total_cost(p uuid, m text)
    RETURNS TABLE (cost_per_serving numeric, has_missing_cost_data boolean) LANGUAGE sql
    AS $$ SELECT 10::numeric, false $$;
  CREATE TABLE public.ingredients (
    organization_id uuid NOT NULL, id uuid NOT NULL, name text, base_unit_code text NOT NULL DEFAULT 'g',
    PRIMARY KEY (organization_id, id));
  CREATE TABLE public.inventory_lots (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(), organization_id uuid NOT NULL, ingredient_id uuid NOT NULL);
  CREATE TABLE public.stock_receipts (organization_id uuid, id uuid, received_at timestamptz);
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

console.log("== scripts/audit-security.sql");
await db.exec(`
  CREATE TABLE public.organization_members (organization_id uuid, user_id uuid, role text);
  INSERT INTO public.organization_members VALUES ('${org}', '${user}', 'owner');
  CREATE SCHEMA storage;
  CREATE TABLE storage.buckets (name text, public boolean);
`);
// The stand-in tables above are not under test: lock them down the way the real project is.
await db.exec(`
  ALTER TABLE public.menu_recipes ENABLE ROW LEVEL SECURITY;
  ALTER TABLE public.ingredients ENABLE ROW LEVEL SECURITY;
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
const failing = auditRows.filter((r) => r.status === "FAIL" && r.no !== 99);
check("a database with every migration applied has no FAIL row", failing.length === 0,
  JSON.stringify(failing.map((r) => [r.no, r.detail])));
check("every migration check passes (functions, triggers, save_daily_sales version)",
  [50, 51, 52].every((n) => byNo[n]?.status === "OK"), JSON.stringify([50, 51, 52].map((n) => byNo[n])));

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

console.log(failures === 0 ? "\nALL PASSED" : `\n${failures} FAILED`);
process.exit(failures === 0 ? 0 : 1);
