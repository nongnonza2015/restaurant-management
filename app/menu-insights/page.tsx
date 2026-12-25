import { Suspense } from "react";
import Link from "next/link";
import { redirect } from "next/navigation";
import { Bike, CalendarDays, Lightbulb, Scale, Target, Trash2 } from "lucide-react";
import { Empty, Panel } from "@/components/panel";
import { WeekdayChart } from "@/components/charts/weekday-chart";
import { PrepPlanPanel } from "@/components/prep-plan-panel";
import { readPrepPlan } from "@/lib/prep-plan";
import { LoadingPanel } from "@/components/skeleton";
import { addDays, bahtWhole, daysBetween, formatThaiDay } from "@/lib/format";
import { createClient } from "@/lib/supabase/server";
import { hasEnvVars } from "@/lib/utils";
import { readAll } from "@/lib/read-all";
import { firstTrendDay, MIN_MONTH_DAYS, MIN_SAME_WEEKDAYS, monthlySales, weekdayPeriods, weekdaySales, weekdaySummary, type SalesRow } from "@/lib/weekday-sales";
import { breakEven, CHANNEL_LABELS, ENOUGH_OPEN_DAYS, FINANCE_MIGRATION_HINT, isMissingFinanceTable, profitByChannel, type SalesChannel } from "@/lib/finance";

type SearchParams = Promise<Record<string, string | string[] | undefined>>;
type Supabase = Awaited<ReturnType<typeof createClient>>;

type MenuRow = { recipe_name: string; quantity: number; gross: number; net: number; food_cost: number; profit: number };
type Totals = {
  net_received: number; food_cost: number; expenses: number; items_sold: number; sales_days: number; has_missing_cost: boolean;
};

const RANGES = [30, 60, 90] as const;

const bangkokDate = new Intl.DateTimeFormat("sv-SE", { timeZone: "Asia/Bangkok" });
const baht = new Intl.NumberFormat("th-TH", { style: "currency", currency: "THB", maximumFractionDigits: 2 });
const number = new Intl.NumberFormat("th-TH", { maximumFractionDigits: 1 });
const qtyFormat = new Intl.NumberFormat("th-TH", { maximumFractionDigits: 3 });

const n = (v: unknown) => Number(v) || 0;


// ---------- menu engineering ----------

type Quadrant = "star" | "plowhorse" | "puzzle" | "dog";

const QUADRANTS: Record<Quadrant, { title: string; hint: string; action: string; tone: string }> = {
  star: {
    title: "ดาวเด่น", hint: "ขายดี กำไรดี",
    action: "รักษาคุณภาพ ใช้เป็นเมนูหน้าร้าน ทำรูปให้สวยที่สุด อย่าลดราคา",
    tone: "border-emerald-300 bg-[#eaf4e5]",
  },
  plowhorse: {
    title: "ม้างาน", hint: "ขายดี แต่กำไรต่อจานต่ำ",
    action: "ขึ้นราคาทีละน้อย (5–10 บาท) หรือลดต้นทุน เช่น ปรับปริมาณ/เปลี่ยนแหล่งซื้อ",
    tone: "border-amber-200 bg-[#fbf4e4]",
  },
  puzzle: {
    title: "ปริศนา", hint: "กำไรดี แต่ขายน้อย",
    action: "ทำรูปและชื่อเมนูใหม่ เลื่อนขึ้นตำแหน่งบนในแอป หรือจัดเป็นชุดคู่กับดาวเด่น",
    tone: "border-sky-200 bg-[#edf4f7]",
  },
  dog: {
    title: "ควรพิจารณาตัด", hint: "ขายน้อย กำไรต่ำ",
    action: "ถ้าไม่ใช่เมนูที่ลูกค้าประจำสั่ง ให้พิจารณาเอาออก เพื่อลดวัตถุดิบค้างสต็อก",
    tone: "border-slate-200 bg-[#f4f5f1]",
  },
};

function classify(menus: MenuRow[]) {
  const rows = menus.filter((m) => n(m.quantity) > 0);
  const totalQty = rows.reduce((s, m) => s + n(m.quantity), 0);
  const totalProfit = rows.reduce((s, m) => s + n(m.profit), 0);
  if (rows.length < 2 || totalQty === 0) return null;
  // Kasavana & Smith: popular if sold ≥ 70% of an equal share; margin compared with the weighted average.
  const popularityLine = (totalQty / rows.length) * 0.7;
  const marginLine = totalProfit / totalQty;
  const items = rows.map((m) => {
    const qty = n(m.quantity);
    const perPlate = n(m.profit) / qty;
    const popular = qty >= popularityLine;
    const highMargin = perPlate >= marginLine;
    const quadrant: Quadrant = popular ? (highMargin ? "star" : "plowhorse") : (highMargin ? "puzzle" : "dog");
    return { name: m.recipe_name, qty, perPlate, share: qty / totalQty, quadrant };
  });
  return { items, popularityLine, marginLine };
}

