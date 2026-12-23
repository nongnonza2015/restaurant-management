import Link from "next/link";
import Image from "next/image";
import {
  ArrowRight, ArrowUpRight, Banknote, Bike, CalendarClock, CircleCheck, ClipboardList, Landmark,
  Lightbulb, Lock, PackageOpen, PackagePlus, PackageSearch, ShoppingCart, TrendingDown, TrendingUp, UtensilsCrossed,
} from "lucide-react";
import type { LucideIcon } from "lucide-react";
import { redirect } from "next/navigation";
import { Suspense, type ReactNode } from "react";
import { MenuSetOffer } from "@/app/menu-set/menu-set-offer";
import type { Role } from "@/components/app-sidebar";
import { LoadingPanel, LoadingTiles } from "@/components/skeleton";
import { addDays } from "@/lib/format";
import { createClient } from "@/lib/supabase/server";
import { hasEnvVars } from "@/lib/utils";
import { readAll } from "@/lib/read-all";
import { readPriceRises } from "@/lib/price-rise-data";
import { readActivePricePromotions } from "@/lib/menu-price-promotions";
import {
  APP_CHANNELS,
  CHANNEL_LABELS,
  FINANCE_MIGRATION_HINT,
  isAppChannel,
  isMissingFinanceTable,
  SALES_CHANNELS,
  type SalesChannel,
  vatStatus,
} from "@/lib/finance";

const EXPIRY_DAYS = 7;
const STALE_PAYOUT_DAYS = 14; // app sales older than this with no matched transfer are worth a look
const STOCK_QUANTITY_SCALE = 1_000;
const quantity = new Intl.NumberFormat("th-TH", { maximumFractionDigits: 3 });
const bangkokDate = new Intl.DateTimeFormat("sv-SE", { timeZone: "Asia/Bangkok" });
const thaiDate = new Intl.DateTimeFormat("th-TH", {
  dateStyle: "medium",
  timeZone: "Asia/Bangkok",
});
const baht = new Intl.NumberFormat("th-TH", { style: "currency", currency: "THB", maximumFractionDigits: 2 });
const percent = new Intl.NumberFormat("th-TH", { style: "percent", maximumFractionDigits: 1 });

/** Grams and millilitres cost fractions of a baht, so those are shown per kilogram and litre. */
const unitPrice = (cost: number, unit: string) => unit === "g" ? `${baht.format(cost * 1000)}/กก.`
  : unit === "ml" ? `${baht.format(cost * 1000)}/ลิตร` : `${baht.format(cost)}/${unit === "pcs" ? "ชิ้น" : unit}`;

async function readAlerts(supabase: Awaited<ReturnType<typeof createClient>>, organizationId: string) {
  const today = bangkokDate.format(new Date());
  const cutoff = new Date(`${today}T00:00:00Z`);
  cutoff.setUTCDate(cutoff.getUTCDate() + EXPIRY_DAYS);
  const lastExpiryDate = cutoff.toISOString().slice(0, 10);

  const [ingredients, lots, warehouses] = await Promise.all([
    readAll((from, to) =>
      supabase.from("ingredients")
        .select("id, name, base_unit_code, min_stock_qty, is_active", { count: "exact" })
        .eq("organization_id", organizationId)
        .order("id").range(from, to),
    ),
    readAll((from, to) =>
      supabase.from("inventory_lots")
        .select("id, ingredient_id, warehouse_id, lot_code, expiry_date, remaining_qty_base", { count: "exact" })
        .eq("organization_id", organizationId)
        .gt("remaining_qty_base", 0)
        .gte("expiry_date", today)
        .order("id").range(from, to),
    ),
    readAll((from, to) =>
      supabase.from("warehouses")
        .select("id, name, is_active", { count: "exact" })
        .eq("organization_id", organizationId)
        .order("id").range(from, to),
    ),
  ]);

  const ingredientsById = new Map(ingredients.map((item) => [item.id, item]));
  const warehousesById = new Map(warehouses.map((warehouse) => [warehouse.id, warehouse]));
  const usableByIngredient = new Map<string, number>();
  const expiring = lots.flatMap((lot) => {
    const remaining = Number(lot.remaining_qty_base);
    const warehouse = warehousesById.get(lot.warehouse_id);
    if (warehouse?.is_active) {
      // Sum the three-decimal lot quantities as integers to compare the threshold accurately.
      const current = usableByIngredient.get(lot.ingredient_id) ?? 0;
      usableByIngredient.set(lot.ingredient_id, current + Math.round(remaining * STOCK_QUANTITY_SCALE));
    }
    const ingredient = ingredientsById.get(lot.ingredient_id);
    return ingredient && lot.expiry_date <= lastExpiryDate
      ? [{ ...lot, ingredient, remaining, warehouse }]
      : [];
  }).sort((a, b) => a.expiry_date.localeCompare(b.expiry_date) || a.lot_code.localeCompare(b.lot_code));
  const lowStock = ingredients.flatMap((item) => {
    const minimum = Number(item.min_stock_qty);
    const usable = (usableByIngredient.get(item.id) ?? 0) / STOCK_QUANTITY_SCALE;
    return item.is_active && minimum > 0 && usable <= minimum
      ? [{ ...item, minimum, usable }]
      : [];
  }).sort((a, b) => a.usable / a.minimum - b.usable / b.minimum || a.name.localeCompare(b.name, "th"));

  return { today, lowStock, expiring };
}

