import { Suspense } from "react";
import Link from "next/link";
import { redirect } from "next/navigation";
import { SERVICE_MODE_LABELS, SERVICE_MODES, SERVICE_MODE_MIGRATION_HINT } from "@/lib/service-modes";
import { createClient } from "@/lib/supabase/server";
import { hasEnvVars } from "@/lib/utils";
import { DateRangeForm } from "./date-range-form";

type SearchParams = Promise<Record<string, string | string[] | undefined>>;

type ProductionTotals = {
  batch_count: number;
  servings: number;
  total_cost: number;
};

type ProductionPeriod = ProductionTotals & { period_start: string };
type ProductionReport = ProductionTotals & { daily: ProductionPeriod[]; monthly: ProductionPeriod[] };

type RecipeProfit = {
  recipe_id: string;
  recipe_name: string;
  selling_price: number | null;
  cost_per_serving: number | null;
  estimated_profit: number | null;
  margin_percentage: number | null;
  has_estimated_cost?: boolean;
};

const bangkokDate = new Intl.DateTimeFormat("sv-SE", { timeZone: "Asia/Bangkok" });
const thaiDay = new Intl.DateTimeFormat("th-TH", { dateStyle: "medium", timeZone: "Asia/Bangkok" });
const thaiMonth = new Intl.DateTimeFormat("th-TH", { month: "long", year: "numeric", timeZone: "Asia/Bangkok" });
const baht = new Intl.NumberFormat("th-TH", { style: "currency", currency: "THB" });
const number = new Intl.NumberFormat("th-TH", { maximumFractionDigits: 3 });
const percent = new Intl.NumberFormat("th-TH", { style: "percent", maximumFractionDigits: 2 });

function isIsoDate(value: unknown): value is string {
  if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(value) || value.startsWith("0000")) return false;
  const date = new Date(`${value}T00:00:00Z`);
  return !Number.isNaN(date.getTime()) && date.toISOString().slice(0, 10) === value;
}

function reportError(error: { code: string; message: string }) {
  if (error.code === "PGRST202" || error.code === "42883") {
    if (error.message.includes("get_recipe_profit_report")) return SERVICE_MODE_MIGRATION_HINT;
    return "กรุณารันไฟล์ 202612080010_production_reports.sql ใน Supabase ก่อนเปิดรายงาน";
  }
  return "โหลดข้อมูลรายงานไม่สำเร็จ กรุณาลองใหม่";
}