// ---------- profit per app ----------

async function readChannelProfit(supabase: Supabase, organizationId: string, from: string, to: string) {
  const days = await readAll<{ id: string; channel: string; order_count: number; gross_amount: number; net_received: number; food_cost: number }>((start, end) =>
    supabase.from("daily_sales_summaries").select("id, channel, order_count, gross_amount, net_received, food_cost", { count: "exact" })
      .eq("organization_id", organizationId).gte("sale_date", from).lte("sale_date", to).order("id").range(start, end));
  const plates = new Map<string, number>();
  for (let i = 0; i < days.length; i += 100) {
    const items = await readAll<{ summary_id: string; quantity: number }>((start, end) =>
      supabase.from("daily_sales_items").select("summary_id, recipe_id, quantity", { count: "exact" })
        .eq("organization_id", organizationId).in("summary_id", days.slice(i, i + 100).map((day) => day.id))
        .order("summary_id").order("recipe_id").range(start, end));
    for (const item of items) plates.set(item.summary_id, (plates.get(item.summary_id) ?? 0) + n(item.quantity));
  }
  return profitByChannel(days.map((day) => ({
    channel: day.channel, order_count: n(day.order_count), gross_amount: n(day.gross_amount),
    net_received: n(day.net_received), food_cost: n(day.food_cost), plates: plates.get(day.id) ?? 0,
  })));
}

// ---------- waste and shrinkage ----------

async function readLosses(supabase: Supabase, organizationId: string, from: string, to: string) {
  // Bangkok calendar days → timestamps.
  const rows = await readAll<{ id: string; ingredient_id: string; movement_type: string; qty_delta_base: number; unit_cost_base: number | null; notes: string | null }>((start, end) =>
    supabase.from("stock_movements")
      .select("id, ingredient_id, movement_type, qty_delta_base, unit_cost_base, notes", { count: "exact" })
      .eq("organization_id", organizationId)
      .in("movement_type", ["WASTE_OUT", "ADJUSTMENT_OUT", "ADJUSTMENT_IN"])
      .gte("created_at", `${from}T00:00:00+07:00`).lt("created_at", `${addDays(to, 1)}T00:00:00+07:00`)
      .order("id").range(start, end));
  const value = (r: (typeof rows)[number]) => Math.abs(n(r.qty_delta_base)) * n(r.unit_cost_base);
  const waste = rows.filter((r) => r.movement_type === "WASTE_OUT");
  const shrink = rows.filter((r) => r.movement_type === "ADJUSTMENT_OUT").reduce((t, r) => t + value(r), 0)
    - rows.filter((r) => r.movement_type === "ADJUSTMENT_IN").reduce((t, r) => t + value(r), 0);

  const byIngredient = new Map<string, number>();
  const byReason = new Map<string, number>();
  for (const r of waste) {
    byIngredient.set(r.ingredient_id, (byIngredient.get(r.ingredient_id) ?? 0) + value(r));
    const reason = r.notes?.trim() || "ไม่ระบุเหตุผล";
    byReason.set(reason, (byReason.get(reason) ?? 0) + value(r));
  }
  const ids = [...byIngredient.keys()];
  const names = new Map<string, string>();
  if (ids.length > 0) {
    const { data } = await supabase.from("ingredients").select("id, name").eq("organization_id", organizationId).in("id", ids);
    for (const i of (data ?? []) as { id: string; name: string }[]) names.set(i.id, i.name);
  }
  const top = <K,>(map: Map<K, number>) => [...map].sort((a, b) => b[1] - a[1]).slice(0, 5);
  return {
    wasteValue: waste.reduce((t, r) => t + value(r), 0),
    wasteCount: waste.length,
    shrinkValue: shrink,
    topIngredients: top(byIngredient).map(([id, v]) => ({ name: names.get(id) ?? "วัตถุดิบที่ถูกลบ", value: v })),
    topReasons: top(byReason).map(([reason, v]) => ({ reason, value: v })),
  };
}