function AlertSection({ title, description, count, empty, icon: Icon, children }: {
  title: string;
  description: string;
  count: number;
  empty: string;
  icon: LucideIcon;
  children: ReactNode;
}) {
  return (
    <section className="lablarr-panel overflow-hidden rounded-2xl">
      <div className="flex items-start gap-3 border-b border-[#e8ede4] p-4 sm:p-5">
        <span className={`grid size-10 shrink-0 place-items-center rounded-xl ${count > 0 ? "bg-[#f9eed8] text-amber-900" : "bg-[#e8f2e6] text-emerald-800"}`}>
          <Icon className="size-5" aria-hidden="true" />
        </span>
        <div>
          <h3 className="font-bold text-emerald-950 sm:text-lg">{title}</h3>
          <p className="mt-1 text-xs leading-relaxed text-slate-600 sm:text-sm">{description}</p>
        </div>
        <span className={"ml-auto shrink-0 rounded-full px-2.5 py-1 text-sm font-semibold tabular-nums " +
          (count ? "bg-amber-100 text-amber-900" : "bg-slate-100 text-slate-700")}>
          {quantity.format(count)}
        </span>
      </div>
      {count > 0 ? (
        <ul className="divide-y divide-[#edf1e9] px-4 sm:px-5">{children}</ul>
      ) : (
        <p className="flex items-center gap-2 px-4 py-5 text-sm text-slate-600 sm:px-5">
          <CircleCheck className="size-4 shrink-0 text-emerald-700" aria-hidden="true" />
          {empty}
        </p>
      )}
    </section>
  );
}

type Supabase = Awaited<ReturnType<typeof createClient>>;
type ReportTotals = { gross_sales: number; net_received: number; food_cost: number; expenses: number; order_count: number; has_missing_cost?: boolean };

// A section's data is started once at the top of the page and awaited by every part that needs it.
type Loaded<T> = { ok: true; value: T } | { ok: false };
function settle<T>(promise: Promise<T>): Promise<Loaded<T>> {
  return promise.then((value) => ({ ok: true as const, value }), () => ({ ok: false as const }));
}
type MoneyData = Awaited<ReturnType<typeof readMoney>>;
type RiseData = Awaited<ReturnType<typeof readPriceRises>>;
type StockData = Awaited<ReturnType<typeof readAlerts>>;

const num = (v: unknown) => Number(v) || 0;

function sameDayLastMonth(isoDate: string) {
  const [y, m, day] = isoDate.split("-").map(Number);
  const lastDay = new Date(Date.UTC(y, m - 1, 0)).getUTCDate(); // last day of previous month
  const d = new Date(Date.UTC(y, m - 2, Math.min(day, lastDay)));
  return d.toISOString().slice(0, 10);
}

