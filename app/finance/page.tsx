import { Suspense } from "react";
import Link from "next/link";
import { redirect } from "next/navigation";
import { FlexibleChart, type ChartDatum } from "@/components/charts/flexible-chart";
import { CloseBooksForm } from "@/components/close-books-form";
import { ExcelDownloadButton } from "@/components/excel-download-button";
import { SHOP_NAME, SHOP_NAME_EN } from "@/lib/brand";
import type { SheetSpec } from "@/lib/xlsx";
import {
  CHANNEL_LABELS,
  EXPENSE_LABELS,
  FINANCE_MIGRATION_HINT,
  VAT_REGISTRATION_THRESHOLD,
  isMissingFinanceTable,
  projectYearSales,
  vatStatus,
  type ExpenseCategory,
  type SalesChannel,
} from "@/lib/finance";
import { LoadingPanel } from "@/components/skeleton";
import { createClient } from "@/lib/supabase/server";
import { hasEnvVars } from "@/lib/utils";
import { FinanceRangeForm } from "./range-form";

type SearchParams = Promise<Record<string, string | string[] | undefined>>;

type Totals = {
  gross_sales: number;
  shop_discount: number;
  app_fees: number;
  net_received: number;
  food_cost: number;
  expenses: number;
  order_count: number;
  items_sold: number;
  sales_days: number;
  has_missing_cost: boolean;
  purchases: number;
};

type Month = Omit<Totals, "items_sold" | "sales_days" | "has_missing_cost" | "purchases"> & { period_start: string };

type MenuRow = { recipe_name: string; quantity: number; gross: number; net: number; food_cost: number; profit: number };

type FinanceReport = {
  totals: Totals;
  monthly: Month[];
  daily_sales: ChartDatum[];
  daily_net: ChartDatum[];
  sales_by_channel: ChartDatum[];
  fees_by_channel: ChartDatum[];
  menus: MenuRow[];
  expenses_by_category: ChartDatum[];
};

const bangkokDate = new Intl.DateTimeFormat("sv-SE", { timeZone: "Asia/Bangkok" });
const baht = new Intl.NumberFormat("th-TH", { style: "currency", currency: "THB", maximumFractionDigits: 2 });
const number = new Intl.NumberFormat("th-TH", { maximumFractionDigits: 0 });
const percent = new Intl.NumberFormat("th-TH", { style: "percent", maximumFractionDigits: 1 });
const thaiMonth = new Intl.DateTimeFormat("th-TH", { month: "short", year: "2-digit", timeZone: "UTC" });
const thaiDay = new Intl.DateTimeFormat("th-TH", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" });

function isIsoDate(value: unknown): value is string {
  if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(value) || value.startsWith("0000")) return false;
  const date = new Date(`${value}T00:00:00Z`);
  return !Number.isNaN(date.getTime()) && date.toISOString().slice(0, 10) === value;
}

function shiftMonths(isoDate: string, months: number) {
  const d = new Date(`${isoDate.slice(0, 7)}-01T00:00:00Z`);
  d.setUTCMonth(d.getUTCMonth() + months);
  return d.toISOString().slice(0, 10);
}

function lastDayOfMonth(isoDate: string) {
  const d = new Date(`${shiftMonths(isoDate, 1)}T00:00:00Z`);
  d.setUTCDate(0);
  return d.toISOString().slice(0, 10);
}

const n = (v: unknown) => Number(v) || 0;

function Tile({ label, value, hint, tone = "plain" }: { label: string; value: string; hint?: string; tone?: "plain" | "good" | "bad" }) {
  return (
    <div className="lablarr-panel rounded-2xl p-5">
      <p className="text-sm text-slate-600">{label}</p>
      <p className={`mt-1 text-2xl font-bold tabular-nums ${tone === "bad" ? "text-red-700" : tone === "good" ? "text-emerald-800" : "text-slate-900"}`}>
        {value}
      </p>
      {hint && <p className="mt-1 text-xs text-slate-500">{hint}</p>}
    </div>
  );
}

