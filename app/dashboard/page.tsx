import Link from "next/link";
import Image from "next/image";
import { ArrowRight, ArrowUpRight, CalendarClock, CircleCheck, ClipboardList, FolderSearch, PackageOpen, PackageSearch, TrendingDown } from "lucide-react";
import type { LucideIcon } from "lucide-react";
import { redirect } from "next/navigation";
import { Suspense, type ReactNode } from "react";
import { createClient } from "@/lib/supabase/server";
import { hasEnvVars } from "@/lib/utils";
import { readAll } from "@/lib/read-all";
import {
  CHANNEL_LABELS,
  FINANCE_MIGRATION_HINT,
  SALES_CHANNELS,
  isMissingFinanceTable,
  type SalesChannel,
} from "@/lib/finance";

const EXPIRY_DAYS = 7;
const STOCK_QUANTITY_SCALE = 1_000;
const quantity = new Intl.NumberFormat("th-TH", { maximumFractionDigits: 3 });
const bangkokDate = new Intl.DateTimeFormat("sv-SE", { timeZone: "Asia/Bangkok" });
const thaiDate = new Intl.DateTimeFormat("th-TH", {
  dateStyle: "medium",
  timeZone: "Asia/Bangkok",
});
const baht = new Intl.NumberFormat("th-TH", { style: "currency", currency: "THB", maximumFractionDigits: 2 });
const percent = new Intl.NumberFormat("th-TH", { style: "percent", maximumFractionDigits: 1 });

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
type ReportTotals = { gross_sales: number; net_received: number; food_cost: number; expenses: number; order_count: number };

const num = (v: unknown) => Number(v) || 0;