async function readMoney(supabase: Supabase, organizationId: string, role: Role) {
  const today = bangkokDate.format(new Date());
  const yesterday = addDays(today, -1);
  const monthStart = `${today.slice(0, 7)}-01`;
  const lastMonthEnd = sameDayLastMonth(today);
  const lastMonthStart = `${lastMonthEnd.slice(0, 7)}-01`;

  const count = (table: string) => supabase.from(table)
    .select("id", { count: "exact", head: true }).eq("organization_id", organizationId);
  const prevMonthEnd = addDays(monthStart, -1);
  const prevMonthStart = `${prevMonthEnd.slice(0, 7)}-01`;
  const [thisMonth, lastMonth, yearToDate, recent, settings, prices, promotions, menus, lotCount, productionCount, salesCount,
    stalePayouts, lock, prevMonthSales] = await Promise.all([
    supabase.rpc("get_finance_report", { p_organization_id: organizationId, p_start_date: monthStart, p_end_date: today }),
    supabase.rpc("get_finance_report", { p_organization_id: organizationId, p_start_date: lastMonthStart, p_end_date: lastMonthEnd }),
    supabase.rpc("get_finance_report", { p_organization_id: organizationId, p_start_date: `${today.slice(0, 4)}-01-01`, p_end_date: today }),
    supabase.from("daily_sales_summaries").select("channel, sale_date, gross_amount, order_count")
      .eq("organization_id", organizationId).gte("sale_date", addDays(today, -14)).lte("sale_date", yesterday),
    supabase.from("sales_channel_settings").select("channel, gp_percent").eq("organization_id", organizationId),
    readAll<{ channel: string; recipe_id: string; price: number }>((from, to) =>
      supabase.from("channel_menu_prices").select("channel, recipe_id, price").eq("organization_id", organizationId)
        .order("channel").order("recipe_id").range(from, to),
    ).catch(() => null),
    readActivePricePromotions(supabase, organizationId, today).catch(() => null),
    supabase.rpc("get_recipe_profit_report", { p_organization_id: organizationId, p_service_mode: "takeaway" }),
    count("inventory_lots"),
    count("production_batches"),
    count("daily_sales_summaries"),
    // The three below belong to later migrations (payouts, closing the books). If they are not installed
    // yet the read simply errors and the matching to-do is left out, so the app can be deployed first.
    supabase.from("daily_sales_summaries").select("sale_date", { count: "exact" })
      .eq("organization_id", organizationId).in("channel", [...APP_CHANNELS])
      .is("payout_batch_id", null).is("payout_amount", null)
      .lt("sale_date", addDays(today, -STALE_PAYOUT_DAYS)).order("sale_date").limit(1),
    supabase.from("accounting_locks").select("closed_through").eq("organization_id", organizationId).maybeSingle(),
    count("daily_sales_summaries").gte("sale_date", prevMonthStart).lte("sale_date", prevMonthEnd),
  ]);

  const missingTable = [thisMonth, recent, settings].some((r) => isMissingFinanceTable(r.error));
  if (missingTable) return { kind: "missing" as const };
  if (thisMonth.error || lastMonth.error || recent.error) throw new Error("finance read failed");

  const totals = (thisMonth.data as { totals: ReportTotals }).totals;
  // Today counts only once its sales are recorded: until the evening it would look like a day without customers.
  const daySales = (report: unknown) => (report as { daily_sales: { label: string; value: number }[] }).daily_sales;
  const comparedThrough = daySales(thisMonth.data).some((d) => d.label === today) ? today : yesterday;
  const lastMonthThrough = comparedThrough >= monthStart ? sameDayLastMonth(comparedThrough) : null;
  const lastMonthSales = daySales(lastMonth.data).filter((d) => lastMonthThrough !== null && d.label <= lastMonthThrough)
    .reduce((sum, d) => sum + num(d.value), 0);
  const recentRows = (recent.data ?? []) as { channel: SalesChannel; sale_date: string; gross_amount: number; order_count: number }[];
  const yesterdayRows = recentRows.filter((r) => r.sale_date === yesterday);
  // Only the delivery apps are nagged about: a quiet day at the counter is normal, a missing app day is not.
  const usedChannels = APP_CHANNELS.filter((c) => recentRows.some((r) => r.channel === c));
  const missingYesterday = usedChannels.filter((c) => !yesterdayRows.some((r) => r.channel === c));

  // Menus that lose money on an app after GP (needs GP set and a full cost).
  const gpByChannel = new Map<SalesChannel, number>();
  for (const row of (settings.data ?? []) as { channel: SalesChannel; gp_percent: number | null }[]) {
    if (row.gp_percent !== null) gpByChannel.set(row.channel, Number(row.gp_percent) / 100);
  }
  const ownPrice = new Map<string, number>();
  for (const row of prices ?? []) {
    ownPrice.set(`${row.channel}:${row.recipe_id}`, Number(row.price));
  }
  const promotionPrice = new Map((promotions ?? []).map((row) => [`${row.channel}:${row.recipe_id}`, Number(row.price)]));
  const costAlertsAvailable = !settings.error && !menus.error && prices !== null && promotions !== null;
  const availableMenus = costAlertsAvailable ? menus.data ?? [] : [];
  const losing = (availableMenus as { recipe_id: string; recipe_name: string; selling_price: number | null; cost_per_serving: number | null }[])
    .flatMap((menu) => SALES_CHANNELS.flatMap((channel) => {
      // Walk-in sales have no GP: an unset value means 0%. Apps without a GP are skipped.
      const gp = gpByChannel.get(channel) ?? (isAppChannel(channel) ? undefined : 0);
      const key = `${channel}:${menu.recipe_id}`;
      const price = promotionPrice.get(key) ?? ownPrice.get(key) ?? (menu.selling_price === null ? null : Number(menu.selling_price));
      if (gp === undefined || price === null || menu.cost_per_serving === null) return [];
      const profit = price * (1 - gp) - Number(menu.cost_per_serving);
      return profit < 0 ? [{ key: `${channel}:${menu.recipe_id}`, name: menu.recipe_name, channel, price, profit }] : [];
    }))
    .sort((a, b) => a.profit - b.profit);
  // Menus whose numbers are incomplete, so profit figures for them are not trustworthy.
  const incomplete = (availableMenus as { recipe_id: string; recipe_name: string; selling_price: number | null; cost_per_serving: number | null }[])
    .flatMap((menu) => {
      const problems = [
        menu.cost_per_serving === null ? "ต้นทุนวัตถุดิบไม่ครบ" : null,
        menu.selling_price === null && !SALES_CHANNELS.some((c) => ownPrice.has(`${c}:${menu.recipe_id}`)) ? "ยังไม่ได้ตั้งราคาขาย" : null,
      ].filter((p): p is string => p !== null);
      return problems.length ? [{ id: menu.recipe_id, name: menu.recipe_name, problems }] : [];
    })
    .sort((a, b) => a.name.localeCompare(b.name, "th"));

  // Getting-started checklist for a shop still in its trial period. Hidden once everything is done.
  const menuCount = (menus.data ?? []).length;
  const setup = [
    { done: APP_CHANNELS.every((c) => gpByChannel.has(c)), label: "ตั้ง % GP ครบทุกแอป (รวม VAT เช่น 32.1)", href: "/sales-channels" },
    { done: menuCount > 0, label: "สร้างสูตรเมนูที่จะขาย", href: "/recipes/new" },
    { done: menuCount > 0 && incomplete.length === 0, label: "ใส่ต้นทุนและราคาเมนูให้ครบ", href: "/recipes" },
    { done: (lotCount.count ?? 0) > 0, label: "รับวัตถุดิบเข้าคลังครั้งแรก", href: "/stock-receiving" },
    { done: (productionCount.count ?? 0) > 0, label: "ลองบันทึกการผลิต (ตัดสต็อก)", href: "/production" },
    { done: (salesCount.count ?? 0) > 0, label: "ลองบันทึกยอดขาย 1 วัน", href: "/sales" },
  ];

  return {
    kind: "ok" as const,
    setup,
    yesterday,
    yesterdaySales: yesterdayRows.reduce((sum, r) => sum + num(r.gross_amount), 0),
    yesterdayOrders: yesterdayRows.reduce((sum, r) => sum + num(r.order_count), 0),
    yesterdayRecorded: yesterdayRows.length > 0,
    monthSales: num(totals.gross_sales),
    lastMonthSales,
    lastMonthEnd: lastMonthThrough ?? lastMonthEnd,
    comparable: lastMonthThrough !== null,
    monthProfit: num(totals.net_received) - num(totals.food_cost) - num(totals.expenses),
    monthExpenses: num(totals.expenses),
    // Null when the year-to-date read failed, so a failed read never looks like "far from the limit".
    vat: yearToDate.error ? null : vatStatus(num((yearToDate.data as { totals: ReportTotals }).totals.gross_sales)),
    monthMissingCost: Boolean(totals.has_missing_cost),
    stalePayouts: stalePayouts.error ? null : { count: stalePayouts.count ?? 0, oldest: (stalePayouts.data?.[0] as { sale_date: string } | undefined)?.sale_date ?? null },
    // Only the owner can close the books, and only from the 5th (give the month a chance to finish its paperwork).
    closeReminder: role === "owner" && !lock.error && !prevMonthSales.error && (prevMonthSales.count ?? 0) > 0
      && Number(today.slice(8, 10)) >= 5
      && (lock.data === null || (lock.data as { closed_through: string }).closed_through < prevMonthEnd)
      ? { monthEnd: prevMonthEnd } : null,
    missingYesterday,
    losing,
    incomplete,
    costAlertsAvailable,
  };
}