const VAT_STYLE = {
  ok: { bar: "bg-emerald-600", text: "text-emerald-800", note: "ยังห่างจากเกณฑ์" },
  near: { bar: "bg-amber-500", text: "text-amber-900", note: "ใกล้ถึงเกณฑ์จดทะเบียน VAT แล้ว ควรปรึกษานักบัญชีล่วงหน้า" },
  over: { bar: "bg-red-600", text: "text-red-700", note: "ยอดขายเกินเกณฑ์แล้ว ควรปรึกษานักบัญชีเรื่องการจดทะเบียน VAT โดยเร็ว" },
} as const;

/** Year-to-date sales against the VAT registration threshold. A warning only, not tax advice. */
function VatMeter({ yearToDate, today, firstSale }: { yearToDate: number; today: string; firstSale?: string }) {
  const { ratio, level } = vatStatus(yearToDate);
  const style = VAT_STYLE[level];
  const projected = projectYearSales(yearToDate, today, firstSale);
  const willExceed = level === "ok" && projected !== null && projected >= VAT_REGISTRATION_THRESHOLD;
  const shown = Math.min(100, Math.round(ratio * 100));

  return (
    <section aria-labelledby="vat-title" className="lablarr-panel space-y-3 rounded-2xl p-5">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <h2 id="vat-title" className="text-lg font-semibold text-slate-900">
          ยอดขายสะสมปี {Number(today.slice(0, 4)) + 543} เทียบเกณฑ์จด VAT
        </h2>
        <p className={`text-sm font-semibold ${style.text}`}>{percent.format(ratio)} ของเกณฑ์</p>
      </div>
      <div
        role="progressbar"
        aria-labelledby="vat-title"
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuenow={shown}
        aria-valuetext={`${percent.format(ratio)} ของเกณฑ์ ${baht.format(VAT_REGISTRATION_THRESHOLD)}`}
        className="h-3 overflow-hidden rounded-full bg-slate-100"
      >
        <div className={`h-full rounded-full ${style.bar}`} style={{ width: `${shown}%` }} />
      </div>
      <p className="text-sm text-slate-700">
        <strong className="tabular-nums">{baht.format(yearToDate)}</strong> จากเกณฑ์{" "}
        <span className="tabular-nums">{baht.format(VAT_REGISTRATION_THRESHOLD)}</span> ต่อปี · {style.note}
        {projected !== null && (
          <> · ถ้าขายในอัตรานี้ถึงสิ้นปี ≈ <span className="tabular-nums">{baht.format(projected)}</span></>
        )}
        {willExceed && <strong className="text-amber-900"> · จะเกินเกณฑ์ภายในปีนี้ ควรปรึกษานักบัญชีล่วงหน้า</strong>}
      </p>
      <p className="text-xs text-slate-500">
        นับจากยอดขายก่อนหัก GP ที่บันทึกไว้ตั้งแต่ 1 ม.ค. ใช้เตือนล่วงหน้าเท่านั้น ไม่ใช่คำแนะนำด้านภาษี กรุณายืนยันกับนักบัญชีหรือสรรพากร
      </p>
    </section>
  );
}