// ---------- weekdays and months ----------

const thaiMonth = new Intl.DateTimeFormat("th-TH", { month: "long", year: "numeric", timeZone: "UTC" });
const signedPercent = new Intl.NumberFormat("th-TH", { style: "percent", maximumFractionDigits: 0, signDisplay: "exceptZero" });

/** Every channel, up to yesterday. The range does not follow the 30/60/90-day buttons. */
async function readSalesTrend(supabase: Supabase, organizationId: string, to: string) {
  return readAll<SalesRow>((start, end) =>
    supabase.from("daily_sales_summaries").select("sale_date, gross_amount", { count: "exact" })
      .eq("organization_id", organizationId).gte("sale_date", firstTrendDay(to)).lte("sale_date", to).order("id").range(start, end));
}

function SalesTrend({ rows, to }: { rows: SalesRow[]; to: string }) {
  const weekdays = weekdaySales(rows, to);
  const { best, quietest, kind } = weekdaySummary(weekdays);
  const months = monthlySales(rows, to);
  const { current, previous } = weekdayPeriods(to);
  const period = ({ from, to: end }: { from: string; to: string }) => `${formatThaiDay(from)} – ${formatThaiDay(end)}`;
  const amount = ({ days, average }: { days: number; average: number | null }) =>
    average !== null ? bahtWhole.format(average) : days === 0 ? "ไม่ได้ขาย" : "ข้อมูลยังไม่พอ";
  const hasWeekdays = weekdays.some((day) => day.current.average !== null || day.previous.average !== null);
  const head = "px-3 py-2 text-right font-medium";
  if (rows.length === 0) return <Empty>ยังไม่มียอดขาย บันทึกได้ที่หน้า <Link href="/sales" className="font-semibold text-emerald-800 underline">บันทึกยอดขาย</Link></Empty>;
  return (
    <div className="grid gap-6 lg:grid-cols-[minmax(0,3fr)_minmax(0,2fr)]">
      <div className="min-w-0 space-y-3">
        <h3 className="font-semibold text-emerald-950">เฉลี่ยแต่ละวันในสัปดาห์</h3>
        <p className="text-sm text-slate-700">
          {kind === "unknown" ? `ข้อมูลยังไม่พอบอกว่าวันไหนขายดี ต้องเปิดขายวันเดียวกันอย่างน้อย ${MIN_SAME_WEEKDAYS} ครั้งใน 28 วัน`
            : kind === "even" ? "28 วันล่าสุดขายใกล้เคียงกันทุกวัน"
            : <>ขายดีที่สุด <strong>วัน{best.label}</strong> เฉลี่ย {bahtWhole.format(best.average)} · เงียบที่สุด <strong>วัน{quietest.label}</strong> เฉลี่ย {bahtWhole.format(quietest.average)}</>}
        </p>
        {hasWeekdays && <WeekdayChart days={weekdays} named={kind === "differs" ? [best.label, quietest.label] : []} />}
        <details className="text-sm">
          <summary className="cursor-pointer py-2 font-semibold text-emerald-900">ดูเป็นตาราง</summary>
          <div className="overflow-x-auto">
            <table className="w-full tabular-nums">
              <caption className="sr-only">ยอดขายเฉลี่ยต่อวันที่เปิดขาย แยกตามวันในสัปดาห์</caption>
              <thead className="border-b border-[#dce5d5] text-slate-600">
                <tr>
                  <th scope="col" className="py-2 pr-3 text-left font-medium">วัน</th>
                  <th scope="col" className={head}>28 วันล่าสุด<span className="block text-xs font-normal">{period(current)}</span></th>
                  <th scope="col" className={head}>28 วันก่อนหน้า<span className="block text-xs font-normal">{period(previous)}</span></th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#edf1e9]">
                {weekdays.map((day) => (
                  <tr key={day.label}>
                    <th scope="row" className="py-2 pr-3 text-left font-medium text-slate-900">{day.label}</th>
                    {[day.current, day.previous].map((value, i) => (
                      <td key={i} className="px-3 py-2 text-right">
                        {amount(value)}{value.days > 0 && <span className="block text-xs text-slate-500">เปิด {value.days} วัน</span>}
                      </td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </details>
      </div>
      <div className="min-w-0 space-y-3">
        <h3 className="font-semibold text-emerald-950">เฉลี่ยต่อวันที่เปิดขาย รายเดือน</h3>
        {months.length === 0 ? <Empty>ยังไม่มียอดขายใน 6 เดือนนี้</Empty> : (
          <table className="w-full text-sm tabular-nums">
            <thead className="border-b border-[#dce5d5] text-slate-600">
              <tr>
                <th scope="col" className="py-2 pr-3 text-left font-medium">เดือน</th>
                <th scope="col" className={head}>เฉลี่ยต่อวัน</th>
                <th scope="col" className="py-2 pl-3 text-right font-medium">เทียบเดือนก่อน</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#edf1e9]">
              {months.map((month) => (
                <tr key={month.month}>
                  <th scope="row" className="py-2 pr-3 text-left font-medium text-slate-900">
                    {thaiMonth.format(new Date(`${month.month}T00:00:00Z`))}
                    {month.unfinished && <span className="block text-xs font-normal text-slate-500">ยังไม่จบเดือน</span>}
                  </th>
                  <td className="px-3 py-2 text-right">
                    {amount(month)}{month.days > 0 && <span className="block text-xs text-slate-500">เปิด {month.days} วัน</span>}
                  </td>
                  <td className={`py-2 pl-3 text-right ${month.change !== null && month.change < 0 ? "text-red-700" : ""}`}>
                    {month.change === null ? <span aria-label="ไม่มีข้อมูลพอให้เทียบ">—</span> : signedPercent.format(month.change)}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
        <p className="text-xs text-slate-500">วันที่ปิดร้านไม่นับ · เดือนที่เปิดขายไม่ถึง {MIN_MONTH_DAYS} วันจะยังไม่เทียบ</p>
      </div>
    </div>
  );
}

// ---------- UI ----------

async function InsightsContent({ searchParams }: { searchParams: SearchParams }) {
  if (!hasEnvVars) return <p role="alert">กรุณาตั้งค่าการเชื่อมต่อ Supabase ในไฟล์ .env.local</p>;
  const supabase = await createClient();
  const { data: auth } = await supabase.auth.getClaims();
  if (!auth?.claims.sub) redirect("/auth/login");

  const { data: membership, error } = await supabase.from("organization_members")
    .select("organization_id, role").eq("user_id", auth.claims.sub).limit(1).maybeSingle();
  if (error) return <p role="alert" className="text-red-700">โหลดข้อมูลร้านไม่สำเร็จ กรุณาลองใหม่</p>;
  if (membership?.role !== "owner" && membership?.role !== "manager") {
    return <p className="rounded-lg bg-amber-50 p-4 text-sm text-amber-800">หน้านี้เปิดให้เจ้าของร้านและผู้จัดการ</p>;
  }
  const organizationId = membership.organization_id as string;

  const params = await searchParams;
  const days = RANGES.find((r) => String(r) === params.days) ?? 30;
  const today = bangkokDate.format(new Date());
  const to = addDays(today, -1); // complete days only
  const from = addDays(to, -(days - 1));

  const report = await supabase.rpc("get_finance_report", { p_organization_id: organizationId, p_start_date: from, p_end_date: to });
  if (isMissingFinanceTable(report.error)) return <p className="rounded-lg bg-amber-50 p-4 text-sm text-amber-800">{FINANCE_MIGRATION_HINT}</p>;
  if (report.error) return <p role="alert" className="text-red-700">โหลดข้อมูลยอดขายไม่สำเร็จ กรุณาลองใหม่</p>;
  const data = report.data as { totals: Totals; menus: MenuRow[] };
  const totals = data.totals;

  const [prep, losses, channels, firstSale, trend] = await Promise.all([
    readPrepPlan(supabase, organizationId, today, membership.role as string),
    readLosses(supabase, organizationId, from, to).catch(() => null),
    readChannelProfit(supabase, organizationId, from, to).catch(() => null),
    supabase.from("daily_sales_summaries").select("sale_date").eq("organization_id", organizationId).order("sale_date").limit(1).maybeSingle(),
    readSalesTrend(supabase, organizationId, to).catch(() => null),
  ]);

  const matrix = classify(data.menus ?? []);

  // Break-even: bills per day of selling ÷ what one plate leaves after app fees and food cost.
  const plates = n(totals.items_sold);
  const openedOn = (firstSale.data as { sale_date: string } | null)?.sale_date ?? from;
  const openDays = openedOn > from ? daysBetween(openedOn, today) : days;
  const { perPlate: contribution, billsPerDay: fixedPerDay, platesPerDay, needed, enough } = breakEven({
    expenses: n(totals.expenses), net: n(totals.net_received), foodCost: n(totals.food_cost), plates, salesDays: n(totals.sales_days), openDays,
  });

  return (
    <div className="space-y-6">
      <nav aria-label="ช่วงข้อมูล" className="flex flex-wrap items-center gap-2 text-sm">
        <span className="text-slate-600">ใช้ข้อมูลย้อนหลัง</span>
        {RANGES.map((r) => (
          <Link key={r} href={`/menu-insights?days=${r}`} aria-current={r === days ? "page" : undefined}
            className={`inline-flex min-h-10 items-center rounded-xl px-3 font-semibold ${r === days ? "bg-emerald-800 text-white" : "border border-[#dce5d5] bg-[#fffefa] text-emerald-900 hover:bg-[#e8f2e6]"}`}>
            {r} วัน
          </Link>
        ))}
        {totals.has_missing_cost && <span className="text-xs text-amber-800">* บางเมนูยังไม่มีราคาวัตถุดิบหรือใช้ราคาประเมิน กำไรอาจไม่ตรง</span>}
      </nav>

      {/* 1. Menu engineering */}
      <Panel icon={Target} title="เมนูไหนควรดัน ควรปรับ หรือควรตัด"
        description={`แบ่งเมนูตามยอดขายและกำไรต่อจาน (หลังหัก GP และต้นทุน) จาก ${days} วันล่าสุด`}>
        {!matrix ? (
          <Empty>ต้องมียอดขายอย่างน้อย 2 เมนูในช่วงนี้ก่อน ลองบันทึกยอดขายที่หน้า <Link href="/sales" className="font-semibold text-emerald-800 underline">บันทึกยอดขาย</Link></Empty>
        ) : (
          <>
            <p className="text-sm text-slate-700">
              เกณฑ์: <strong>ขายดี</strong> = ขายได้ตั้งแต่ {number.format(matrix.popularityLine)} จานขึ้นไป ·
              {" "}<strong>กำไรดี</strong> = กำไรต่อจานตั้งแต่ {baht.format(matrix.marginLine)} ขึ้นไป (ค่าเฉลี่ยของร้าน)
            </p>
            <div className="grid gap-3 md:grid-cols-2">
              {(["star", "plowhorse", "puzzle", "dog"] as Quadrant[]).map((q) => {
                const info = QUADRANTS[q];
                const list = matrix.items.filter((i) => i.quadrant === q).sort((a, b) => b.qty - a.qty);
                return (
                  <div key={q} className={`rounded-2xl border p-4 ${info.tone}`}>
                    <div className="flex items-baseline justify-between gap-2">
                      <h3 className="font-bold text-emerald-950">{info.title} <span className="text-sm font-normal text-slate-600">· {info.hint}</span></h3>
                      <span className="text-sm font-semibold tabular-nums text-slate-700">{list.length}</span>
                    </div>
                    <p className="mt-1 text-xs leading-relaxed text-slate-700">{info.action}</p>
                    {list.length === 0 ? (
                      <p className="mt-3 text-sm text-slate-500">ไม่มีเมนูในกลุ่มนี้</p>
                    ) : (
                      <ul className="mt-3 divide-y divide-black/5">
                        {list.map((i) => (
                          <li key={i.name} className="flex flex-wrap items-baseline justify-between gap-x-3 py-1.5 text-sm">
                            <span className="font-medium text-slate-900">{i.name}</span>
                            <span className="tabular-nums text-slate-700">
                              {qtyFormat.format(i.qty)} จาน · <span className={i.perPlate < 0 ? "font-semibold text-red-700" : ""}>{baht.format(i.perPlate)}/จาน</span>
                            </span>
                          </li>
                        ))}
                      </ul>
                    )}
                  </div>
                );
              })}
            </div>
          </>
        )}
      </Panel>

      {/* Profit per app */}
      <Panel icon={Bike} title="แอปไหนเหลือกำไรมากกว่า"
        description={`ยอดรับจริงหลังหักค่าแอปและส่วนลดร้าน ลบต้นทุนอาหาร จาก ${days} วันล่าสุด (ยังไม่หักค่าเช่า ค่าแรง)`}>
        {!channels ? (
          <Empty>โหลดกำไรแยกตามแอปไม่สำเร็จ กรุณาลองใหม่</Empty>
        ) : channels.length === 0 ? (
          <Empty>ยังไม่มียอดขายในช่วงนี้</Empty>
        ) : (
          <>
            <div className="overflow-x-auto">
              <table className="w-full min-w-[560px] text-sm tabular-nums">
                <thead className="border-b border-[#dce5d5] text-slate-600">
                  <tr>
                    <th scope="col" className="py-2 pr-3 text-left font-medium">ช่องทาง</th>
                    <th scope="col" className="px-3 py-2 text-right font-medium">กำไรต่อจาน</th>
                    <th scope="col" className="px-3 py-2 text-right font-medium">กำไรต่อออเดอร์</th>
                    <th scope="col" className="px-3 py-2 text-right font-medium">ขายได้</th>
                    <th scope="col" className="py-2 pl-3 text-right font-medium">กำไรรวม</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#edf1e9]">
                  {channels.map((row) => (
                    <tr key={row.channel}>
                      <th scope="row" className="py-2 pr-3 text-left font-semibold text-slate-900">{CHANNEL_LABELS[row.channel as SalesChannel] ?? row.channel}</th>
                      <td className={`px-3 py-2 text-right font-semibold ${row.perPlate < 0 ? "text-red-700" : "text-emerald-900"}`}>
                        {baht.format(row.perPlate)}
                        {row.someDaysWithoutPlates && <span className="block text-xs font-normal text-slate-500">เฉพาะวันที่จดจำนวนจาน</span>}
                      </td>
                      <td className="px-3 py-2 text-right">
                        {row.perOrder === null ? "ไม่ได้จดออเดอร์" : baht.format(row.perOrder)}
                        {row.perOrder !== null && row.someDaysWithoutOrders && <span className="block text-xs text-slate-500">เฉพาะวันที่จดออเดอร์</span>}
                      </td>
                      <td className="px-3 py-2 text-right">{qtyFormat.format(row.plates)} จาน</td>
                      <td className={`py-2 pl-3 text-right ${row.profit < 0 ? "text-red-700" : ""}`}>{baht.format(row.profit)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <p className="mt-3 text-xs text-slate-600">
              ดูกำไรทีละเมนูในแต่ละแอป และราคาที่ทำให้กำไรเท่ากัน ได้ที่{" "}
              <Link href="/sales-channels" className="font-semibold text-emerald-800 underline underline-offset-2">ตั้งค่าช่องทางขาย</Link>
            </p>
          </>
        )}
      </Panel>

      {/* 2. Break-even */}
      <Panel icon={Scale} title="ต้องขายวันละกี่จานถึงคุ้มทุน"
        description="ค่าใช้จ่ายของร้านต่อวันที่เปิดขาย ÷ กำไรเฉลี่ยต่อจาน (หลังหัก GP และต้นทุนอาหาร)">
        {plates === 0 ? (
          <Empty>ยังไม่มียอดขายในช่วงนี้ คำนวณกำไรต่อจานไม่ได้</Empty>
        ) : n(totals.expenses) === 0 ? (
          <Empty>ยังไม่ได้บันทึกค่าใช้จ่าย (ค่าเช่า ค่าแรง ค่าไฟ ฯลฯ) ในช่วงนี้ บันทึกได้ที่ <Link href="/expenses" className="font-semibold text-emerald-800 underline">รายจ่ายของร้าน</Link> แล้วจะเห็นจุดคุ้มทุน</Empty>
        ) : firstSale.error ? (
          <Empty>โหลดวันที่เริ่มขายไม่สำเร็จ กรุณาลองใหม่</Empty>
        ) : !enough ? (
          <Empty>เพิ่งเปิดขายมา {openDays} วัน ข้อมูลยังไม่พอบอกจุดคุ้มทุน ดูได้เมื่อครบ {ENOUGH_OPEN_DAYS} วัน</Empty>
        ) : needed === null ? (
          <Empty>กำไรต่อจานเฉลี่ยติดลบ ({baht.format(contribution)}) ขายเพิ่มเท่าไรก็ยังขาดทุน ควรปรับราคาหรือต้นทุนก่อน — ดูที่หน้า <Link href="/sales-channels" className="font-semibold text-emerald-800 underline">ตั้งค่า GP / ราคา</Link></Empty>
        ) : (
          <div className="space-y-4">
            <div className="grid gap-3 sm:grid-cols-3">
              <div className="rounded-xl bg-[#174531] p-4 text-emerald-50">
                <p className="text-sm">จุดคุ้มทุน</p>
                <p className="mt-1 text-3xl font-bold tabular-nums">{number.format(needed)} <span className="text-base font-medium">จาน/วัน</span></p>
              </div>
              <div className="rounded-xl border border-[#dce5d5] bg-white p-4">
                <p className="text-sm text-slate-600">ขายได้จริงเฉลี่ย</p>
                <p className={`mt-1 text-3xl font-bold tabular-nums ${platesPerDay >= needed ? "text-emerald-800" : "text-red-700"}`}>
                  {number.format(platesPerDay)} <span className="text-base font-medium">จาน/วัน</span>
                </p>
                <p className="text-xs text-slate-500">เฉลี่ยจากวันที่มีขาย {number.format(n(totals.sales_days))} วัน</p>
              </div>
              <div className="rounded-xl border border-[#dce5d5] bg-white p-4">
                <p className="text-sm text-slate-600">กำไรเฉลี่ยต่อจาน</p>
                <p className="mt-1 text-3xl font-bold tabular-nums text-emerald-950">{baht.format(contribution)}</p>
                <p className="text-xs text-slate-500">ค่าใช้จ่ายเฉลี่ย {baht.format(fixedPerDay)}/วันที่ขาย</p>
              </div>
            </div>
            <div>
              <div className="h-3 overflow-hidden rounded-full bg-[#e8ede4]" role="img"
                aria-label={`ขายได้ ${number.format(platesPerDay)} จากจุดคุ้มทุน ${needed} จานต่อวัน`}>
                <div className={`h-full rounded-full ${platesPerDay >= needed ? "bg-emerald-700" : "bg-amber-500"}`}
                  style={{ width: `${Math.min(100, (platesPerDay / needed) * 100)}%` }} />
              </div>
              <p className="mt-2 text-sm text-slate-700">
                {platesPerDay >= needed
                  ? `เกินจุดคุ้มทุนวันละ ${number.format(platesPerDay - needed)} จาน ทุกจานที่เกินคือกำไรประมาณ ${baht.format(contribution)}`
                  : `ยังขาดอีกวันละ ${number.format(needed - platesPerDay)} จาน ถึงจะไม่ขาดทุน`}
              </p>
            </div>
            {openDays < 30 ? (
              <p className="text-xs text-slate-500">ร้านเปิดขายมา {openDays} วัน จึงถือว่าค่าใช้จ่ายที่บันทึกไว้เป็นของทั้งเดือน และประเมินวันที่ขายทั้งเดือนจาก {openDays} วันนี้ ถ้ายังลงค่าเช่า/ค่าแรงไม่ครบเดือน ตัวเลขจะต่ำกว่าจริง</p>
            ) : (
              <p className="text-xs text-slate-500">ค่าใช้จ่ายคิดจากที่บันทึกไว้ใน {days} วันนี้ หารด้วยจำนวนวันที่ขาย ถ้าบางเดือนยังไม่ได้ลงค่าเช่า/ค่าแรง ตัวเลขจะต่ำกว่าจริง</p>
            )}
          </div>
        )}
      </Panel>

      {/* Waste */}
      <Panel icon={Trash2} title="ของเสียและของหาย เป็นเงินเท่าไร"
        description={`จากที่บันทึก "ของเสีย" ในหน้าเบิก / เคลื่อนไหวสต็อก และผลนับสต็อก ${days} วันล่าสุด (คิดตามต้นทุนของล็อต)`}>
        {!losses ? (
          <Empty>โหลดข้อมูลของเสียไม่สำเร็จ กรุณาลองใหม่</Empty>
        ) : losses.wasteCount === 0 && losses.shrinkValue <= 0 ? (
          <Empty>ยังไม่มีบันทึกของเสียในช่วงนี้ เวลาทิ้งวัตถุดิบ (หมดอายุ เน่า ทำพลาด) ให้บันทึกที่หน้า <Link href="/stock-movements" className="font-semibold text-emerald-800 underline">เบิก / เคลื่อนไหวสต็อก</Link> เลือก &quot;ของเสีย&quot; แล้วใส่เหตุผล</Empty>
        ) : (
          <div className="space-y-4">
            <div className="grid gap-3 sm:grid-cols-3">
              <div className="rounded-xl border border-[#dce5d5] bg-white p-4">
                <p className="text-sm text-slate-600">ของเสียที่ทิ้ง</p>
                <p className="mt-1 text-2xl font-bold tabular-nums text-red-700">{baht.format(losses.wasteValue)}</p>
                <p className="text-xs text-slate-500">{losses.wasteCount} รายการ</p>
              </div>
              <div className="rounded-xl border border-[#dce5d5] bg-white p-4">
                <p className="text-sm text-slate-600">ของหายจากการนับสต็อก (สุทธิ)</p>
                <p className={`mt-1 text-2xl font-bold tabular-nums ${losses.shrinkValue > 0 ? "text-red-700" : "text-emerald-800"}`}>{baht.format(losses.shrinkValue)}</p>
                <p className="text-xs text-slate-500">นับได้น้อยกว่าในระบบ หักส่วนที่นับได้เกิน</p>
              </div>
              <div className="rounded-xl border border-[#dce5d5] bg-white p-4">
                <p className="text-sm text-slate-600">เทียบกับต้นทุนอาหารที่ขาย</p>
                <p className="mt-1 text-2xl font-bold tabular-nums text-emerald-950">
                  {n(totals.food_cost) > 0 ? `${number.format(((losses.wasteValue + Math.max(0, losses.shrinkValue)) / n(totals.food_cost)) * 100)}%` : "—"}
                </p>
                <p className="text-xs text-slate-500">ทุก 100 บาทที่ใช้ทำอาหารขาย เสียทิ้งไปเท่านี้</p>
              </div>
            </div>
            {losses.topIngredients.length > 0 && (
              <div className="grid gap-4 md:grid-cols-2">
                <div>
                  <h3 className="mb-2 font-semibold text-emerald-950">ทิ้งมากที่สุด</h3>
                  <ul className="divide-y divide-[#edf1e9] text-sm">
                    {losses.topIngredients.map((i) => (
                      <li key={i.name} className="flex justify-between gap-2 py-1.5"><span>{i.name}</span><span className="tabular-nums">{baht.format(i.value)}</span></li>
                    ))}
                  </ul>
                </div>
                <div>
                  <h3 className="mb-2 font-semibold text-emerald-950">เหตุผลที่บันทึกไว้</h3>
                  <ul className="divide-y divide-[#edf1e9] text-sm">
                    {losses.topReasons.map((r) => (
                      <li key={r.reason} className="flex justify-between gap-2 py-1.5"><span className="break-words">{r.reason}</span><span className="tabular-nums">{baht.format(r.value)}</span></li>
                    ))}
                  </ul>
                </div>
              </div>
            )}
            <p className="text-xs text-slate-500">วัตถุดิบที่ทิ้งบ่อย: ลองซื้อทีละน้อยลง หรือใช้แผนเตรียมของด้านล่างช่วยกะปริมาณ</p>
          </div>
        )}
      </Panel>

      {/* Weekdays and months */}
      <Panel icon={CalendarDays} title="วันไหนขายดี เดือนไหนขายดี"
        description="ยอดขายรวมทุกช่องทาง (ราคาเมนู ก่อนหักค่าแอป) เฉลี่ยต่อวันที่เปิดขาย ถึงเมื่อวาน">
        {trend ? <SalesTrend rows={trend} to={to} /> : <Empty>โหลดยอดขายรายวันไม่สำเร็จ กรุณาลองใหม่</Empty>}
      </Panel>

      {/* 3. Prep plan (also available to every role at /prep-plan) */}
      <PrepPlanPanel result={prep} role={membership.role as string} />
    </div>
  );
}

export default function MenuInsightsPage({ searchParams }: { searchParams: SearchParams }) {
  return (
    <main className="lablarr-workspace min-h-screen p-4 md:p-8">
      <div className="mx-auto max-w-7xl space-y-6">
        <header className="lablarr-hero rounded-3xl p-6 md:p-8">
          <div className="flex items-start gap-3 sm:gap-4">
            <span className="grid size-10 shrink-0 place-items-center rounded-xl border border-white/20 bg-white/10 sm:size-12">
              <Lightbulb className="size-5 sm:size-6" aria-hidden="true" />
            </span>
            <div>
              <h1 className="text-2xl font-bold tracking-tight sm:text-3xl">วิเคราะห์เมนูและแผนเตรียมของ</h1>
              <p className="mt-2 max-w-xl text-sm leading-relaxed text-emerald-50">
                รู้ว่าเมนูไหนควรดัน ต้องขายวันละกี่จานถึงคุ้มทุน และพรุ่งนี้ควรเตรียมของเท่าไร
              </p>
            </div>
          </div>
        </header>
        <Suspense fallback={<LoadingPanel label="กำลังวิเคราะห์…" rows={5} />}>
          <InsightsContent searchParams={searchParams} />
        </Suspense>
      </div>
    </main>
  );
}