function MoneyTile({ label, value, hint, tone = "plain" }: { label: string; value: string; hint?: string; tone?: "plain" | "good" | "bad" }) {
  return (
    <div className={`lablarr-panel min-w-0 rounded-2xl p-4 sm:p-5 ${tone === "good" ? "bg-[#f1f7eb]" : tone === "bad" ? "bg-[#fcf6e9]" : ""}`}>
      <p className="text-sm text-slate-600">{label}</p>
      <p className={`mt-1 break-words text-2xl font-bold tabular-nums ${tone === "bad" ? "text-red-700" : tone === "good" ? "text-emerald-800" : "text-slate-900"}`}>
        {value}
      </p>
      {hint && <p className="mt-1 text-xs text-slate-500">{hint}</p>}
    </div>
  );
}

async function MoneySummary({ result }: { result: Promise<Loaded<MoneyData>> }) {
  const loaded = await result;
  if (!loaded.ok) {
    return <p role="alert" className="text-red-700">โหลดสรุปยอดขายไม่สำเร็จ กรุณาลองใหม่</p>;
  }
  const money = loaded.value;
  if (money.kind === "missing") {
    return <p className="rounded-lg bg-amber-50 p-4 text-sm text-amber-800">{FINANCE_MIGRATION_HINT}</p>;
  }

  const change = money.lastMonthSales > 0 ? money.monthSales / money.lastMonthSales - 1 : null;
  const yesterdayLabel = thaiDate.format(new Date(`${money.yesterday}T00:00:00Z`));

  return (
    <section aria-labelledby="money-overview" className="space-y-4">
      <div className="flex flex-wrap items-end justify-between gap-x-4 gap-y-1">
        <h2 id="money-overview" className="text-xl font-bold text-emerald-950 sm:text-2xl">ยอดขายและกำไร</h2>
        <Link href="/finance" className="inline-flex min-h-10 items-center gap-2 rounded-xl border border-[#dce5d5] bg-[#fffefa] px-3 text-sm font-semibold text-emerald-900 transition-colors hover:bg-[#e8f2e6]">
          ดูบัญชีเต็ม <ArrowRight className="size-4" aria-hidden="true" />
        </Link>
      </div>
      <div className="grid gap-4 sm:grid-cols-3">
        <MoneyTile
          label={`ยอดขายเมื่อวาน (${yesterdayLabel})`}
          value={money.yesterdayRecorded ? baht.format(money.yesterdaySales) : "ยังไม่บันทึก"}
          hint={money.yesterdayRecorded ? `${quantity.format(money.yesterdayOrders)} ออเดอร์ · ทุกช่องทางรวมกัน` : "กรอกได้ที่หน้าบันทึกยอดขาย"}
          tone={money.yesterdayRecorded ? "plain" : "bad"}
        />
        <MoneyTile
          label="ยอดขายเดือนนี้"
          value={baht.format(money.monthSales)}
          hint={change === null
            ? money.comparable ? "เดือนที่แล้วยังไม่มีข้อมูลให้เทียบ" : "วันแรกของเดือน จะเทียบกับเดือนที่แล้วเมื่อลงยอดของวันนี้"
            : `${change === 0 ? "เท่าเดิม" : `${change > 0 ? "เพิ่ม" : "ลด"} ${percent.format(Math.abs(change))}`} เทียบเดือนที่แล้วถึงวันที่ ${Number(money.lastMonthEnd.slice(8))} (${baht.format(money.lastMonthSales)})`}
          tone={change === null || change === 0 ? "plain" : change > 0 ? "good" : "bad"}
        />
        <MoneyTile
          label="กำไรเดือนนี้ตามที่บันทึก"
          value={baht.format(money.monthProfit)}
          hint={`ยอดรับ − ต้นทุนอาหาร − รายจ่ายที่จดไว้ ${baht.format(money.monthExpenses)}${money.monthMissingCost ? " · บางเมนูไม่มีราคาหรือใช้ราคาประเมิน กำไรอาจไม่ตรง" : ""}`}
          tone={money.monthProfit >= 0 ? "good" : "bad"}
        />
      </div>

      {money.costAlertsAvailable && money.setup.some((step) => !step.done) && (
        <section aria-labelledby="setup-title" className="lablarr-panel rounded-2xl p-4 sm:p-5">
          <div className="flex flex-wrap items-baseline justify-between gap-2">
            <h3 id="setup-title" className="font-bold text-emerald-950 sm:text-lg">เริ่มต้นใช้งาน</h3>
            <p className="text-sm text-slate-600">
              ทำแล้ว {money.setup.filter((step) => step.done).length} จาก {money.setup.length} · กล่องนี้จะหายไปเมื่อครบ
            </p>
          </div>
          <ol className="mt-3 grid gap-2 sm:grid-cols-2">
            {money.setup.map((step) => (
              <li key={step.label}>
                {step.done ? (
                  <span className="flex min-h-11 items-center gap-2 rounded-xl bg-[#f1f7eb] px-3 text-sm text-slate-600">
                    <CircleCheck className="size-4 shrink-0 text-emerald-700" aria-hidden="true" />
                    <span className="line-through decoration-slate-400">{step.label}</span>
                    <span className="sr-only">(ทำแล้ว)</span>
                  </span>
                ) : (
                  <Link href={step.href} className="flex min-h-11 items-center gap-2 rounded-xl border border-[#dce5d5] bg-white px-3 text-sm font-semibold text-emerald-950 hover:border-emerald-500">
                    <span className="size-4 shrink-0 rounded-full border-2 border-emerald-700" aria-hidden="true" />
                    {step.label}
                    <ArrowUpRight className="ml-auto size-4 shrink-0 text-emerald-700" aria-hidden="true" />
                  </Link>
                )}
              </li>
            ))}
          </ol>
        </section>
      )}

      {!money.costAlertsAvailable && <p role="status" className="text-sm text-slate-600">โหลดข้อมูลราคาและต้นทุนสำหรับแจ้งเตือนกำไรไม่ครบ</p>}
      {money.losing.length > 0 && (
        <AlertSection
          title="เมนูที่ขายแล้วขาดทุนหลังหัก GP"
          description="ราคาในแอป × (100% − GP) ยังน้อยกว่าต้นทุนต่อจานแบบกลับบ้าน ควรขึ้นราคาหรือลดต้นทุน"
          count={money.losing.length}
          empty=""
          icon={TrendingDown}
        >
          {money.losing.slice(0, 10).map((item) => (
            <li key={item.key} className="flex flex-wrap items-baseline justify-between gap-2 py-3">
              <p className="font-medium text-slate-900">{item.name} <span className="text-sm font-normal text-slate-600">· {CHANNEL_LABELS[item.channel]} ราคา {baht.format(item.price)}</span></p>
              <p className="text-sm font-semibold text-red-700">ขาดทุน {baht.format(-item.profit)} / จาน</p>
            </li>
          ))}
          <li className="pt-3">
            <Link href="/sales-channels" className="text-sm font-semibold text-emerald-800 underline underline-offset-2">ปรับราคาในหน้าตั้งค่าแอปขาย</Link>
          </li>
        </AlertSection>
      )}
      {money.incomplete.length > 0 && (
        <AlertSection
          title="เมนูที่ข้อมูลยังไม่ครบ"
          description="ต้นทุนหรือราคาของเมนูเหล่านี้ยังไม่ครบ กำไรที่ระบบคำนวณจึงยังไม่แม่น"
          count={money.incomplete.length}
          empty=""
          icon={ClipboardList}
        >
          {money.incomplete.slice(0, 10).map((item) => (
            <li key={item.id} className="flex flex-wrap items-baseline justify-between gap-2 py-3">
              <Link href={`/recipes/${item.id}`} className="font-medium text-slate-900 underline-offset-2 hover:underline">{item.name}</Link>
              <p className="text-sm text-amber-900">{item.problems.join(" · ")}</p>
            </li>
          ))}
        </AlertSection>
      )}
    </section>
  );
}