function ProductionTable({ report, monthly }: { report: ProductionReport; monthly: boolean }) {
  const rows = monthly ? report.monthly : report.daily;
  const dateLabel = monthly ? thaiMonth : thaiDay;
  const totals = [
    { label: "ต้นทุนรวม", value: baht.format(report.total_cost) },
    { label: "จำนวนที่ผลิต", value: number.format(report.servings) },
    { label: "รอบการผลิต", value: number.format(report.batch_count) },
  ];

  return (
    <>
      <dl className="grid gap-3 sm:grid-cols-3">
        {totals.map(({ label, value }) => (
          <div key={label} className="rounded-lg bg-slate-50 p-4">
            <dt className="text-sm text-slate-600">{label}</dt>
            <dd className="mt-1 text-xl font-semibold tabular-nums text-slate-900">{value}</dd>
          </div>
        ))}
      </dl>
      {rows.length === 0 ? (
        <p className="text-sm text-slate-600">ไม่มีรายการผลิตในช่วงวันที่เลือก</p>
      ) : (
        <div className="overflow-x-auto">
          <table aria-label={monthly ? "ต้นทุนการผลิตรายเดือน" : "ต้นทุนการผลิตรายวัน"} className="w-full min-w-[540px] text-sm">
            <thead className="bg-slate-50 text-slate-700">
              <tr>
                <th scope="col" className="px-3 py-2 text-left">{monthly ? "เดือน" : "วันที่"}</th>
                <th scope="col" className="px-3 py-2 text-right">รอบผลิต</th>
                <th scope="col" className="px-3 py-2 text-right">จำนวนที่</th>
                <th scope="col" className="px-3 py-2 text-right">ต้นทุนรวม</th>
                <th scope="col" className="px-3 py-2 text-right">ต้นทุนเฉลี่ยต่อที่</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {rows.map((row) => (
                <tr key={row.period_start} className="tabular-nums">
                  <th scope="row" className="px-3 py-3 text-left font-medium">
                    {dateLabel.format(new Date(`${row.period_start}T00:00:00Z`))}
                  </th>
                  <td className="px-3 py-3 text-right">{number.format(row.batch_count)}</td>
                  <td className="px-3 py-3 text-right">{number.format(row.servings)}</td>
                  <td className="px-3 py-3 text-right font-semibold">{baht.format(row.total_cost)}</td>
                  <td className="px-3 py-3 text-right">{row.servings > 0 ? baht.format(row.total_cost / row.servings) : "—"}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </>
  );
}

function ProfitTable({ rows, order }: { rows: RecipeProfit[]; order: "high" | "low" }) {
  if (rows.length === 0) return <p className="text-sm text-slate-600">ยังไม่มีเมนูที่เปิดใช้งาน</p>;

  const sorted = order === "high" ? rows : [...rows].sort((a, b) => {
    if (a.estimated_profit === null) return b.estimated_profit === null ? 0 : 1;
    if (b.estimated_profit === null) return -1;
    return a.estimated_profit - b.estimated_profit;
  });

  return (
    <div className="overflow-x-auto">
      <table aria-label="กำไรขั้นต้นประมาณต่อที่" className="w-full min-w-[660px] text-sm">
        <thead className="bg-slate-50 text-slate-700">
          <tr>
            <th scope="col" className="px-3 py-2 text-left">เมนู</th>
            <th scope="col" className="px-3 py-2 text-right">ราคาขายต่อที่</th>
            <th scope="col" className="px-3 py-2 text-right">ต้นทุนต่อที่</th>
            <th scope="col" className="px-3 py-2 text-right">กำไรต่อที่</th>
            <th scope="col" className="px-3 py-2 text-right">อัตรากำไร</th>
          </tr>
        </thead>
        <tbody className="divide-y divide-slate-100">
          {sorted.map((row) => (
            <tr key={row.recipe_id} className="tabular-nums">
              <th scope="row" className="px-3 py-3 text-left font-medium">
                <Link href={`/recipes/${row.recipe_id}`} className="text-emerald-800 underline">{row.recipe_name}</Link>
              </th>
              <td className="px-3 py-3 text-right">
                {row.selling_price === null ? "ยังไม่ตั้งราคา" : baht.format(row.selling_price)}
              </td>
              <td className="px-3 py-3 text-right">
                {row.cost_per_serving === null ? "ต้นทุนไม่ครบ" : baht.format(row.cost_per_serving)}
                {row.has_estimated_cost && <span className="block text-xs text-amber-800">มีราคาประเมิน</span>}
              </td>
              <td className={`px-3 py-3 text-right font-semibold ${(row.estimated_profit ?? 0) < 0 ? "text-red-700" : ""}`}>
                {row.estimated_profit === null ? "—" : baht.format(row.estimated_profit)}
              </td>
              <td className="px-3 py-3 text-right">
                {row.margin_percentage === null ? "—" : percent.format(row.margin_percentage / 100)}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

async function ReportContent({ searchParams }: { searchParams: SearchParams }) {
  if (!hasEnvVars) return <p role="alert">กรุณาตั้งค่าการเชื่อมต่อ Supabase ในไฟล์ .env.local</p>;

  const supabase = await createClient();
  const { data: auth } = await supabase.auth.getClaims();
  if (!auth?.claims.sub) redirect("/auth/login");

  const { data: membership, error } = await supabase
    .from("organization_members")
    .select("organization_id, role")
    .eq("user_id", auth.claims.sub)
    .limit(1)
    .maybeSingle();

  if (error) return <p role="alert" className="text-red-700">โหลดข้อมูลร้านอาหารไม่สำเร็จ กรุณาลองใหม่</p>;
  if (membership?.role !== "owner" && membership?.role !== "manager") {
    return <p className="rounded-lg bg-amber-50 p-4 text-sm text-amber-800">รายงานเปิดให้เจ้าของร้านและผู้จัดการ</p>;
  }

  const params = await searchParams;
  const today = bangkokDate.format(new Date());
  const from = isIsoDate(params.from) ? params.from : `${today.slice(0, 7)}-01`;
  const to = isIsoDate(params.to) ? params.to : today;
  const invalidDates = (params.from !== undefined && !isIsoDate(params.from)) ||
    (params.to !== undefined && !isIsoDate(params.to)) || from > to;
  const group = params.group === "month" ? "month" : "day";
  const profit = params.profit === "low" ? "low" : "high";
  const service = params.service === "takeaway" ? "takeaway" : "dine_in";
  const reportQuery = { from, to, group, profit, service } as const;

  const [production, profits] = await Promise.all([
    invalidDates ? null : supabase.rpc("get_production_cost_report", {
      p_organization_id: membership.organization_id,
      p_start_date: from,
      p_end_date: to,
    }),
    supabase.rpc("get_recipe_profit_report", {
      p_organization_id: membership.organization_id,
      p_service_mode: service,
    }),
  ]);

  return (
    <>
      <section className="space-y-4 rounded-xl border border-slate-200 bg-white p-5 shadow-sm">
        <h2 className="text-lg font-semibold text-slate-900">ต้นทุนการผลิตจริง</h2>
        <DateRangeForm key={`${from}:${to}:${group}`} {...reportQuery} />
        {invalidDates && <p role="alert" className="text-sm text-red-700">กรุณาเลือกช่วงวันที่ให้ถูกต้อง</p>}
        {production?.error && <p role="alert" className="text-sm text-red-700">{reportError(production.error)}</p>}
        {production?.data && <ProductionTable report={production.data as ProductionReport} monthly={group === "month"} />}
      </section>
      <section id="menu-profit" className="space-y-4 rounded-xl border border-slate-200 bg-white p-5 shadow-sm">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <h2 className="text-lg font-semibold text-slate-900">กำไรขั้นต้นประมาณต่อที่</h2>
            <p className="mt-1 text-sm text-slate-600">คำนวณจากราคาขายที่ตั้งไว้หักต้นทุนสูตรปัจจุบัน</p>
          </div>
          <div className="flex gap-2">
            {(["high", "low"] as const).map((order) => (
              <Link
                key={order}
                href={{ pathname: "/reports", query: { ...reportQuery, profit: order }, hash: "menu-profit" }}
                aria-current={order === profit ? "true" : undefined}
                prefetch={false}
                scroll={false}
                className={`rounded-md border px-3 py-2 text-sm font-medium ${order === profit
                  ? "border-emerald-200 bg-emerald-50 text-emerald-900" : "border-slate-200 text-slate-700 hover:bg-slate-50"}`}
              >
                {order === "high" ? "กำไรสูงก่อน" : "กำไรต่ำก่อน"}
              </Link>
            ))}
          </div>
        </div>
        <div role="group" aria-label="รูปแบบการเสิร์ฟ" className="flex gap-2">
          {SERVICE_MODES.map((mode) => (
            <Link
              key={mode}
              href={{ pathname: "/reports", query: { ...reportQuery, service: mode }, hash: "menu-profit" }}
              aria-current={mode === service ? "true" : undefined}
              prefetch={false}
              scroll={false}
              className={`rounded-md border px-3 py-2 text-sm font-medium ${mode === service
                ? "border-emerald-200 bg-emerald-50 text-emerald-900" : "border-slate-200 text-slate-700 hover:bg-slate-50"}`}
            >
              {SERVICE_MODE_LABELS[mode]}
            </Link>
          ))}
        </div>
        {profits.error
          ? <p role="alert" className="text-sm text-red-700">{reportError(profits.error)}</p>
          : <ProfitTable rows={(profits.data ?? []) as RecipeProfit[]} order={profit} />}
      </section>
    </>
  );
}

export default function ReportsPage({ searchParams }: { searchParams: SearchParams }) {
  return (
    <main className="min-h-screen lablarr-workspace p-4 md:p-8">
      <div className="mx-auto max-w-7xl space-y-6">
        <header className="lablarr-page-header">
          <h1 className="text-2xl font-bold text-emerald-950">รายงาน</h1>
          <p className="mt-1 text-sm text-slate-600">ต้นทุนการผลิตจริงตามช่วงเวลา และกำไรขั้นต้นประมาณต่อที่ของแต่ละเมนู</p>
        </header>
        <Suspense fallback={<p role="status" className="text-sm text-slate-600">กำลังโหลดรายงาน…</p>}>
          <ReportContent searchParams={searchParams} />
        </Suspense>
      </div>
    </main>
  );
}