async function FinanceContent({ searchParams }: { searchParams: SearchParams }) {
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

  if (error) return <p role="alert" className="text-red-700">โหลดข้อมูลร้านไม่สำเร็จ กรุณาลองใหม่</p>;
  if (membership?.role !== "owner" && membership?.role !== "manager") {
    return <p className="rounded-lg bg-amber-50 p-4 text-sm text-amber-800">หน้าบัญชีเปิดให้เจ้าของร้านและผู้จัดการ</p>;
  }

  const params = await searchParams;
  const today = bangkokDate.format(new Date());
  const thisMonth = `${today.slice(0, 7)}-01`;
  const from = isIsoDate(params.from) ? params.from : thisMonth;
  const to = isIsoDate(params.to) ? params.to : today;
  const invalid = from > to;

  const presets = [
    { label: "เดือนนี้", from: thisMonth, to: today },
    { label: "เดือนที่แล้ว", from: shiftMonths(today, -1), to: lastDayOfMonth(shiftMonths(today, -1)) },
    { label: "3 เดือนล่าสุด", from: shiftMonths(today, -2), to: today },
    { label: "ปีนี้", from: `${today.slice(0, 4)}-01-01`, to: today },
    { label: "ปีที่แล้ว", from: `${Number(today.slice(0, 4)) - 1}-01-01`, to: `${Number(today.slice(0, 4)) - 1}-12-31` },
  ];
  // Month ends the owner can close the books through: the last six complete months.
  const closeOptions = [1, 2, 3, 4, 5, 6].map((k) => {
    const end = lastDayOfMonth(shiftMonths(today, -k));
    return { value: end, label: `สิ้นเดือน ${thaiMonth.format(new Date(`${end}T00:00:00Z`))}` };
  });

  const [result, yearToDateResult, lockResult] = await Promise.all([
    invalid ? null : supabase.rpc("get_finance_report", {
      p_organization_id: membership.organization_id,
      p_start_date: from,
      p_end_date: to,
    }),
    supabase.rpc("get_finance_report", {
      p_organization_id: membership.organization_id,
      p_start_date: `${today.slice(0, 4)}-01-01`,
      p_end_date: today,
    }),
    // Needs migration 202612090014; without it the card is simply left out.
    supabase.from("accounting_locks").select("closed_through")
      .eq("organization_id", membership.organization_id).maybeSingle(),
  ]);
  const report = result?.data as FinanceReport | null | undefined;
  const yearToDateSales = yearToDateResult.error
    ? null
    : n((yearToDateResult.data as FinanceReport | null)?.totals.gross_sales);

  const header = (
    <section className="lablarr-panel space-y-4 rounded-2xl p-5">
      <div className="flex flex-wrap gap-2" aria-label="ช่วงเวลาด่วน">
        {presets.map((p) => {
          const active = from === p.from && to === p.to;
          return (
            <Link
              key={p.label}
              href={{ pathname: "/finance", query: { from: p.from, to: p.to } }}
              prefetch={false}
              aria-current={active ? "true" : undefined}
              className={`rounded-full border px-3 py-1 text-sm ${active
                ? "border-emerald-300 bg-emerald-50 font-medium text-emerald-800"
                : "border-slate-200 text-slate-700 hover:bg-slate-50"}`}
            >
              {p.label}
            </Link>
          );
        })}
      </div>
      <FinanceRangeForm key={`${from}:${to}`} from={from} to={to} />
      {invalid && <p role="alert" className="text-sm text-red-700">กรุณาเลือกช่วงวันที่ให้ถูกต้อง</p>}
    </section>
  );

  if (result?.error) {
    return (
      <>
        {header}
        <p role="alert" className="rounded-lg bg-amber-50 p-4 text-sm text-amber-800">
          {isMissingFinanceTable(result.error) ? FINANCE_MIGRATION_HINT : "โหลดข้อมูลบัญชีไม่สำเร็จ กรุณาลองใหม่"}
        </p>
      </>
    );
  }
  if (!report) return header;

  const t = report.totals;
  const gross = n(t.gross_sales);
  const fees = n(t.app_fees);
  const discount = n(t.shop_discount);
  const netReceived = n(t.net_received);
  const food = n(t.food_cost);
  const expenses = n(t.expenses);
  const grossProfit = netReceived - food;
  const netProfit = grossProfit - expenses;
  const orders = n(t.order_count);

  // Where 100 baht of sales goes. Only positive parts can be drawn as a share.
  const whereMoneyGoes: ChartDatum[] = [
    { label: "ค่า GP / ค่าธรรมเนียม", value: fees },
    { label: "ส่วนลดที่ร้านออก", value: discount },
    { label: "ต้นทุนอาหารและบรรจุภัณฑ์", value: food },
    { label: "ค่าใช้จ่ายร้าน", value: expenses },
    { label: "กำไรสุทธิ", value: Math.max(0, netProfit) },
  ];

  const plLines: { label: string; key: keyof Month | "gross_profit" | "net_profit"; sign: "" | "−"; strong?: boolean }[] = [
    { label: "ยอดขาย (ราคาเมนู)", key: "gross_sales", sign: "" },
    { label: "ส่วนลดที่ร้านออก", key: "shop_discount", sign: "−" },
    { label: "ค่า GP / ค่าธรรมเนียม", key: "app_fees", sign: "−" },
    { label: "ยอดรับหลังหักค่าธรรมเนียม", key: "net_received", sign: "", strong: true },
    { label: "ต้นทุนอาหาร (ตามสูตร)", key: "food_cost", sign: "−" },
    { label: "กำไรขั้นต้น", key: "gross_profit", sign: "", strong: true },
    { label: "ค่าใช้จ่ายร้าน", key: "expenses", sign: "−" },
    { label: "กำไรสุทธิ", key: "net_profit", sign: "", strong: true },
  ];
  const plValue = (m: Partial<Month>, key: (typeof plLines)[number]["key"]) => {
    if (key === "gross_profit") return n(m.net_received) - n(m.food_cost);
    if (key === "net_profit") return n(m.net_received) - n(m.food_cost) - n(m.expenses);
    return n(m[key as keyof Month]);
  };
  const totalColumn: Partial<Month> = { gross_sales: gross, shop_discount: discount, app_fees: fees, net_received: netReceived, food_cost: food, expenses };

  // The same figures as the page, one table per sheet, for the accountant or a partner.
  const showMonths = report.monthly.length > 1;
  const money = (value: number) => ({ value, kind: "money" as const });
  const excelSheets: SheetSpec[] = [
    {
      name: "สรุป",
      columns: [{ header: "หัวข้อ" }, { header: "จำนวน / รายละเอียด" }],
      rows: [
        ["ร้าน", `${SHOP_NAME} (${SHOP_NAME_EN})`],
        ["ตั้งแต่วันที่", { value: from, kind: "date" }],
        ["ถึงวันที่", { value: to, kind: "date" }],
        ["ยอดขาย (ราคาเมนู)", money(gross)],
        ["ส่วนลดที่ร้านออก", money(discount)],
        ["ค่า GP / ค่าธรรมเนียม", money(fees)],
        { cells: ["ยอดรับหลังหักค่าธรรมเนียม", money(netReceived)], bold: true },
        ["ต้นทุนอาหาร (ตามสูตร)", money(food)],
        { cells: ["กำไรขั้นต้น", money(grossProfit)], bold: true },
        ["ค่าใช้จ่ายร้าน", money(expenses)],
        { cells: ["กำไรสุทธิ", money(netProfit)], bold: true },
        ["จำนวนออเดอร์", { value: orders, kind: "integer" }],
        ["จำนวนจาน", { value: n(t.items_sold), kind: "integer" }],
        ["จำนวนวันที่มียอดขาย", { value: n(t.sales_days), kind: "integer" }],
        ["ซื้อวัตถุดิบเข้าคลังในช่วงนี้", money(n(t.purchases))],
        ["หมายเหตุ", "ยอดรับใช้ยอดโอนจริงจากแอปถ้ามี ไม่เช่นนั้นประมาณจาก GP · ต้นทุนอาหารคิดตามสูตร ณ วันที่ขาย"],
        ...(t.has_missing_cost ? [["คำเตือน", "บางเมนูยังไม่มีราคาวัตถุดิบหรือใช้ราคาประเมิน ต้นทุนอาหารอาจไม่ตรงกับความจริง"]] : []),
      ],
    },
    {
      name: "งบกำไรขาดทุน",
      columns: [
        { header: "รายการ" },
        ...(showMonths ? report.monthly.map((m) => ({ header: thaiMonth.format(new Date(`${m.period_start}T00:00:00Z`)), kind: "money" as const })) : []),
        { header: "รวม", kind: "money" },
      ],
      rows: plLines.map((line) => ({
        cells: [
          `${line.sign ? `${line.sign} ` : ""}${line.label}`,
          ...(showMonths ? report.monthly.map((m) => plValue(m, line.key)) : []),
          plValue(totalColumn, line.key),
        ],
        bold: line.strong,
      })),
    },
    {
      name: "ยอดขายรายวัน",
      columns: [{ header: "วันที่", kind: "date" }, { header: "ยอดขาย", kind: "money" }, { header: "ยอดรับหลังหักค่าธรรมเนียม", kind: "money" }],
      rows: report.daily_sales.map((d) => [d.label, n(d.value), n(report.daily_net.find((x) => x.label === d.label)?.value)]),
    },
    {
      name: "ช่องทางขาย",
      columns: [{ header: "ช่องทาง" }, { header: "ยอดขาย", kind: "money" }, { header: "ค่า GP / ค่าธรรมเนียม", kind: "money" }],
      rows: report.sales_by_channel.map((c) => [
        CHANNEL_LABELS[c.label as SalesChannel] ?? c.label,
        n(c.value),
        n(report.fees_by_channel.find((f) => f.label === c.label)?.value),
      ]),
    },
    {
      name: "กำไรต่อเมนู",
      columns: [
        { header: "เมนู" }, { header: "จำนวนจาน", kind: "integer" }, { header: "ยอดขาย", kind: "money" },
        { header: "ได้รับจริง", kind: "money" }, { header: "ต้นทุนอาหาร", kind: "money" },
        { header: "กำไรขั้นต้น", kind: "money" }, { header: "กำไรต่อจาน", kind: "money" },
      ],
      rows: [...report.menus].sort((a, b) => n(b.profit) - n(a.profit)).map((m) => [
        m.recipe_name, n(m.quantity), n(m.gross), n(m.net), n(m.food_cost), n(m.profit),
        n(m.quantity) > 0 ? Math.round((n(m.profit) / n(m.quantity)) * 100) / 100 : null,
      ]),
    },
    {
      name: "ค่าใช้จ่ายตามหมวด",
      columns: [{ header: "หมวด" }, { header: "จำนวนเงิน", kind: "money" }],
      rows: report.expenses_by_category.map((e) => [EXPENSE_LABELS[e.label as ExpenseCategory] ?? e.label, n(e.value)]),
    },
  ];

  const channelData = (rows: ChartDatum[]) =>
    rows.map((r) => ({ label: CHANNEL_LABELS[r.label as SalesChannel] ?? r.label, value: n(r.value) }));

  const noSales = n(t.sales_days) === 0 && expenses === 0 && n(t.purchases) === 0;
  const closeCard = lockResult.error ? null : (
    <CloseBooksForm
      organizationId={membership.organization_id}
      closedThrough={(lockResult.data as { closed_through: string } | null)?.closed_through ?? null}
      options={closeOptions}
      canEdit={membership.role === "owner"}
    />
  );

  return (
    <>
      {header}

      {noSales ? (
        <section className="lablarr-panel rounded-2xl p-8 text-center">
          <p className="text-lg font-semibold text-slate-900">ยังไม่มีข้อมูลในช่วงนี้</p>
          <p className="mt-1 text-sm text-slate-600">เริ่มจากบันทึกยอดขายประจำวัน และรายจ่ายของร้าน</p>
          <div className="mt-4 flex justify-center gap-3">
            <Link href="/sales" className="rounded-lg bg-emerald-700 px-4 py-2 text-sm font-semibold text-white hover:bg-emerald-800">บันทึกยอดขาย</Link>
            <Link href="/expenses" className="rounded-lg border border-slate-300 bg-white px-4 py-2 text-sm font-medium text-slate-700 hover:bg-slate-50">บันทึกรายจ่าย</Link>
          </div>
        </section>
      ) : (
        <>
          {/* Hero figure */}
          <section className="lablarr-panel flex flex-wrap items-end justify-between gap-4 rounded-2xl border-l-4 border-l-emerald-700 bg-gradient-to-br from-white via-white to-emerald-50/70 p-5 md:p-7">
            <div>
              <p className="text-sm font-medium text-slate-600">กำไรสุทธิ {thaiDay.format(new Date(`${from}T00:00:00Z`))} – {thaiDay.format(new Date(`${to}T00:00:00Z`))}</p>
              <p className={`mt-2 break-words text-3xl font-bold tabular-nums tracking-tight sm:text-5xl ${netProfit < 0 ? "text-red-700" : "text-emerald-800"}`}>
                {baht.format(netProfit)}
              </p>
              <p className="mt-1 text-sm text-slate-600">
                {gross > 0
                  ? <>ขาย 100 บาท {netProfit < 0 ? "ขาดทุน" : "เหลือกำไร"} <strong>{baht.format((Math.abs(netProfit) / gross) * 100)}</strong></>
                  : "ยังไม่มียอดขาย"}
              </p>
            </div>
            <ExcelDownloadButton
              filename={`${SHOP_NAME_EN}-profit-loss-${from}-${to}.xlsx`}
              sheets={excelSheets}
              shareTitle={`บัญชีร้าน${SHOP_NAME} ${from} ถึง ${to}`}
            />
          </section>

          <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-5">
            <Tile label="ยอดขาย" value={baht.format(gross)} hint={`${number.format(orders)} ออเดอร์ · ${number.format(n(t.items_sold))} จาน`} />
            <Tile label="ยอดรับหลังหักค่าธรรมเนียม" value={baht.format(netReceived)} hint="ใช้ยอดโอนที่กรอก หรือประมาณจาก GP" />
            <Tile label="ต้นทุนอาหาร" value={baht.format(food)}
              hint={netReceived > 0 ? `${percent.format(food / netReceived)} ของเงินที่ได้จริง` : undefined}
              tone={netReceived > 0 && food / netReceived > 0.45 ? "bad" : "plain"} />
            <Tile label="ค่าใช้จ่ายร้าน" value={baht.format(expenses)} />
            <Tile label="เฉลี่ยต่อออเดอร์" value={orders > 0 ? baht.format(gross / orders) : "—"}
              hint={n(t.sales_days) > 0 ? `ขายเฉลี่ยวันละ ${baht.format(gross / n(t.sales_days))}` : undefined} />
          </div>

          {t.has_missing_cost && (
            <p className="rounded-lg bg-amber-50 p-3 text-sm text-amber-800">
              วัตถุดิบบางตัวยังไม่มีราคาหรือใช้ราคาประเมิน ต้นทุนอาหารอาจไม่ตรงกับความจริง — ดูที่{" "}
              <Link href="/sales-channels" className="underline">ตั้งค่าช่องทางขาย</Link>
            </p>
          )}
          {yearToDateSales !== null && <VatMeter yearToDate={yearToDateSales} today={today}
            firstSale={(yearToDateResult.data as FinanceReport | null)?.daily_sales[0]?.label} />}
          {n(t.purchases) > 0 && (
            <p className="rounded-lg bg-slate-100 p-3 text-sm text-slate-700">
              ช่วงนี้ซื้อวัตถุดิบเข้าคลัง <strong>{baht.format(n(t.purchases))}</strong> เทียบกับต้นทุนตามสูตรของที่ขายไป{" "}
              <strong>{baht.format(food)}</strong>
              {n(t.purchases) > food * 1.3 && food > 0 && " — ซื้อมากกว่าที่ใช้ขายค่อนข้างมาก ตรวจดูของเสีย/ของค้างสต็อก"}
            </p>
          )}

          <div className="grid gap-6 xl:grid-cols-2">
            <FlexibleChart
              title={netProfit < 0 ? "ต้นทุนในช่วงขาดทุน" : "ขาย 100 บาท เงินไปไหน"}
              description={netProfit < 0 ? "สัดส่วนของต้นทุนและค่าใช้จ่ายที่บันทึก" : "สัดส่วนของยอดขายที่กลายเป็น GP ต้นทุน ค่าใช้จ่าย และกำไร"}
              data={whereMoneyGoes}
              kinds={["pie", "bar"]}
            />
            <FlexibleChart
              title="ยอดขายรายวัน"
              data={report.daily_sales}
              kinds={["column", "line"]}
              labelType="day"
            />
            <FlexibleChart title="ยอดขายแยกตามช่องทาง" data={channelData(report.sales_by_channel)} kinds={["pie", "bar"]} />
            <FlexibleChart
              title="ค่าธรรมเนียมสุทธิแยกตามช่องทาง"
              description="ค่าติดลบคือยอดโอนที่สูงกว่ายอดขายหลังหักส่วนลดของร้าน"
              data={channelData(report.fees_by_channel)}
              kinds={report.fees_by_channel.some((entry) => n(entry.value) < 0) ? ["column"] : ["column", "pie"]}
            />
            <FlexibleChart
              title="เมนูขายดี (จำนวนจาน)"
              data={report.menus.map((m) => ({ label: m.recipe_name, value: n(m.quantity) }))}
              kinds={["bar", "pie"]}
              unit="จาน"
            />
            <FlexibleChart
              title="ค่าใช้จ่ายร้านแยกตามหมวด"
              data={report.expenses_by_category.map((e) => ({ label: EXPENSE_LABELS[e.label as ExpenseCategory] ?? e.label, value: n(e.value) }))}
              kinds={["bar", "pie"]}
              emptyText="ยังไม่มีรายจ่ายในช่วงนี้"
            />
          </div>

          {/* P&L statement */}
          <section className="lablarr-panel space-y-3 rounded-2xl p-5">
            <h2 className="text-lg font-semibold text-slate-900">งบกำไรขาดทุน</h2>
            <div className="overflow-x-auto">
              <table className="w-full min-w-[560px] text-sm">
                <thead className="bg-slate-50 text-slate-700">
                  <tr>
                    <th scope="col" className="px-3 py-2 text-left">รายการ</th>
                    {report.monthly.length > 1 && report.monthly.map((m) => (
                      <th key={m.period_start} scope="col" className="px-3 py-2 text-right">
                        {thaiMonth.format(new Date(`${m.period_start}T00:00:00Z`))}
                      </th>
                    ))}
                    <th scope="col" className="px-3 py-2 text-right">รวม</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 tabular-nums">
                  {plLines.map((line) => {
                    const total = plValue(totalColumn, line.key);
                    return (
                      <tr key={line.key} className={line.strong ? "bg-emerald-50/50 font-semibold" : undefined}>
                        <th scope="row" className="px-3 py-2 text-left font-medium">{line.sign && <span className="text-slate-400">{line.sign} </span>}{line.label}</th>
                        {report.monthly.length > 1 && report.monthly.map((m) => {
                          const v = plValue(m, line.key);
                          return <td key={m.period_start} className={`px-3 py-2 text-right ${v < 0 ? "text-red-700" : ""}`}>{baht.format(v)}</td>;
                        })}
                        <td className={`px-3 py-2 text-right ${total < 0 ? "text-red-700" : ""}`}>{baht.format(total)}</td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </section>

          {/* Menu profitability */}
          {report.menus.length > 0 && (
            <section className="lablarr-panel space-y-3 rounded-2xl p-5">
              <h2 className="text-lg font-semibold text-slate-900">กำไรแต่ละเมนู</h2>
              <p className="text-sm text-slate-600">&quot;ได้รับจริง&quot; หัก GP และส่วนลดตามสัดส่วนแล้ว</p>
              <div className="overflow-x-auto">
                <table className="w-full min-w-[720px] text-sm">
                  <thead className="bg-slate-50 text-slate-700">
                    <tr>
                      <th scope="col" className="px-3 py-2 text-left">เมนู</th>
                      <th scope="col" className="px-3 py-2 text-right">จาน</th>
                      <th scope="col" className="px-3 py-2 text-right">ยอดขาย</th>
                      <th scope="col" className="px-3 py-2 text-right">ได้รับจริง</th>
                      <th scope="col" className="px-3 py-2 text-right">ต้นทุน</th>
                      <th scope="col" className="px-3 py-2 text-right">กำไรขั้นต้น</th>
                      <th scope="col" className="px-3 py-2 text-right">กำไร/จาน</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 tabular-nums">
                    {[...report.menus].sort((a, b) => n(b.profit) - n(a.profit)).map((m) => (
                      <tr key={m.recipe_name}>
                        <th scope="row" className="px-3 py-2 text-left font-medium">{m.recipe_name}</th>
                        <td className="px-3 py-2 text-right">{number.format(n(m.quantity))}</td>
                        <td className="px-3 py-2 text-right">{baht.format(n(m.gross))}</td>
                        <td className="px-3 py-2 text-right">{baht.format(n(m.net))}</td>
                        <td className="px-3 py-2 text-right">{baht.format(n(m.food_cost))}</td>
                        <td className={`px-3 py-2 text-right font-semibold ${n(m.profit) < 0 ? "text-red-700" : "text-emerald-800"}`}>{baht.format(n(m.profit))}</td>
                        <td className="px-3 py-2 text-right">{n(m.quantity) > 0 ? baht.format(n(m.profit) / n(m.quantity)) : "—"}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </section>
          )}
        </>
      )}
      {closeCard}
    </>
  );
}

export default function FinancePage({ searchParams }: { searchParams: SearchParams }) {
  return (
    <main className="lablarr-workspace min-h-screen p-4 md:p-8">
      <div className="mx-auto max-w-7xl space-y-6">
        <header className="lablarr-hero rounded-3xl p-6 md:p-8">
          <h1 className="text-3xl font-bold">บัญชีและสถิติ</h1>
          <p className="mt-2 text-sm leading-relaxed text-emerald-50">
            ยอดขายจากแอป (LINE MAN / Grab / ShopeeFood) และหน้าร้าน หัก GP ต้นทุนอาหาร และค่าใช้จ่ายร้าน = กำไรสุทธิ · ทุกกราฟสลับวงกลม / แท่ง / ตารางได้
          </p>
          <div className="mt-4 flex flex-wrap gap-2 text-sm">
            <Link href="/sales" className="rounded-full bg-white/15 px-3 py-1 font-medium hover:bg-white/25">+ บันทึกยอดขาย</Link>
            <Link href="/expenses" className="rounded-full bg-white/15 px-3 py-1 font-medium hover:bg-white/25">+ บันทึกรายจ่าย</Link>
            <Link href="/sales-channels" className="rounded-full bg-white/15 px-3 py-1 font-medium hover:bg-white/25">ตั้งค่า GP / ราคาในแอป</Link>
          </div>
        </header>
        <Suspense fallback={<LoadingPanel label="กำลังโหลดบัญชี…" rows={5} />}>
          <FinanceContent searchParams={searchParams} />
        </Suspense>
      </div>
    </main>
  );
}