const ROLES: Role[] = ["owner", "manager", "purchasing", "kitchen"];

type Shortcut = { href: string; label: string; summary: string; icon: LucideIcon; color: string };

const GREEN = "bg-[#e8f2e6] text-emerald-900";
const AMBER = "bg-[#f8eedc] text-amber-900";
const TEAL = "bg-[#e5efec] text-teal-900";

// The three things each role most often opens the app to do.
const SHORTCUTS: Record<Role, Shortcut[]> = {
  owner: [
    { href: "/sales", label: "บันทึกยอดขายรายวัน", summary: "กรอกจำนวนจานของแต่ละแอป", icon: Bike, color: GREEN },
    { href: "/menu-insights", label: "วิเคราะห์เมนู", summary: "เมนูที่ควรดัน คุ้มทุน และแผนเตรียมของ", icon: Lightbulb, color: AMBER },
    { href: "/finance", label: "บัญชีและสถิติ", summary: "กำไร ค่าใช้จ่าย และ GP ที่จ่ายแอป", icon: Landmark, color: TEAL },
  ],
  manager: [],
  purchasing: [
    { href: "/stock-receiving", label: "รับสินค้าเข้าคลัง", summary: "บันทึกของที่ส่งมาถึง", icon: PackagePlus, color: GREEN },
    { href: "/purchase-orders", label: "ใบสั่งซื้อ", summary: "สั่งซื้อและติดตามของ", icon: ShoppingCart, color: AMBER },
    { href: "/prep-plan", label: "แผนเตรียมของ", summary: "พรุ่งนี้ต้องซื้อและเตรียมอะไร", icon: ClipboardList, color: TEAL },
  ],
  kitchen: [
    { href: "/production", label: "บันทึกการผลิต", summary: "ตัดวัตถุดิบออกจากสต็อก", icon: UtensilsCrossed, color: GREEN },
    { href: "/inventory", label: "สต็อกคงเหลือ", summary: "ดูยอดและนับของในคลัง", icon: PackageOpen, color: AMBER },
    { href: "/prep-plan", label: "แผนเตรียมของ", summary: "พรุ่งนี้ควรทำกี่จาน ใช้อะไรเท่าไร", icon: ClipboardList, color: TEAL },
  ],
};
SHORTCUTS.manager = SHORTCUTS.owner;

