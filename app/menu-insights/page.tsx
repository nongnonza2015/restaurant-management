import { Suspense, type ReactNode } from "react";
import Link from "next/link";
import { redirect } from "next/navigation";
import { CalendarCheck, Lightbulb, Scale, Target, Trash2 } from "lucide-react";
import { createClient } from "@/lib/supabase/server";
import { hasEnvVars } from "@/lib/utils";
import { readAll } from "@/lib/read-all";
import { FINANCE_MIGRATION_HINT, isMissingFinanceTable } from "@/lib/finance";

type SearchParams = Promise<Record<string, string | string[] | undefined>>;
type Supabase = Awaited<ReturnType<typeof createClient>>;

type MenuRow = { recipe_name: string; quantity: number; gross: number; net: number; food_cost: number; profit: number };
type Totals = {
  net_received: number; food_cost: number; expenses: number; items_sold: number; sales_days: number; has_missing_cost: boolean;
};

const RANGES = [30, 60, 90] as const;
const HISTORY_DAYS = 56; // eight weeks of same-weekday history for the prep plan
const MAX_PREP_MENUS = 20;

const bangkokDate = new Intl.DateTimeFormat("sv-SE", { timeZone: "Asia/Bangkok" });
const baht = new Intl.NumberFormat("th-TH", { style: "currency", currency: "THB", maximumFractionDigits: 2 });
const number = new Intl.NumberFormat("th-TH", { maximumFractionDigits: 1 });
const qtyFormat = new Intl.NumberFormat("th-TH", { maximumFractionDigits: 3 });
const thaiDay = new Intl.DateTimeFormat("th-TH", { weekday: "long", day: "numeric", month: "short", timeZone: "UTC" });
const WEEKDAYS = ["อาทิตย์", "จันทร์", "อังคาร", "พุธ", "พฤหัสบดี", "ศุกร์", "เสาร์"];

const n = (v: unknown) => Number(v) || 0;

