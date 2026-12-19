import { Suspense } from "react";
import Link from "next/link";
import { redirect } from "next/navigation";
import { FlexibleChart, type ChartDatum } from "@/components/charts/flexible-chart";
import { SERVICE_MODE_LABELS, type ServiceMode } from "@/lib/service-modes";
import { createClient } from "@/lib/supabase/server";
import { hasEnvVars } from "@/lib/utils";
import { CostFilterForm } from "./filter-form";

type SearchParams = Promise<Record<string, string | string[] | undefined>>;

type CostAnalysis = {
  purchase_total: number;
  usage_total: number;
  purchases_by_category: ChartDatum[];
  purchases_by_supplier: ChartDatum[];
  purchases_by_ingredient: ChartDatum[];
  purchases_by_month: ChartDatum[];
  usage_by_category: ChartDatum[];
  usage_by_ingredient: ChartDatum[];
};

type RecipeCostLine = {
  ingredient_name: string;
  line_cost: number;
  item_type: string | null;
  cost_source: string;
};

const MIGRATION_HINT = "กรุณารันไฟล์ 202612090001_cost_analysis_and_price_compare.sql ใน Supabase (SQL Editor) ก่อนเปิดหน้านี้";

const bangkokDate = new Intl.DateTimeFormat("sv-SE", { timeZone: "Asia/Bangkok" });
const baht = new Intl.NumberFormat("th-TH", { style: "currency", currency: "THB" });
const percent = new Intl.NumberFormat("th-TH", { style: "percent", maximumFractionDigits: 1 });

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

function monthlyPurchases(from: string, to: string, data: ChartDatum[]) {
  const values = new Map(data.map(({ label, value }) => [label, value]));
  const firstMonth = shiftMonths(from, 0);
  const lastMonth = to.slice(0, 7);
  for (let offset = 0; offset < 1200; offset++) {
    const month = shiftMonths(firstMonth, offset);
    if (month.slice(0, 7) > lastMonth || month.startsWith("+")) break;
    if (!values.has(month)) values.set(month, 0);
  }
  return [...values].sort(([a], [b]) => a.localeCompare(b)).map(([label, value]) => ({ label, value }));
}

function StatTile({ label, value, hint }: { label: string; value: string; hint?: string }) {
  return (
    <div className="rounded-xl border border-slate-200 bg-white p-5 shadow-sm">
      <p className="text-sm text-slate-600">{label}</p>
      <p className="mt-1 text-3xl font-bold tabular-nums text-slate-900">{value}</p>
      {hint && <p className="mt-1 text-xs text-slate-500">{hint}</p>}
    </div>
  );
}