function QuickLinks({ role }: { role: Role }) {
  return (
    <nav aria-label="ทางลัดจัดการร้าน" className="grid gap-3 sm:grid-cols-3">
      {SHORTCUTS[role].map(({ href, label, summary, icon: Icon, color }) => (
        <Link key={href} href={href} className="lablarr-panel group flex min-w-0 items-center gap-3 rounded-2xl p-3.5 text-emerald-950 transition-colors hover:border-emerald-500 sm:flex-col sm:items-start xl:flex-row xl:items-center">
          <span className={`grid size-10 shrink-0 place-items-center rounded-xl ${color}`}><Icon className="size-5" aria-hidden="true" /></span>
          <span className="min-w-0">
            <span className="block text-sm font-bold">{label}</span>
            <span className="mt-0.5 block text-xs leading-relaxed text-slate-600">{summary}</span>
          </span>
          <ArrowUpRight className="ml-auto size-4 shrink-0 text-emerald-700 transition-transform motion-safe:group-hover:-translate-y-0.5 sm:hidden xl:block" aria-hidden="true" />
        </Link>
      ))}
    </nav>
  );
}

type Todo = { key: string; label: string; detail?: string; count: number | string; href: string; icon: LucideIcon };

/** One glance at everything that needs a decision today, linking to where it is handled. */
async function TodayStrip({ money, stock, rises }: {
  money: Promise<Loaded<MoneyData>> | null; stock: Promise<Loaded<StockData>>; rises: Promise<Loaded<RiseData>> | null;
}) {
  const [moneyResult, stockResult, riseResult] = await Promise.all([money, stock, rises]);
  const todos: Todo[] = [];

  if (moneyResult?.ok && moneyResult.value.kind === "ok") {
    const m = moneyResult.value;
    if (m.missingYesterday.length > 0) {
      todos.push({
        key: "sales", icon: Bike, href: "/sales", count: m.missingYesterday.length,
        label: "แอปที่ยังไม่ลงยอดเมื่อวาน", detail: m.missingYesterday.map((c) => CHANNEL_LABELS[c]).join(", "),
      });
    }
    if (m.stalePayouts && m.stalePayouts.count > 0) {
      todos.push({
        key: "payouts", icon: Banknote, href: "/payouts", count: m.stalePayouts.count,
        label: "วันที่ขายผ่านแอปแต่ยังไม่เทียบยอดโอน",
        detail: `ค้างเกิน ${STALE_PAYOUT_DAYS} วัน${m.stalePayouts.oldest ? ` · เก่าสุด ${thaiDate.format(new Date(`${m.stalePayouts.oldest}T00:00:00Z`))}` : ""}`,
      });
    }
    if (m.closeReminder) {
      todos.push({
        key: "close", icon: Lock, href: "/finance#close", count: "เดือนที่แล้ว",
        label: "ยังไม่ได้ปิดงวดบัญชี", detail: "ปิดงวดเพื่อล็อกตัวเลขหลังส่งให้นักบัญชี",
      });
    }
    if (m.losing.length > 0) {
      todos.push({ key: "losing", icon: TrendingDown, href: "/sales-channels", count: m.losing.length, label: "เมนูขายแล้วขาดทุนหลังหัก GP" });
    }
    if (m.vat && m.vat.level !== "ok") {
      todos.push({
        key: "vat", icon: Landmark, href: "/finance", count: percent.format(m.vat.ratio),
        label: m.vat.level === "over" ? "ยอดขายสะสมปีนี้เกินเกณฑ์จด VAT แล้ว" : "ยอดขายสะสมปีนี้ใกล้เกณฑ์จด VAT",
        detail: "ปรึกษานักบัญชีล่วงหน้า",
      });
    }
    if (m.incomplete.length > 0) {
      todos.push({ key: "incomplete", icon: ClipboardList, href: "/recipes", count: m.incomplete.length, label: "เมนูที่ต้นทุนหรือราคายังไม่ครบ" });
    }
  }
  if (riseResult?.ok && riseResult.value.rises.length > 0) {
    todos.push({
      key: "rises", icon: TrendingUp, href: "#price-rises", count: riseResult.value.rises.length,
      label: "วัตถุดิบขึ้นราคาเกิน 10%", detail: riseResult.value.rises.map((rise) => rise.name).join(", "),
    });
  }
  if (stockResult.ok) {
    if (stockResult.value.lowStock.length > 0) {
      todos.push({ key: "low", icon: PackageSearch, href: "/inventory", count: stockResult.value.lowStock.length, label: "วัตถุดิบใกล้หมด" });
    }
    if (stockResult.value.expiring.length > 0) {
      todos.push({ key: "expiring", icon: CalendarClock, href: "/inventory", count: stockResult.value.expiring.length, label: `ล็อตหมดอายุใน ${EXPIRY_DAYS} วัน` });
    }
  }

  // Only say "all clear" when every source this person can see actually loaded.
  const everythingLoaded = stockResult.ok && (rises === null || riseResult?.ok === true) && (money === null || (moneyResult?.ok === true && moneyResult.value.kind === "ok"));
  if (todos.length === 0) {
    return everythingLoaded ? (
      <p role="status" className="lablarr-panel flex items-center gap-3 rounded-2xl bg-[#f1f7eb] p-4 text-sm font-medium text-emerald-900 sm:p-5">
        <CircleCheck className="size-5 shrink-0 text-emerald-700" aria-hidden="true" />
        วันนี้ยังไม่มีเรื่องที่ต้องรีบจัดการ
      </p>
    ) : null;
  }

  return (
    <section aria-labelledby="today-title" className="space-y-3">
      <h2 id="today-title" className="text-xl font-bold text-emerald-950 sm:text-2xl">วันนี้ต้องดู</h2>
      <ul className="grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-3">
        {todos.map(({ key, label, detail, count, href, icon: Icon }) => (
          <li key={key}>
            <Link href={href} className="lablarr-panel group flex min-h-16 items-center gap-3 rounded-2xl bg-[#fcf6e9] p-3.5 transition-colors hover:border-amber-500">
              <span className="grid size-11 shrink-0 place-items-center rounded-xl bg-[#f9eed8] text-amber-900">
                <Icon className="size-5" aria-hidden="true" />
              </span>
              <span className="min-w-0 flex-1">
                <span className="block text-sm font-bold text-slate-900">{label}</span>
                {detail && <span className="mt-0.5 block truncate text-xs text-slate-600">{detail}</span>}
              </span>
              <span className="shrink-0 rounded-full bg-amber-100 px-3 py-1 text-base font-bold tabular-nums text-amber-900">
                {typeof count === "number" ? quantity.format(count) : count}
              </span>
              <ArrowRight className="size-4 shrink-0 text-amber-800 transition-transform motion-safe:group-hover:translate-x-0.5" aria-hidden="true" />
            </Link>
          </li>
        ))}
      </ul>
    </section>
  );
}