function shiftDays(iso: string, days: number) {
  const d = new Date(`${iso}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

const weekday = (iso: string) => new Date(`${iso}T00:00:00Z`).getUTCDay();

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

// ---------- prep plan ----------

async function readPrepPlan(supabase: Supabase, organizationId: string, today: string) {
  const tomorrow = shiftDays(today, 1);
  const summaries = await readAll<{ id: string; sale_date: string }>((from, to) => supabase.from("daily_sales_summaries")
    .select("id, sale_date", { count: "exact" }).eq("organization_id", organizationId)
    .gte("sale_date", shiftDays(today, -HISTORY_DAYS)).lte("sale_date", today)
    .order("id").range(from, to));
  if (summaries.length === 0) return { tomorrow, basis: "none" as const, days: 0, menus: [], ingredients: [], partial: false };

  const dateById = new Map(summaries.map((s) => [s.id, s.sale_date]));
  const items: { summary_id: string; recipe_id: string; recipe_name: string; quantity: number }[] = [];
  const ids = [...dateById.keys()];
  for (let i = 0; i < ids.length; i += 100) {
    const chunk = ids.slice(i, i + 100);
    items.push(...await readAll<{ summary_id: string; recipe_id: string; recipe_name: string; quantity: number }>((from, to) =>
      supabase.from("daily_sales_items").select("summary_id, recipe_id, recipe_name, quantity", { count: "exact" })
        .eq("organization_id", organizationId).in("summary_id", chunk)
        .order("summary_id").order("recipe_id").range(from, to)));
  }

  const salesDates = [...new Set(summaries.map((s) => s.sale_date))];
  const sameWeekday = salesDates.filter((d) => weekday(d) === weekday(tomorrow));
  // Need at least two same-weekday samples; otherwise fall back to every sales day.
  const basisDates = new Set(sameWeekday.length >= 2 ? sameWeekday : salesDates);
  const basis = sameWeekday.length >= 2 ? ("weekday" as const) : ("all" as const);

  const byRecipe = new Map<string, { name: string; total: number; perDay: Map<string, number> }>();
  for (const item of items) {
    const date = dateById.get(item.summary_id);
    if (!date || !basisDates.has(date)) continue;
    const entry = byRecipe.get(item.recipe_id) ?? { name: item.recipe_name, total: 0, perDay: new Map() };
    entry.total += n(item.quantity);
    entry.perDay.set(date, (entry.perDay.get(date) ?? 0) + n(item.quantity));
    byRecipe.set(item.recipe_id, entry);
  }
  const menus = [...byRecipe].map(([recipeId, e]) => {
    const average = e.total / basisDates.size;
    return { recipeId, name: e.name, average, plan: Math.ceil(average), most: Math.max(...e.perDay.values()) };
  }).filter((m) => m.plan > 0).sort((a, b) => b.average - a.average);

  // Raw ingredients for the plan, using the same breakdown as production (sub-recipes included).
  const planned = menus.slice(0, MAX_PREP_MENUS);
  const { data: recipeRows } = await supabase.from("menu_recipes").select("id, yield_servings")
    .eq("organization_id", organizationId).in("id", planned.map((m) => m.recipeId));
  const yieldById = new Map(((recipeRows ?? []) as { id: string; yield_servings: number }[]).map((r) => [r.id, n(r.yield_servings)]));
  const costs = await Promise.all(planned.map((m) => supabase.rpc("calculate_recipe_cost", { p_recipe_id: m.recipeId, p_service_mode: "takeaway" })));
  const need = new Map<string, { name: string; unit: string; qty: number }>();
  let partial = menus.length > planned.length;
  planned.forEach((m, index) => {
    const result = costs[index];
    const servings = yieldById.get(m.recipeId) ?? 0;
    if (result.error || servings <= 0) { partial = true; return; }
    for (const line of (result.data ?? []) as { ingredient_id: string; ingredient_name: string; base_unit_code: string; raw_quantity_to_deduct_base: number }[]) {
      const entry = need.get(line.ingredient_id) ?? { name: line.ingredient_name, unit: line.base_unit_code, qty: 0 };
      entry.qty += (n(line.raw_quantity_to_deduct_base) / servings) * m.plan;
      need.set(line.ingredient_id, entry);
    }
  });

  // Usable stock (not expired) to show what must be bought.
  const stock = new Map<string, number>();
  if (need.size > 0) {
    const lots = await readAll<{ id: string; ingredient_id: string; remaining_qty_base: number }>((from, to) => supabase.from("inventory_lots")
      .select("id, ingredient_id, remaining_qty_base", { count: "exact" }).eq("organization_id", organizationId)
      .gt("remaining_qty_base", 0).gte("expiry_date", today).in("ingredient_id", [...need.keys()])
      .order("id").range(from, to));
    for (const lot of lots) stock.set(lot.ingredient_id, (stock.get(lot.ingredient_id) ?? 0) + n(lot.remaining_qty_base));
  }
  const ingredients = [...need].map(([id, e]) => ({ id, ...e, have: stock.get(id) ?? 0 }))
    .sort((a, b) => Number(b.qty > b.have) - Number(a.qty > a.have) || a.name.localeCompare(b.name, "th"));

  return { tomorrow, basis, days: basisDates.size, menus, ingredients, partial };
}

// ---------- waste and shrinkage ----------

async function readLosses(supabase: Supabase, organizationId: string, from: string, to: string) {
  // Bangkok calendar days → timestamps.
  const rows = await readAll<{ id: string; ingredient_id: string; movement_type: string; qty_delta_base: number; unit_cost_base: number | null; notes: string | null }>((start, end) =>
    supabase.from("stock_movements")
      .select("id, ingredient_id, movement_type, qty_delta_base, unit_cost_base, notes", { count: "exact" })
      .eq("organization_id", organizationId)
      .in("movement_type", ["WASTE_OUT", "ADJUSTMENT_OUT", "ADJUSTMENT_IN"])
      .gte("created_at", `${from}T00:00:00+07:00`).lt("created_at", `${shiftDays(to, 1)}T00:00:00+07:00`)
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

// ---------- UI ----------

function Panel({ icon: Icon, title, description, children }: {
  icon: typeof Target; title: string; description: string; children: ReactNode;
}) {
  return (
    <section className="lablarr-panel space-y-4 rounded-2xl p-4 sm:p-5">
      <div className="flex items-start gap-3">
        <span className="grid size-10 shrink-0 place-items-center rounded-xl bg-[#e8f2e6] text-emerald-800">
          <Icon className="size-5" aria-hidden="true" />
        </span>
        <div>
          <h2 className="text-lg font-bold text-emerald-950 sm:text-xl">{title}</h2>
          <p className="mt-0.5 text-sm text-slate-600">{description}</p>
        </div>
      </div>
      {children}
    </section>
  );
}

function Empty({ children }: { children: ReactNode }) {
  return <p className="rounded-xl bg-[#f7f8f0] p-4 text-sm text-slate-600">{children}</p>;
}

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
  const to = shiftDays(today, -1); // complete days only
  const from = shiftDays(to, -(days - 1));

  const report = await supabase.rpc("get_finance_report", { p_organization_id: organizationId, p_start_date: from, p_end_date: to });
  if (isMissingFinanceTable(report.error)) return <p className="rounded-lg bg-amber-50 p-4 text-sm text-amber-800">{FINANCE_MIGRATION_HINT}</p>;
  if (report.error) return <p role="alert" className="text-red-700">โหลดข้อมูลยอดขายไม่สำเร็จ กรุณาลองใหม่</p>;
  const data = report.data as { totals: Totals; menus: MenuRow[] };
  const totals = data.totals;

  let prep: Awaited<ReturnType<typeof readPrepPlan>> | null = null;
  try {
    prep = await readPrepPlan(supabase, organizationId, today);
  } catch {
    prep = null;
  }

  let losses: Awaited<ReturnType<typeof readLosses>> | null = null;
  try {
    losses = await readLosses(supabase, organizationId, from, to);
  } catch {
    losses = null;
  }

  const matrix = classify(data.menus ?? []);

  // Break-even: fixed costs per day ÷ what one plate leaves after app fees and food cost.
  const plates = n(totals.items_sold);
  const contribution = plates > 0 ? (n(totals.net_received) - n(totals.food_cost)) / plates : 0;
  const fixedPerDay = n(totals.expenses) / days;
  const breakEven = contribution > 0 ? Math.ceil(fixedPerDay / contribution) : null;
  const platesPerDay = n(totals.sales_days) > 0 ? plates / n(totals.sales_days) : 0;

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
        {totals.has_missing_cost && <span className="text-xs text-amber-800">* บางเมนูต้นทุนไม่ครบ กำไรอาจสูงกว่าจริง</span>}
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

      {/* 2. Break-even */}
      <Panel icon={Scale} title="ต้องขายวันละกี่จานถึงคุ้มทุน"
        description="ค่าใช้จ่ายของร้านต่อวัน ÷ กำไรเฉลี่ยต่อจาน (หลังหัก GP และต้นทุนอาหาร)">
        {plates === 0 ? (
          <Empty>ยังไม่มียอดขายในช่วงนี้ คำนวณกำไรต่อจานไม่ได้</Empty>
        ) : n(totals.expenses) === 0 ? (
          <Empty>ยังไม่ได้บันทึกค่าใช้จ่าย (ค่าเช่า ค่าแรง ค่าไฟ ฯลฯ) ในช่วงนี้ บันทึกได้ที่ <Link href="/expenses" className="font-semibold text-emerald-800 underline">รายจ่ายของร้าน</Link> แล้วจะเห็นจุดคุ้มทุน</Empty>
        ) : breakEven === null ? (
          <Empty>กำไรต่อจานเฉลี่ยติดลบ ({baht.format(contribution)}) ขายเพิ่มเท่าไรก็ยังขาดทุน ควรปรับราคาหรือต้นทุนก่อน — ดูที่หน้า <Link href="/sales-channels" className="font-semibold text-emerald-800 underline">ตั้งค่า GP / ราคา</Link></Empty>
        ) : (
          <div className="space-y-4">
            <div className="grid gap-3 sm:grid-cols-3">
              <div className="rounded-xl bg-[#174531] p-4 text-emerald-50">
                <p className="text-sm">จุดคุ้มทุน</p>
                <p className="mt-1 text-3xl font-bold tabular-nums">{number.format(breakEven)} <span className="text-base font-medium">จาน/วัน</span></p>
              </div>
              <div className="rounded-xl border border-[#dce5d5] bg-white p-4">
                <p className="text-sm text-slate-600">ขายได้จริงเฉลี่ย</p>
                <p className={`mt-1 text-3xl font-bold tabular-nums ${platesPerDay >= breakEven ? "text-emerald-800" : "text-red-700"}`}>
                  {number.format(platesPerDay)} <span className="text-base font-medium">จาน/วัน</span>
                </p>
                <p className="text-xs text-slate-500">เฉลี่ยจากวันที่มีขาย {number.format(n(totals.sales_days))} วัน</p>
              </div>
              <div className="rounded-xl border border-[#dce5d5] bg-white p-4">
                <p className="text-sm text-slate-600">กำไรเฉลี่ยต่อจาน</p>
                <p className="mt-1 text-3xl font-bold tabular-nums text-emerald-950">{baht.format(contribution)}</p>
                <p className="text-xs text-slate-500">ค่าใช้จ่ายเฉลี่ย {baht.format(fixedPerDay)}/วัน</p>
              </div>
            </div>
            <div>
              <div className="h-3 overflow-hidden rounded-full bg-[#e8ede4]" role="img"
                aria-label={`ขายได้ ${number.format(platesPerDay)} จากจุดคุ้มทุน ${breakEven} จานต่อวัน`}>
                <div className={`h-full rounded-full ${platesPerDay >= breakEven ? "bg-emerald-700" : "bg-amber-500"}`}
                  style={{ width: `${Math.min(100, (platesPerDay / breakEven) * 100)}%` }} />
              </div>
              <p className="mt-2 text-sm text-slate-700">
                {platesPerDay >= breakEven
                  ? `เกินจุดคุ้มทุนวันละ ${number.format(platesPerDay - breakEven)} จาน ทุกจานที่เกินคือกำไรประมาณ ${baht.format(contribution)}`
                  : `ยังขาดอีกวันละ ${number.format(breakEven - platesPerDay)} จาน ถึงจะไม่ขาดทุน`}
              </p>
            </div>
            <p className="text-xs text-slate-500">ค่าใช้จ่ายคิดจากที่บันทึกไว้ใน {days} วันนี้ หารเฉลี่ยรายวัน ถ้าบางเดือนยังไม่ได้ลงค่าเช่า/ค่าแรง ตัวเลขจะต่ำกว่าจริง</p>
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

      {/* 3. Prep plan */}
      <Panel icon={CalendarCheck} title={prep ? `แผนเตรียมของ วัน${WEEKDAYS[weekday(prep.tomorrow)]}พรุ่งนี้` : "แผนเตรียมของพรุ่งนี้"}
        description="ประมาณจากยอดขายจริงย้อนหลัง 8 สัปดาห์ ใช้เตรียมวัตถุดิบไม่ให้ขาดและไม่ให้เหลือทิ้ง">
        {!prep ? (
          <Empty>โหลดข้อมูลแผนเตรียมของไม่สำเร็จ กรุณาลองใหม่</Empty>
        ) : prep.basis === "none" || prep.menus.length === 0 ? (
          <Empty>ยังไม่มียอดขายย้อนหลังให้คำนวณ เมื่อบันทึกยอดขายไปสักสัปดาห์ แผนนี้จะเริ่มแม่นขึ้น</Empty>
        ) : (
          <div className="space-y-4">
            <p className="text-sm text-slate-700">
              {thaiDay.format(new Date(`${prep.tomorrow}T00:00:00Z`))} ·{" "}
              {prep.basis === "weekday"
                ? `เฉลี่ยจากวัน${WEEKDAYS[weekday(prep.tomorrow)]}ที่มีขาย ${prep.days} วัน`
                : `ยังมีข้อมูลวัน${WEEKDAYS[weekday(prep.tomorrow)]}ไม่พอ จึงเฉลี่ยจากทุกวันที่มีขาย ${prep.days} วัน`}
            </p>
            <div className="grid gap-4 lg:grid-cols-2">
              <div>
                <h3 className="mb-2 font-semibold text-emerald-950">เมนูที่ควรเตรียม</h3>
                <table className="w-full text-sm">
                  <thead className="bg-[#f7f8f0] text-slate-700">
                    <tr>
                      <th scope="col" className="px-3 py-2 text-left">เมนู</th>
                      <th scope="col" className="px-3 py-2 text-right">เตรียม</th>
                      <th scope="col" className="px-3 py-2 text-right">มากสุดที่เคยขาย</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[#edf1e9]">
                    {prep.menus.map((m) => (
                      <tr key={m.recipeId}>
                        <th scope="row" className="px-3 py-2 text-left font-medium text-slate-900">{m.name}</th>
                        <td className="px-3 py-2 text-right font-semibold tabular-nums">{m.plan} จาน</td>
                        <td className="px-3 py-2 text-right tabular-nums text-slate-600">{m.most}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              <div>
                <h3 className="mb-2 font-semibold text-emerald-950">วัตถุดิบที่ต้องใช้ (รวมสูตรย่อย บรรจุภัณฑ์ และ % yield)</h3>
                {prep.ingredients.length === 0 ? (
                  <Empty>คำนวณวัตถุดิบไม่ได้ ตรวจว่าสูตรมีรายการวัตถุดิบครบ</Empty>
                ) : (
                  <table className="w-full text-sm">
                    <thead className="bg-[#f7f8f0] text-slate-700">
                      <tr>
                        <th scope="col" className="px-3 py-2 text-left">วัตถุดิบ</th>
                        <th scope="col" className="px-3 py-2 text-right">ต้องใช้</th>
                        <th scope="col" className="px-3 py-2 text-right">มีในคลัง</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-[#edf1e9]">
                      {prep.ingredients.map((i) => {
                        const short = i.qty > i.have;
                        return (
                          <tr key={i.id} className={short ? "bg-[#fbf4e4]" : undefined}>
                            <th scope="row" className="px-3 py-2 text-left font-medium text-slate-900">
                              {i.name}
                              {short && <span className="block text-xs font-semibold text-amber-900">ต้องซื้อเพิ่ม {qtyFormat.format(i.qty - i.have)} {i.unit}</span>}
                            </th>
                            <td className="px-3 py-2 text-right tabular-nums">{qtyFormat.format(i.qty)} {i.unit}</td>
                            <td className="px-3 py-2 text-right tabular-nums text-slate-600">{qtyFormat.format(i.have)} {i.unit}</td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                )}
                {prep.partial && <p className="mt-2 text-xs text-amber-800">บางเมนูคำนวณวัตถุดิบไม่ได้ หรือมีเกิน {MAX_PREP_MENUS} เมนู ตัวเลขวัตถุดิบอาจต่ำกว่าจริง</p>}
              </div>
            </div>
            <p className="text-xs text-slate-500">
              เป็นค่าประมาณเฉลี่ย ถ้ามีโปรโมชันหรือวันหยุดยาว ควรเผื่อเพิ่ม · คลังนับเฉพาะล็อตที่ยังไม่หมดอายุ
            </p>
          </div>
        )}
      </Panel>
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
        <Suspense fallback={<p role="status" className="text-sm text-slate-600">กำลังวิเคราะห์…</p>}>
          <InsightsContent searchParams={searchParams} />
        </Suspense>
      </div>
    </main>
  );
}