async function AnalysisContent({ searchParams }: { searchParams: SearchParams }) {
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
    return <p className="rounded-lg bg-amber-50 p-4 text-sm text-amber-800">หน้าวิเคราะห์ต้นทุนเปิดให้เจ้าของร้านและผู้จัดการ</p>;
  }
  const orgId = membership.organization_id as string;

  const params = await searchParams;
  const today = bangkokDate.format(new Date());
  const from = isIsoDate(params.from) ? params.from : shiftMonths(today, -2);
  const to = isIsoDate(params.to) ? params.to : today;
  const invalidDates = from > to;
  const service: ServiceMode = params.service === "takeaway" ? "takeaway" : "dine_in";

  const recipesResult = await supabase
    .from("menu_recipes")
    .select("id, name, yield_servings, yield_unit_code")
    .eq("organization_id", orgId)
    .eq("is_active", true)
    .order("name");
  const recipes = (recipesResult.data ?? []) as { id: string; name: string; yield_servings: number; yield_unit_code: string | null }[];
  const recipe = recipes.find((r) => r.id === params.recipe) ?? recipes[0];

  const [analysis, recipeCost] = await Promise.all([
    invalidDates ? null : supabase.rpc("get_cost_analysis_report", {
      p_organization_id: orgId,
      p_start_date: from,
      p_end_date: to,
    }),
    recipe ? supabase.rpc("calculate_recipe_cost", { p_recipe_id: recipe.id, p_service_mode: service }) : null,
  ]);

  const report = analysis?.data as CostAnalysis | null | undefined;
  const missingMigration = analysis?.error && (analysis.error.code === "PGRST202" || analysis.error.code === "42883");

  const presets = [
    { label: "เดือนนี้", from: `${today.slice(0, 7)}-01` },
    { label: "3 เดือนล่าสุด", from: shiftMonths(today, -2) },
    { label: "6 เดือนล่าสุด", from: shiftMonths(today, -5) },
    { label: "ปีนี้", from: `${today.slice(0, 4)}-01-01` },
  ];

  // Recipe breakdown: one slice per ingredient, packaging summed into one slice.
  const recipeLines = (recipeCost?.data ?? []) as RecipeCostLine[];
  const byIngredient = new Map<string, number>();
  for (const line of recipeLines) {
    const key = line.item_type === "packaging" ? "บรรจุภัณฑ์" : line.ingredient_name;
    byIngredient.set(key, (byIngredient.get(key) ?? 0) + Number(line.line_cost));
  }
  const recipeData = [...byIngredient].map(([label, value]) => ({ label, value })).sort((a, b) => b.value - a.value);
  const recipeTotal = recipeData.reduce((s, d) => s + d.value, 0);
  const servings = (recipe?.yield_unit_code ?? "serving") === "serving" ? Number(recipe?.yield_servings) || 1 : 1;
  const recipeMissing = recipeLines.some((l) => l.cost_source === "no_cost_data");
  const recipeEstimated = recipeLines.some((l) => l.cost_source === "estimate");
  const topIngredient = recipeData[0];

  return (
    <>
      <section className="space-y-4 rounded-xl border border-slate-200 bg-white p-5 shadow-sm">
        <div className="flex flex-wrap gap-2" aria-label="ช่วงเวลาด่วน">
          {presets.map((p) => (
            <Link
              key={p.label}
              href={{ pathname: "/cost-analysis", query: { from: p.from, to: today, recipe: recipe?.id ?? "", service } }}
              prefetch={false}
              aria-current={from === p.from && to === today ? "true" : undefined}
              className={`rounded-full border px-3 py-1 text-sm ${from === p.from && to === today
                ? "border-emerald-300 bg-emerald-50 font-medium text-emerald-800"
                : "border-slate-200 text-slate-700 hover:bg-slate-50"}`}
            >
              {p.label}
            </Link>
          ))}
        </div>
        <CostFilterForm
          key={`${from}:${to}:${recipe?.id}:${service}`}
          from={from}
          to={to}
          recipe={recipe?.id ?? ""}
          service={service}
          recipes={recipes.map(({ id, name }) => ({ id, name }))}
        />
        {invalidDates && <p role="alert" className="text-sm text-red-700">กรุณาเลือกช่วงวันที่ให้ถูกต้อง</p>}
      </section>

      {missingMigration && <p role="alert" className="rounded-lg bg-amber-50 p-4 text-sm text-amber-800">{MIGRATION_HINT}</p>}
      {analysis?.error && !missingMigration && (
        <p role="alert" className="text-sm text-red-700">โหลดข้อมูลวิเคราะห์ไม่สำเร็จ กรุณาลองใหม่</p>
      )}

      {report && (
        <>
          <div className="grid gap-4 sm:grid-cols-2">
            <StatTile
              label="เงินที่ใช้ซื้อวัตถุดิบและบรรจุภัณฑ์"
              value={baht.format(Number(report.purchase_total))}
              hint="รวมจากการรับสินค้าเข้าคลังในช่วงที่เลือก"
            />
            <StatTile
              label="ต้นทุนวัตถุดิบที่ใช้ผลิตจริง"
              value={baht.format(Number(report.usage_total))}
              hint="รวมจากการบันทึกการผลิตในช่วงที่เลือก"
            />
          </div>

          <h2 className="pt-2 text-xl font-semibold text-slate-900">เงินซื้อของไปกับอะไร</h2>
          <div className="grid gap-6 xl:grid-cols-2">
            <FlexibleChart
              title="สัดส่วนค่าซื้อตามหมวดวัตถุดิบ"
              description="หมวดไหนกินเงินมากที่สุด (ตั้งหมวดได้ที่หน้าวัตถุดิบ)"
              data={report.purchases_by_category}
              kinds={["bar", "pie"]}
            />
            <FlexibleChart
              title="ค่าซื้อรายเดือน"
              description="แนวโน้มการใช้เงินซื้อของแต่ละเดือน"
              data={monthlyPurchases(from, to, report.purchases_by_month)}
              kinds={["column", "line"]}
              labelType="month"
            />
            <FlexibleChart
              title="ซื้อจากผู้จำหน่ายไหนมากที่สุด"
              data={report.purchases_by_supplier}
              kinds={["bar", "pie"]}
            />
            <FlexibleChart
              title="วัตถุดิบที่ใช้เงินซื้อมากที่สุด"
              data={report.purchases_by_ingredient}
              kinds={["bar", "pie"]}
            />
          </div>

          <h2 className="pt-2 text-xl font-semibold text-slate-900">ต้นทุนที่ใช้ทำอาหารจริง</h2>
          <div className="grid gap-6 xl:grid-cols-2">
            <FlexibleChart
              title="สัดส่วนต้นทุนการผลิตตามหมวด"
              description="คิดจากราคาล็อตที่ถูกตัดออกจากคลังจริงตอนบันทึกการผลิต"
              data={report.usage_by_category}
              kinds={["bar", "pie"]}
              emptyText="ยังไม่มีการบันทึกการผลิตในช่วงนี้"
            />
            <FlexibleChart
              title="วัตถุดิบที่ใช้ผลิตมากที่สุด (ตามมูลค่า)"
              data={report.usage_by_ingredient}
              kinds={["bar", "pie"]}
              emptyText="ยังไม่มีการบันทึกการผลิตในช่วงนี้"
            />
          </div>
        </>
      )}

      <h2 className="pt-2 text-xl font-semibold text-slate-900">ต้นทุนในหนึ่งเมนู</h2>
      {!recipe ? (
        <p className="rounded-lg bg-slate-50 p-4 text-sm text-slate-600">ยังไม่มีสูตรอาหาร — เพิ่มได้ที่หน้าสูตรอาหาร</p>
      ) : recipeCost?.error ? (
        <p role="alert" className="text-sm text-red-700">โหลดต้นทุนสูตรไม่สำเร็จ กรุณาลองใหม่</p>
      ) : (
        <div className="space-y-3">
          <p className="rounded-lg bg-emerald-50 p-4 text-sm text-emerald-900">
            <Link href={`/recipes/${recipe.id}`} className="font-semibold underline">{recipe.name}</Link>{" "}
            ({SERVICE_MODE_LABELS[service]}) ต้นทุนรวม <strong className="tabular-nums">{baht.format(recipeTotal)}</strong>
            {servings !== 1 && <> · ต่อที่ <strong className="tabular-nums">{baht.format(recipeTotal / servings)}</strong></>}
            {topIngredient && recipeTotal > 0 && (
              <> · ส่วนที่แพงที่สุดคือ <strong>{topIngredient.label}</strong> ({percent.format(topIngredient.value / recipeTotal)})</>
            )}
          </p>
          {recipeMissing && (
            <p className="rounded-lg bg-amber-50 p-3 text-sm text-amber-800">
              บางวัตถุดิบยังไม่มีราคา (ยังไม่เคยรับเข้าคลัง) ต้นทุนจึงต่ำกว่าความจริง
            </p>
          )}
          {recipeEstimated && (
            <p className="rounded-lg bg-amber-50 p-3 text-sm text-amber-800">
              บางวัตถุดิบยังไม่เคยรับเข้าคลัง จึงใช้ราคาประเมินไปก่อน รับเข้าครั้งแรกแล้วระบบจะใช้ราคาจริง
            </p>
          )}
          <FlexibleChart
            title={`สัดส่วนต้นทุนเมนู ${recipe.name}`}
            data={recipeData}
            kinds={["bar", "pie"]}
            emptyText="สูตรนี้ยังไม่มีวัตถุดิบหรือยังไม่มีราคา"
          />
        </div>
      )}
    </>
  );
}

export default function CostAnalysisPage({ searchParams }: { searchParams: SearchParams }) {
  return (
    <main className="lablarr-workspace min-h-screen p-4 md:p-8">
      <div className="mx-auto max-w-7xl space-y-6">
        <header className="lablarr-hero rounded-3xl p-6 md:p-8">
          <h1 className="text-3xl font-bold">วิเคราะห์ต้นทุน</h1>
          <p className="mt-2 text-sm leading-relaxed text-emerald-50">
            ดูเงินที่จ่ายซื้อของ ต้นทุนจากการผลิต และต้นทุนต่อเมนู เลือกช่วงเวลาและรูปแบบกราฟได้จากแต่ละการ์ด
          </p>
        </header>
        <Suspense fallback={<p role="status" className="text-sm text-slate-600">กำลังโหลดข้อมูล…</p>}>
          <AnalysisContent searchParams={searchParams} />
        </Suspense>
      </div>
    </main>
  );
}