async function DashboardAlerts() {
  if (!hasEnvVars) {
    return <p role="alert">กรุณาตั้งค่าการเชื่อมต่อ Supabase ในไฟล์ .env.local</p>;
  }

  const supabase = await createClient();
  const { data: auth } = await supabase.auth.getClaims();
  if (!auth?.claims.sub) redirect("/auth/login");

  const { data: membership, error } = await supabase.from("organization_members")
    .select("organization_id, role").eq("user_id", auth.claims.sub).limit(1).maybeSingle();
  if (error) return <p role="alert" className="text-red-700">โหลดข้อมูลร้านอาหารไม่สำเร็จ กรุณาลองใหม่</p>;
  if (!membership) return <p>ไม่พบข้อมูลร้านอาหารสำหรับบัญชีนี้</p>;

  // Unknown roles get the narrowest view.
  const role = ROLES.find((r) => r === membership.role) ?? "kitchen";
  const canSeeMoney = role === "owner" || role === "manager";

  // Start every read now so the sections load side by side, not one after another.
  const money = canSeeMoney ? settle(readMoney(supabase, membership.organization_id, role)) : null;
  const rises = canSeeMoney ? settle(readPriceRises(supabase, membership.organization_id, bangkokDate.format(new Date()))) : null;
  const stock = settle(readAlerts(supabase, membership.organization_id));

  return (
    <div className="space-y-6 md:space-y-8">
      <Suspense fallback={<LoadingTiles label="กำลังรวบรวมสิ่งที่ต้องดูวันนี้…" count={3} />}>
        <TodayStrip money={money} stock={stock} rises={rises} />
      </Suspense>
      {canSeeMoney && <Suspense fallback={null}><MenuSetOffer /></Suspense>}
      <QuickLinks role={role} />
      {money && (
        <Suspense fallback={<LoadingTiles label="กำลังโหลดยอดขายและกำไร…" count={3} />}>
          <MoneySummary result={money} />
        </Suspense>
      )}
      {rises && <Suspense fallback={null}><PriceRises result={rises} /></Suspense>}
      <Suspense fallback={<LoadingPanel label="กำลังโหลดรายการแจ้งเตือนสต็อก…" rows={2} />}>
        <StockSummary result={stock} />
      </Suspense>
    </div>
  );
}

const MENUS_SHOWN = 4;

/** Ingredients whose last purchase was well above the usual price, and what each dish earns less. */
async function PriceRises({ result }: { result: Promise<Loaded<RiseData>> }) {
  const loaded = await result;
  if (!loaded.ok) return <p role="alert" className="text-sm text-red-700">ตรวจราคาวัตถุดิบที่ขึ้นไม่สำเร็จ กรุณาลองใหม่</p>;
  const { rises, partial } = loaded.value;
  if (rises.length === 0) return null;
  return (
    <div id="price-rises" className="scroll-mt-20">
      <AlertSection
        title="วัตถุดิบที่ขึ้นราคา"
        description="ราคาที่ซื้อครั้งล่าสุดสูงกว่าราคาเฉลี่ย 30 วันก่อนหน้าเกิน 10% ถ้ายังซื้อราคานี้ต่อ กำไรต่อจานจะลดลงตามนี้"
        count={rises.length}
        empty=""
        icon={TrendingUp}
      >
        {rises.slice(0, 10).map((rise) => (
          <li key={rise.ingredientId} className="py-3">
            <div className="flex flex-wrap items-baseline justify-between gap-2">
              <p className="font-medium text-slate-900">{rise.name}</p>
              <p className="text-sm font-semibold text-red-700">ขึ้น {percent.format(rise.rise)}</p>
            </div>
            <p className="text-sm text-slate-600">
              ซื้อเมื่อ {thaiDate.format(new Date(`${rise.receivedOn}T00:00:00+07:00`))} ราคา {unitPrice(rise.latest, rise.unit)} · {rise.comparedWith === "average" ? "เฉลี่ยเดิม" : "ครั้งก่อน"} {unitPrice(rise.usual, rise.unit)}
            </p>
            <p className="mt-1 text-sm text-slate-700">
              {rise.menus.length === 0 ? "ยังไม่มีเมนูที่เปิดขายใช้วัตถุดิบนี้" : (
                <>
                  กำไรต่อจานลดลง: {rise.menus.slice(0, MENUS_SHOWN).map((menu) => `${menu.name} ${baht.format(menu.lost)}`).join(" · ")}
                  {rise.menus.length > MENUS_SHOWN && ` และอีก ${rise.menus.length - MENUS_SHOWN} เมนู`}
                </>
              )}
            </p>
          </li>
        ))}
        {partial && <li className="py-3 text-sm text-amber-900">บางเมนูโหลดสูตรไม่สำเร็จ รายชื่อเมนูที่กระทบจึงอาจไม่ครบ</li>}
        <li className="flex flex-wrap gap-x-4 text-sm font-semibold text-emerald-800">
          <Link href="/sales-channels" className="inline-flex min-h-11 items-center underline underline-offset-2">ไปปรับราคาขาย</Link>
          <Link href="/price-compare" className="inline-flex min-h-11 items-center underline underline-offset-2">เทียบราคาแหล่งซื้อ</Link>
        </li>
      </AlertSection>
    </div>
  );
}