function shiftDays(isoDate: string, days: number) {
  const d = new Date(`${isoDate}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

function sameDayLastMonth(isoDate: string) {
  const [y, m, day] = isoDate.split("-").map(Number);
  const lastDay = new Date(Date.UTC(y, m - 1, 0)).getUTCDate(); // last day of previous month
  const d = new Date(Date.UTC(y, m - 2, Math.min(day, lastDay)));
  return d.toISOString().slice(0, 10);
}

async function readMoney(supabase: Supabase, organizationId: string) {
  const today = bangkokDate.format(new Date());
  const yesterday = shiftDays(today, -1);
  const monthStart = `${today.slice(0, 7)}-01`;
  const lastMonthEnd = sameDayLastMonth(today);
  const lastMonthStart = `${lastMonthEnd.slice(0, 7)}-01`;

  const count = (table: string) => supabase.from(table)
    .select("id", { count: "exact", head: true }).eq("organization_id", organizationId);
  const [thisMonth, lastMonth, recent, settings, prices, menus, lotCount, productionCount, salesCount] = await Promise.all([
    supabase.rpc("get_finance_report", { p_organization_id: organizationId, p_start_date: monthStart, p_end_date: today }),
    supabase.rpc("get_finance_report", { p_organization_id: organizationId, p_start_date: lastMonthStart, p_end_date: lastMonthEnd }),
    supabase.from("daily_sales_summaries").select("channel, sale_date, gross_amount, order_count")
      .eq("organization_id", organizationId).gte("sale_date", shiftDays(today, -14)).lte("sale_date", yesterday),
    supabase.from("sales_channel_settings").select("channel, gp_percent").eq("organization_id", organizationId),
    readAll<{ channel: string; recipe_id: string; price: number }>((from, to) =>
      supabase.from("channel_menu_prices").select("channel, recipe_id, price").eq("organization_id", organizationId)
        .order("channel").order("recipe_id").range(from, to),
    ).catch(() => null),
    supabase.rpc("get_recipe_profit_report", { p_organization_id: organizationId, p_service_mode: "takeaway" }),
    count("inventory_lots"),
    count("production_batches"),
    count("daily_sales_summaries"),
  ]);

  const missingTable = [thisMonth, recent, settings].some((r) => isMissingFinanceTable(r.error));
  if (missingTable) return { kind: "missing" as const };
  if (thisMonth.error || lastMonth.error || recent.error) throw new Error("finance read failed");

  const totals = (thisMonth.data as { totals: ReportTotals }).totals;
  const before = (lastMonth.data as { totals: ReportTotals }).totals;
  const recentRows = (recent.data ?? []) as { channel: SalesChannel; sale_date: string; gross_amount: number; order_count: number }[];
  const yesterdayRows = recentRows.filter((r) => r.sale_date === yesterday);
  const usedChannels = SALES_CHANNELS.filter((c) => recentRows.some((r) => r.channel === c));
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
  const costAlertsAvailable = !settings.error && !menus.error && prices !== null;
  const availableMenus = costAlertsAvailable ? menus.data ?? [] : [];
  const losing = (availableMenus as { recipe_id: string; recipe_name: string; selling_price: number | null; cost_per_serving: number | null }[])
    .flatMap((menu) => SALES_CHANNELS.flatMap((channel) => {
      const gp = gpByChannel.get(channel);
      const price = ownPrice.get(`${channel}:${menu.recipe_id}`) ?? (menu.selling_price === null ? null : Number(menu.selling_price));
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
    { done: SALES_CHANNELS.every((c) => gpByChannel.has(c)), label: "ตั้ง % GP ครบทุกแอป (รวม VAT เช่น 32.1)", href: "/sales-channels" },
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
    lastMonthSales: num(before.gross_sales),
    lastMonthEnd,
    monthProfit: num(totals.net_received) - num(totals.food_cost) - num(totals.expenses),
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

async function MoneySummary({ supabase, organizationId }: { supabase: Supabase; organizationId: string }) {
  let money: Awaited<ReturnType<typeof readMoney>>;
  try {
    money = await readMoney(supabase, organizationId);
  } catch {
    return <p role="alert" className="text-red-700">โหลดสรุปยอดขายไม่สำเร็จ กรุณาลองใหม่</p>;
  }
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
          hint={money.yesterdayRecorded ? `${quantity.format(money.yesterdayOrders)} ออเดอร์ · ทุกแอปรวมกัน` : "กรอกได้ที่หน้าบันทึกยอดขาย"}
          tone={money.yesterdayRecorded ? "plain" : "bad"}
        />
        <MoneyTile
          label="ยอดขายเดือนนี้"
          value={baht.format(money.monthSales)}
          hint={change === null
            ? "เดือนที่แล้วยังไม่มีข้อมูลให้เทียบ"
            : `${change === 0 ? "เท่าเดิม" : `${change > 0 ? "เพิ่ม" : "ลด"} ${percent.format(Math.abs(change))}`} เทียบเดือนที่แล้วถึงวันที่ ${Number(money.lastMonthEnd.slice(8))} (${baht.format(money.lastMonthSales)})`}
          tone={change === null || change === 0 ? "plain" : change > 0 ? "good" : "bad"}
        />
        <MoneyTile
          label="กำไรเดือนนี้ตามที่บันทึก"
          value={baht.format(money.monthProfit)}
          hint="ยอดรับจริงหรือประมาณการ หักต้นทุนและค่าใช้จ่าย"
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

      {money.missingYesterday.length > 0 && (
        <p role="status" className="flex flex-wrap items-center gap-2 rounded-xl border border-amber-200 bg-amber-50 p-4 text-sm text-amber-900">
          ยังไม่ได้บันทึกยอดขายเมื่อวานของ {money.missingYesterday.map((c) => CHANNEL_LABELS[c]).join(", ")}
          <Link href="/sales" className="font-semibold underline underline-offset-2">ไปบันทึกยอดขาย</Link>
        </p>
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

  const canSeeMoney = membership.role === "owner" || membership.role === "manager";
  return (
    <div className="space-y-6 md:space-y-8">
      {canSeeMoney && (
        <Suspense fallback={<p role="status" className="text-sm text-slate-600">กำลังโหลดยอดขายและกำไร…</p>}>
          <MoneySummary supabase={supabase} organizationId={membership.organization_id} />
        </Suspense>
      )}
      <Suspense fallback={<p role="status" className="text-sm text-slate-600">กำลังโหลดรายการแจ้งเตือนสต็อก…</p>}>
        <StockSummary supabase={supabase} organizationId={membership.organization_id} />
      </Suspense>
    </div>
  );
}

async function StockSummary({ supabase, organizationId }: { supabase: Supabase; organizationId: string }) {
  let alerts: Awaited<ReturnType<typeof readAlerts>>;
  try {
    alerts = await readAlerts(supabase, organizationId);
  } catch {
    return <p role="alert" className="text-red-700">โหลดรายการแจ้งเตือนสต็อกไม่สำเร็จ กรุณาลองใหม่</p>;
  }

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
        <header className="lablarr-hero lablarr-dashboard-hero rounded-3xl">
          <div className="lablarr-dashboard-photo absolute inset-0" aria-hidden="true">
            <Image src="/lablarr/clean-food-hero.webp" alt="" fill preload sizes="(min-width: 1280px) 950px, (min-width: 1024px) 72vw, 100vw" className="object-cover" />
          </div>
          <div className="relative max-w-xl px-5 pb-6 pt-40 sm:px-8 sm:pb-9 sm:pt-36 lg:p-12 lg:py-16">
            <h1 className="text-3xl font-bold tracking-tight sm:text-4xl xl:text-5xl">ภาพรวมร้านลับแล</h1>
            <p className="mt-3 max-w-[26rem] text-sm leading-relaxed text-emerald-50 sm:text-base">ดูวัตถุดิบที่ต้องเติม และล็อตที่ควรใช้ก่อนหมดอายุ</p>
            <Link href="/inventory" className="mt-5 inline-flex min-h-11 items-center gap-2 rounded-xl bg-[#faf5e7] px-4 py-2 text-sm font-bold text-emerald-950 transition-colors hover:bg-white">
              เปิดคลังสินค้า <ArrowRight className="size-4" aria-hidden="true" />
            </Link>
          </div>
        </header>
        <nav aria-label="ทางลัดจัดการร้าน" className="grid gap-3 sm:grid-cols-3">
          {[
            { href: "/inventory", label: "สต็อกคงเหลือ", summary: "ดูยอดและนับของในคลัง", icon: PackageOpen, color: "bg-[#e8f2e6] text-emerald-900" },
            { href: "/recipes", label: "สูตรและต้นทุนเมนู", summary: "ดูสูตรและต้นทุนต่อจาน", icon: ClipboardList, color: "bg-[#f8eedc] text-amber-900" },
            { href: "/price-compare", label: "แฟ้มเปรียบเทียบราคา", summary: "เทียบราคาซื้อจากหลายแหล่ง", icon: FolderSearch, color: "bg-[#e5efec] text-teal-900" },
          ].map(({ href, label, summary, icon: Icon, color }) => (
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
        <Suspense fallback={<p role="status" className="text-sm text-slate-600">กำลังโหลดรายการแจ้งเตือน…</p>}>
          <DashboardAlerts />
        </Suspense>
      </div>
    </main>
  );
}