async function StockSummary({ result }: { result: Promise<Loaded<StockData>> }) {
  const loaded = await result;
  if (!loaded.ok) {
    return <p role="alert" className="text-red-700">โหลดรายการแจ้งเตือนสต็อกไม่สำเร็จ กรุณาลองใหม่</p>;
  }
  const alerts = loaded.value;

  return (
    <section aria-labelledby="stock-overview" className="space-y-4">
      <div className="flex flex-wrap items-end justify-between gap-x-4 gap-y-1">
        <h2 id="stock-overview" className="text-xl font-bold text-emerald-950 sm:text-2xl">สิ่งที่ต้องดูในคลัง</h2>
        <time dateTime={alerts.today} className="text-sm text-slate-600">
          {thaiDate.format(new Date(`${alerts.today}T00:00:00+07:00`))}
        </time>
      </div>
      <div className="grid items-start gap-4 xl:grid-cols-2">
        <AlertSection
  
          title="วัตถุดิบใกล้หมด"
  
          description="ยอดที่ยังใช้ได้รวมจากคลังที่เปิดใช้งาน ต่ำกว่าหรือเท่ากับขั้นต่ำที่ตั้งไว้"
  
          count={alerts.lowStock.length}
  
          empty="ไม่มีวัตถุดิบที่ถึงระดับขั้นต่ำ"
  
          icon={PackageSearch}
  
        >
  
          {alerts.lowStock.map((item) => (
  
            <li key={item.id} className="py-3">
  
              <p className="font-semibold text-slate-900">{item.name}</p>
  
              <p className="text-sm text-slate-600">
  
                คงเหลือ {quantity.format(item.usable)} / ขั้นต่ำ {quantity.format(item.minimum)} {item.base_unit_code}
  
              </p>
  
            </li>
  
          ))}
  
        </AlertSection>
  
        <AlertSection
  
          title="ล็อตใกล้หมดอายุ"
  
          description={`ล็อตที่ยังมีของเหลือและหมดอายุตั้งแต่วันนี้ถึง ${EXPIRY_DAYS} วันข้างหน้า`}
  
          count={alerts.expiring.length}
  
          empty="ไม่มีล็อตใกล้หมดอายุในช่วงนี้"
  
          icon={CalendarClock}
  
        >
  
          {alerts.expiring.map((lot) => (
  
            <li key={lot.id} className="flex flex-wrap items-start justify-between gap-x-3 gap-y-2 py-3">
  
              <div className="min-w-0">
  
                <p className="font-semibold text-slate-900">{lot.ingredient.name}</p>
  
                <p className="text-sm text-slate-600">
  
                  ล็อต {lot.lot_code} · เหลือ {quantity.format(lot.remaining)} {lot.ingredient.base_unit_code}
  
                </p>
  
                {lot.warehouse && <p className="text-xs text-slate-600">{lot.warehouse.name}</p>}
  
              </div>
  
              <time dateTime={lot.expiry_date} className="rounded-lg bg-[#f9eed8] px-2 py-1 text-xs font-medium text-amber-950">
  
                หมดอายุ {thaiDate.format(new Date(`${lot.expiry_date}T00:00:00Z`))}
  
              </time>
  
            </li>
  
          ))}
  
        </AlertSection>
      </div>
    </section>
  );
}

export default function DashboardPage() {
  return (
    <main className="lablarr-workspace min-h-screen px-4 py-5 md:px-8 md:py-7">
      <div className="mx-auto max-w-7xl space-y-6 md:space-y-8">
        {/* Kept short on purpose: the numbers below are what the owner opens this page for. */}
        <header className="lablarr-hero lablarr-dashboard-hero rounded-3xl">
          <div className="lablarr-dashboard-photo absolute inset-0" aria-hidden="true">
            <Image src="/lablarr/clean-food-hero.webp" alt="" fill preload sizes="(min-width: 1280px) 950px, (min-width: 1024px) 72vw, 100vw" className="object-cover" />
          </div>
          <div className="relative max-w-xl px-5 pb-5 pt-20 sm:px-8 sm:pb-7 sm:pt-24 lg:p-10 lg:py-12">
            <h1 className="text-3xl font-bold tracking-tight sm:text-4xl xl:text-5xl">ภาพรวมร้านลับแล</h1>
            <p className="mt-2 max-w-[26rem] text-sm leading-relaxed text-emerald-50 sm:text-base">ยอดขาย กำไร และของในคลัง สรุปไว้ในหน้าเดียว</p>
          </div>
        </header>
        <Suspense fallback={<p role="status" className="text-sm text-slate-600">กำลังโหลดรายการแจ้งเตือน…</p>}>
          <DashboardAlerts />
        </Suspense>
      </div>
    </main>
  );
}
