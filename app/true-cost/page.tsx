"use client";

import { useCallback, useEffect, useEffectEvent, useMemo, useState } from "react";
import type { FormEvent } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { Calculator, Gauge, ListPlus, Utensils } from "lucide-react";
import { Empty, Panel } from "@/components/panel";
import { LoadingPanel } from "@/components/skeleton";
import {
  bangkokToday, CHANNEL_LABELS, isMissingFeature, SALES_CHANNELS, TRUE_COST_MIGRATION_HINT, WALK_IN_CHANNEL,
  type SalesChannel,
} from "@/lib/finance";
import { addDays, baht, bahtWhole, daysBetween, plainNumber } from "@/lib/format";
import { createClient } from "@/lib/supabase/client";
import {
  ASSUMED_VOLUME, BASIS_LABELS, boxesToCover, breakEvenPrice, EXTRAS_CATEGORY, measuredVolume, monthlyBills, netPrice, spend,
  trueCost, type Volume,
} from "@/lib/true-cost";
import { hasUnsaved } from "@/lib/unsaved";
import { CostItems, type Item } from "./cost-items";

type MenuRow = {
  recipe_id: string; recipe_name: string; selling_price: number | null; cost_per_serving: number | null;
  packaging_cost: number | null; has_packaging: boolean; has_estimated_cost: boolean;
};
type Menu = MenuRow & { isExtra: boolean; code: string };
type Settings = { boxes_per_month: string; boxes_per_order: string; waste_percent: string };
type Sales = { volume: ReturnType<typeof measuredVolume>; bills: number };
type FinanceReport = {
  totals: { order_count: number };
  menus: { recipe_name: string; quantity: number }[];
  daily_sales: { label: string }[]; // oldest first
  expenses_by_category: { label: string; value: number }[];
};

/** Bills in these categories are what the monthly items try to predict. Bags and ink are counted per order here. */
const COMPARED_CATEGORIES = ["utilities", "gas", "supplies"];
const VOLUMES = [300, 600, 1200];
const BASIS_ORDER = Object.keys(BASIS_LABELS);
const ITEM_COLUMNS = "id, description, basis, price, pack_qty, qty_used, skip_if_packaged, is_estimate, is_active, note";

const input = "mt-1 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm";
const average = (values: number[]) => values.reduce((sum, value) => sum + value, 0) / (values.length || 1);

function describeError(error: { code?: string; message: string }) {
  if (isMissingFeature(error)) return TRUE_COST_MIGRATION_HINT;
  if (error.code === "42501") return "หน้านี้แก้ได้เฉพาะเจ้าของร้านและผู้จัดการ";
  if (error.code === "23505") return "มีรายการชื่อนี้แล้ว กรุณาใช้ชื่ออื่น หรือแก้รายการเดิม";
  if (error.code === "23514") return "ตัวเลขไม่ถูกต้อง กรุณาตรวจราคาและจำนวนอีกครั้ง";
  return error.message;
}

const NO_SETTINGS: Settings = { boxes_per_month: "", boxes_per_order: "", waste_percent: String(ASSUMED_VOLUME.wastePercent) };

export default function TrueCostPage() {
  const router = useRouter();
  const supabase = useMemo(() => createClient(), []);

  const [organizationId, setOrganizationId] = useState("");
  const [status, setStatus] = useState<"loading" | "ready" | "denied" | "needs-sql" | "failed">("loading");
  const [menus, setMenus] = useState<Menu[]>([]);
  const [prices, setPrices] = useState<Record<string, number>>({}); // key `${channel}:${recipeId}`
  const [gp, setGp] = useState<Partial<Record<SalesChannel, number>>>({});
  const [items, setItems] = useState<Item[]>([]);
  const [settings, setSettings] = useState<Settings>(NO_SETTINGS);
  const [savedSettings, setSavedSettings] = useState<Settings>(NO_SETTINGS);
  const [sales, setSales] = useState<Sales>({ volume: null, bills: 0 });
  const [channel, setChannel] = useState<SalesChannel>(WALK_IN_CHANNEL);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const [message, setMessage] = useState("");

  const readItems = useCallback(async (org: string) => {
    const { data, error: failed } = await supabase.from("true_cost_items").select(ITEM_COLUMNS).eq("organization_id", org).order("id");
    const rows = (data ?? []).map((row) => ({
      ...row, price: Number(row.price), pack_qty: Number(row.pack_qty), qty_used: Number(row.qty_used),
    })) as Item[];
    // What every box needs first, monthly bills last, the biggest amount on top of each group.
    rows.sort((a, b) => BASIS_ORDER.indexOf(a.basis) - BASIS_ORDER.indexOf(b.basis) || spend(b) - spend(a));
    return { error: failed, rows };
  }, [supabase]);

  // The settings are read again whenever the page is shown again; what is typed and not saved must survive that.
  const holdsUnsaved = useEffectEvent(() => hasUnsaved(settings, savedSettings));

  useEffect(() => {
    let cancelled = false;

    async function load() {
      const { data: { user } } = await supabase.auth.getUser();
      if (cancelled) return;
      if (!user) { router.replace("/auth/login"); return; }
      const { data: member } = await supabase
        .from("organization_members").select("organization_id, role").eq("user_id", user.id).limit(1).maybeSingle();
      if (cancelled) return;
      if (!member || (member.role !== "owner" && member.role !== "manager")) { setStatus("denied"); return; }
      const org = member.organization_id as string;
      setOrganizationId(org);

      const today = bangkokToday();
      const [itemResult, report, recipes, priceRows, channels, setting, finance] = await Promise.all([
        readItems(org),
        supabase.rpc("get_recipe_profit_report", { p_organization_id: org, p_service_mode: "takeaway" }),
        supabase.from("menu_recipes").select("id, name, category, recipe_code").eq("organization_id", org).eq("yield_unit_code", "serving"),
        supabase.from("channel_menu_prices").select("channel, recipe_id, price").eq("organization_id", org),
        supabase.from("sales_channel_settings").select("channel, gp_percent").eq("organization_id", org),
        supabase.from("true_cost_settings").select("boxes_per_month, boxes_per_order, waste_percent").eq("organization_id", org).maybeSingle(),
        supabase.rpc("get_finance_report", { p_organization_id: org, p_start_date: addDays(today, -30), p_end_date: addDays(today, -1) }),
      ]);
      if (cancelled) return;
      if (isMissingFeature(itemResult.error)) { setStatus("needs-sql"); return; }
      const failed = itemResult.error ?? report.error ?? recipes.error ?? priceRows.error ?? channels.error ?? setting.error;
      if (failed) { setError(describeError(failed)); setStatus("failed"); return; }

      const recipeById = new Map((recipes.data ?? []).map((row) => [row.id as string, row]));
      setItems(itemResult.rows);
      setMenus((report.data as MenuRow[]).map((row) => {
        const recipe = recipeById.get(row.recipe_id);
        return { ...row, isExtra: recipe?.category === EXTRAS_CATEGORY, code: String(recipe?.recipe_code ?? row.recipe_name) };
      }).sort((a, b) => Number(a.isExtra) - Number(b.isExtra) || a.code.localeCompare(b.code, "th")));
      setPrices(Object.fromEntries((priceRows.data ?? []).map((row) => [`${row.channel}:${row.recipe_id}`, Number(row.price)])));
      setGp(Object.fromEntries((channels.data ?? []).map((row) => [row.channel, Number(row.gp_percent)])));
      if (setting.data && !holdsUnsaved()) {
        const { boxes_per_month: month, boxes_per_order: order, waste_percent: waste } = setting.data;
        const next: Settings = {
          boxes_per_month: month === null ? "" : String(month),
          boxes_per_order: order === null ? "" : String(Number(order)),
          waste_percent: String(Number(waste)),
        };
        setSettings(next);
        setSavedSettings(next);
      }
      // Sales only refine the averages, so the page still works when they cannot be read.
      const sold = finance.error ? null : finance.data as FinanceReport;
      if (sold) {
        const extraNames = new Set((recipes.data ?? []).filter((row) => row.category === EXTRAS_CATEGORY).map((row) => row.name));
        const boxes = sold.menus.filter((row) => !extraNames.has(row.recipe_name)).reduce((sum, row) => sum + Number(row.quantity), 0);
        setSales({
          volume: measuredVolume(boxes, Number(sold.totals.order_count), sold.daily_sales.length ? daysBetween(sold.daily_sales[0].label, today) : 0),
          bills: sold.expenses_by_category.filter((row) => COMPARED_CATEGORIES.includes(row.label))
            .reduce((sum, row) => sum + Number(row.value), 0),
        });
      }
      setStatus("ready");
    }

    void load();
    return () => { cancelled = true; };
  }, [supabase, router, readItems]);

  /** Runs one change, then shows what the database really holds. */
  async function change(action: PromiseLike<{ error: { code?: string; message: string } | null }>, done: string) {
    setError(""); setMessage(""); setSaving(true);
    const { error: failed } = await action;
    const reloaded = failed ? null : await readItems(organizationId);
    setSaving(false);
    if (failed) { setError(describeError(failed)); return false; }
    if (reloaded && !reloaded.error) setItems(reloaded.rows);
    setMessage(done);
    return true;
  }

  async function saveSettings(event: FormEvent) {
    event.preventDefault();
    const saved = await change(supabase.from("true_cost_settings").upsert({
      organization_id: organizationId,
      boxes_per_month: settings.boxes_per_month === "" ? null : Number(settings.boxes_per_month),
      boxes_per_order: settings.boxes_per_order === "" ? null : Number(settings.boxes_per_order),
      waste_percent: Number(settings.waste_percent),
      updated_at: new Date().toISOString(),
    }, { onConflict: "organization_id" }), "บันทึกการตั้งค่าแล้ว");
    if (saved) setSavedSettings(settings);
  }

  // ---------- figures ----------
  const typedMonth = Number(settings.boxes_per_month);
  const typedOrder = Number(settings.boxes_per_order);
  const volume: Volume = {
    boxesPerMonth: typedMonth >= 1 ? typedMonth : sales.volume?.boxesPerMonth ?? ASSUMED_VOLUME.boxesPerMonth,
    boxesPerOrder: typedOrder >= 1 ? typedOrder : sales.volume?.boxesPerOrder ?? ASSUMED_VOLUME.boxesPerOrder,
    wastePercent: Math.min(100, Math.max(0, Number(settings.waste_percent) || 0)),
  };
  const volumeSource = typedMonth >= 1 ? "ตามที่ตั้งไว้ด้านล่าง"
    : sales.volume ? "จากยอดขาย 30 วันล่าสุด (ถ้าเพิ่งเปิดขาย คิดเทียบเป็นทั้งเดือน)" : "ค่าตั้งต้น เพราะ 30 วันล่าสุดขายยังไม่ถึง 30 กล่อง หรือเพิ่งขายไม่ถึง 7 วัน";
  const gpPercent = gp[channel] ?? 0;

  function rowsAt(at: Volume) {
    return menus.flatMap((menu) => {
      if (menu.cost_per_serving === null) return [];
      const recipeCost = Number(menu.cost_per_serving);
      const cost = trueCost({ ...menu, cost_per_serving: recipeCost, packaging_cost: Number(menu.packaging_cost) }, items, at);
      const price = prices[`${channel}:${menu.recipe_id}`] ?? (menu.selling_price === null ? null : Number(menu.selling_price));
      const net = price === null ? null : netPrice(price, gpPercent);
      return [{ menu, recipeCost, cost, price, net, profit: net === null ? null : net - cost.total }];
    });
  }
  const rows = rowsAt(volume);
  const boxes = rows.filter((row) => !row.menu.isExtra);
  const profits = boxes.flatMap((row) => row.profit === null ? [] : [row.profit]);
  const averageCost = average(boxes.map((row) => row.cost.total));
  const bills = monthlyBills(items);
  // What a box leaves before the monthly bills: that is what pays them.
  const needed = profits.length === 0 ? null
    : boxesToCover(bills, average(boxes.flatMap((row) => row.profit === null ? [] : [row.profit + row.cost.monthly])));

  const parts: [string, number][] = [
    ["วัตถุดิบ", average(boxes.map((row) => row.cost.food))],
    ["กล่อง ช้อนส้อม ถ้วยน้ำจิ้ม", average(boxes.map((row) => row.cost.packaging))],
    ["ถุงหิ้ว ตรายาง หมึก", average(boxes.map((row) => row.cost.supplies))],
    ["ค่าไฟ ค่าน้ำ แก๊ส ของใช้รายเดือน", average(boxes.map((row) => row.cost.monthly))],
    [`เผื่อของเสีย ${plainNumber.format(volume.wastePercent)}% ของวัตถุดิบ`, average(boxes.map((row) => row.cost.waste))],
  ];
  const tiles = [
    { label: "ต้นทุนแท้จริงเฉลี่ย", value: baht.format(averageCost), hint: "ต่อกล่อง รวมทุกอย่างที่ใส่ไว้ในหน้านี้" },
    {
      label: "กำไรเฉลี่ยที่เหลือจริง", value: profits.length > 0 ? baht.format(average(profits)) : "ยังไม่ตั้งราคา",
      hint: `ต่อกล่อง ขายผ่าน ${CHANNEL_LABELS[channel]} ยังไม่หักค่าแรงของคุณเอง`,
    },
    { label: "ค่าใช้จ่ายประจำเดือน", value: bahtWhole.format(bills), hint: "ค่าไฟ น้ำ แก๊ส และของใช้ที่จ่ายทุกเดือน" },
    {
      label: "ต้องขายอย่างน้อย", hint: "ต่อเดือน จึงจะคุ้มค่าใช้จ่ายประจำเดือน",
      value: bills === 0 ? "ยังไม่มีรายการ" : needed === null ? "คำนวณไม่ได้" : `${plainNumber.format(needed)} กล่อง`,
    },
  ];

  return (
    <main className="lablarr-workspace min-h-screen p-4 md:p-8">
      <div className="mx-auto max-w-7xl space-y-6">
        <header className="lablarr-hero rounded-3xl p-6 md:p-8">
          <div className="flex items-start gap-3 sm:gap-4">
            <span className="grid size-10 shrink-0 place-items-center rounded-xl border border-white/20 bg-white/10 sm:size-12">
              <Calculator className="size-5 sm:size-6" aria-hidden="true" />
            </span>
            <div>
              <h1 className="text-2xl font-bold tracking-tight sm:text-3xl">ต้นทุนแท้จริงต่อกล่อง</h1>
              <p className="mt-2 max-w-2xl text-sm leading-relaxed text-emerald-50">
                รวมของที่ไม่อยู่ในสูตรเข้าไปด้วย ทั้งถุงหิ้ว ตรายาง หมึก ค่าไฟ ค่าน้ำ แก๊ส ทิชชู่ และของจิปาถะ
                เฉลี่ยลงแต่ละกล่องให้เห็นกำไรที่เหลือจริง
              </p>
            </div>
          </div>
        </header>

        {status === "loading" && <LoadingPanel label="กำลังคำนวณต้นทุน…" rows={6} />}
        {status === "denied" && <p className="rounded-lg bg-amber-50 p-4 text-sm text-amber-800">หน้านี้เปิดให้เจ้าของร้านและผู้จัดการ</p>}
        {status === "needs-sql" && <p role="alert" className="rounded-lg bg-amber-50 p-4 text-sm text-amber-900">{TRUE_COST_MIGRATION_HINT}</p>}
        {error && <p role="alert" className="rounded-lg bg-red-50 p-3 text-sm text-red-700">{error}</p>}
        {message && <p role="status" className="rounded-lg bg-emerald-50 p-3 text-sm text-emerald-800">{message}</p>}

        {status === "ready" && (
          <>
            <div className="flex flex-wrap items-center gap-2" role="group" aria-label="ช่องทางขาย">
              <span className="text-sm text-slate-700">ดูกำไรเมื่อขายผ่าน</span>
              {SALES_CHANNELS.map((value) => (
                <button key={value} type="button" aria-pressed={channel === value} onClick={() => setChannel(value)}
                  className={`min-h-10 rounded-xl px-3 text-sm font-semibold ${channel === value ? "bg-emerald-800 text-white" : "border border-[#dce5d5] bg-[#fffefa] text-emerald-900 hover:bg-[#e8f2e6]"}`}>
                  {CHANNEL_LABELS[value]}
                </button>
              ))}
            </div>
            {channel !== WALK_IN_CHANNEL && gp[channel] === undefined && (
              <p className="rounded-lg bg-amber-50 p-3 text-sm text-amber-900">
                ยังไม่ได้ตั้ง GP ของ {CHANNEL_LABELS[channel]} กำไรด้านล่างจึงยังไม่หักค่าแอป ตั้งได้ที่{" "}
                <Link href="/sales-channels" className="underline">ตั้งค่า GP / ราคาในแอป</Link>
              </p>
            )}

            {boxes.length > 0 && (
              <dl className="grid grid-cols-2 gap-3 xl:grid-cols-4">
                {tiles.map((tile) => (
                  <div key={tile.label} className="lablarr-panel rounded-2xl p-4 sm:p-5">
                    <dt className="text-sm text-slate-600">{tile.label}</dt>
                    <dd className="mt-1 text-xl font-bold tabular-nums text-emerald-950 sm:text-2xl">{tile.value}</dd>
                    <dd className="mt-1 text-xs text-slate-600">{tile.hint}</dd>
                  </div>
                ))}
              </dl>
            )}

            <Panel icon={Utensils} title="ต้นทุนแท้จริงของแต่ละเมนู"
              description={`คิดที่ ${plainNumber.format(volume.boxesPerMonth)} กล่องต่อเดือน (${volumeSource}) และ ${plainNumber.format(volume.boxesPerOrder)} กล่องต่อออเดอร์`}>
              {menus.length === 0 ? (
                <Empty>
                  ยังไม่มีเมนูที่เปิดขาย เพิ่มทั้งชุดได้ที่ <Link href="/menu-set" className="font-semibold text-emerald-800 underline">ชุดเมนูพร้อมใช้</Link>{" "}
                  หรือสร้างเองที่ <Link href="/recipes" className="font-semibold text-emerald-800 underline">สูตรอาหาร</Link>
                </Empty>
              ) : (
                <div className="overflow-x-auto">
                  {/* On a phone the two less important columns are left out, so cost and profit show without scrolling. */}
                  <table className="w-full text-sm sm:min-w-[820px] [&_td]:px-1.5 [&_th]:px-1.5 sm:[&_td]:px-3 sm:[&_th]:px-3">
                    <thead className="bg-slate-50 text-slate-700">
                      <tr>
                        <th scope="col" className="py-2 text-left">เมนู</th>
                        <th scope="col" className="py-2 text-right">ราคาขาย</th>
                        <th scope="col" className="hidden py-2 text-right sm:table-cell">ต้นทุนตามสูตร</th>
                        <th scope="col" className="py-2 text-right">ต้นทุนแท้จริง</th>
                        <th scope="col" className="py-2 text-right">กำไรที่เหลือ</th>
                        <th scope="col" className="hidden py-2 text-right sm:table-cell">ไม่ควรขายต่ำกว่า</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {rows.map(({ menu, recipeCost, cost, price, net, profit }) => (
                        <tr key={menu.recipe_id}>
                          <th scope="row" className="py-3 text-left font-medium text-slate-900">
                            <Link href={`/recipes/${menu.recipe_id}`} className="hover:underline">{menu.recipe_name}</Link>
                            {menu.has_estimated_cost && <span className="block text-xs font-normal text-amber-800">มีราคาประเมิน</span>}
                            {menu.isExtra && <span className="block text-xs font-normal text-slate-600">ใส่ในกล่องเดิม คิดเฉพาะค่าอาหาร</span>}
                          </th>
                          <td className="py-3 text-right tabular-nums">
                            {price === null ? <span className="text-amber-800">ยังไม่ตั้ง</span> : baht.format(price)}
                            {net !== null && gpPercent > 0 && <span className="block text-xs text-slate-600">รับจริง {baht.format(net)}</span>}
                          </td>
                          <td className="hidden py-3 text-right tabular-nums sm:table-cell">{baht.format(recipeCost)}</td>
                          <td className="py-3 text-right tabular-nums">
                            <strong className="text-slate-900">{baht.format(cost.total)}</strong>
                            <span className="block text-xs text-slate-600">เพิ่มขึ้น {baht.format(cost.total - recipeCost)}</span>
                          </td>
                          <td className={`py-3 text-right font-semibold tabular-nums ${profit !== null && profit < 0 ? "text-red-700" : "text-emerald-800"}`}>
                            {profit === null ? "—" : baht.format(profit)}
                            {profit !== null && price !== null && price > 0 && (
                              <span className="block text-xs font-normal text-slate-600">{plainNumber.format(Math.round((profit / price) * 100))}%<span className="hidden sm:inline"> ของราคาขาย</span></span>
                            )}
                          </td>
                          <td className="hidden py-3 text-right tabular-nums sm:table-cell">
                            {gpPercent < 100 ? bahtWhole.format(Math.ceil(breakEvenPrice(cost.total, gpPercent))) : "—"}
                          </td>
                        </tr>
                      ))}
                      {menus.filter((menu) => menu.cost_per_serving === null).map((menu) => (
                        <tr key={menu.recipe_id}>
                          <th scope="row" className="py-3 text-left font-medium text-slate-900">{menu.recipe_name}</th>
                          <td colSpan={5} className="py-3 text-amber-800">
                            วัตถุดิบบางอย่างยังไม่มีราคา รับเข้าคลังหรือใส่ราคาประเมินที่หน้า{" "}
                            <Link href="/ingredients" className="underline">วัตถุดิบ</Link> ก่อน
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}

              {boxes.length > 0 && (
                <div className="grid gap-4 lg:grid-cols-2">
                  <div className="rounded-xl bg-[#f7f8f0] p-4 text-sm">
                    <h3 className="font-bold text-emerald-950">เฉลี่ย {baht.format(averageCost)} ต่อกล่อง มาจาก</h3>
                    <dl className="mt-2 space-y-1">
                      {parts.map(([label, value]) => (
                        <div key={label} className="flex justify-between gap-3">
                          <dt className="text-slate-700">{label}</dt>
                          <dd className="whitespace-nowrap tabular-nums text-slate-900">
                            {baht.format(value)}
                            <span className="inline-block w-11 text-right text-slate-600">{averageCost > 0 ? Math.round((value / averageCost) * 100) : 0}%</span>
                          </dd>
                        </div>
                      ))}
                    </dl>
                  </div>
                  <div className="rounded-xl bg-[#f7f8f0] p-4 text-sm">
                    <h3 className="font-bold text-emerald-950">ขายมากขึ้น ต้นทุนต่อกล่องลดลง</h3>
                    <table className="mt-2 w-full tabular-nums">
                      <thead className="text-slate-600">
                        <tr>
                          <th scope="col" className="py-1 text-left font-normal">กล่องต่อเดือน</th>
                          <th scope="col" className="py-1 text-right font-normal">ต้นทุนต่อกล่อง</th>
                          <th scope="col" className="py-1 text-right font-normal">กำไรทั้งเดือน</th>
                        </tr>
                      </thead>
                      <tbody>
                        {VOLUMES.map((boxesPerMonth) => {
                          const list = rowsAt({ ...volume, boxesPerMonth }).filter((row) => !row.menu.isExtra);
                          const earned = list.flatMap((row) => row.profit === null ? [] : [row.profit]);
                          return (
                            <tr key={boxesPerMonth}>
                              <th scope="row" className="py-1 text-left font-medium text-slate-900">{plainNumber.format(boxesPerMonth)}</th>
                              <td className="py-1 text-right">{baht.format(average(list.map((row) => row.cost.total)))}</td>
                              <td className="py-1 text-right font-semibold">{earned.length > 0 ? bahtWhole.format(average(earned) * boxesPerMonth) : "—"}</td>
                            </tr>
                          );
                        })}
                      </tbody>
                    </table>
                    <p className="mt-1 text-xs text-slate-600">สมมติว่าทุกเมนูขายได้เท่ากัน ยังไม่หักค่าแรงและค่าเช่า</p>
                  </div>
                </div>
              )}
            </Panel>

            <Panel icon={ListPlus} title="ของที่ไม่อยู่ในสูตร"
              description="รายการไหนหาราคาไม่ได้ ใส่ค่าประมาณไว้ก่อน แล้วกลับมาแก้เมื่อได้บิลจริง">
              <CostItems items={items} volume={volume} organizationId={organizationId} supabase={supabase} saving={saving} change={change} />
              <p className="text-sm text-slate-700">
                หน้านี้ใช้วางแผนเท่านั้น ไม่ได้ลงบัญชี เมื่อจ่ายบิลจริงให้จดที่{" "}
                <Link href="/expenses" className="font-semibold text-emerald-800 underline">รายจ่ายของร้าน</Link>
                {sales.bills > 0 && ` · 30 วันล่าสุดจดค่าน้ำไฟ แก๊ส และของใช้ไว้ ${baht.format(sales.bills)} เทียบกับค่าประจำเดือนที่ตั้งไว้ ${baht.format(bills)}`}
              </p>
            </Panel>

            <Panel icon={Gauge} title="ขายเดือนละกี่กล่อง"
              description="ใช้เฉลี่ยค่าใช้จ่ายรายเดือนลงแต่ละกล่อง เว้นว่างได้ ระบบจะใช้ยอดขาย 30 วันล่าสุดแทนเมื่อขายได้ตั้งแต่ 30 กล่องและขายมาแล้ว 7 วัน">
              <form onSubmit={saveSettings} className="grid items-end gap-3 sm:grid-cols-2 lg:grid-cols-4">
                <label className="text-sm font-medium text-slate-700">
                  กล่องต่อเดือน
                  <input className={input} type="number" inputMode="numeric" min="1" max="1000000" step="1" value={settings.boxes_per_month}
                    placeholder={plainNumber.format(sales.volume?.boxesPerMonth ?? ASSUMED_VOLUME.boxesPerMonth)}
                    onChange={(e) => setSettings({ ...settings, boxes_per_month: e.target.value })} />
                </label>
                <label className="text-sm font-medium text-slate-700">
                  กล่องต่อออเดอร์
                  <input className={input} type="number" inputMode="decimal" min="1" max="1000" step="0.01" value={settings.boxes_per_order}
                    placeholder={plainNumber.format(sales.volume?.boxesPerOrder ?? ASSUMED_VOLUME.boxesPerOrder)}
                    onChange={(e) => setSettings({ ...settings, boxes_per_order: e.target.value })} />
                </label>
                <label className="text-sm font-medium text-slate-700">
                  เผื่อของเสีย (% ของวัตถุดิบ)
                  <input className={input} type="number" inputMode="decimal" min="0" max="100" step="0.01" required value={settings.waste_percent}
                    onChange={(e) => setSettings({ ...settings, waste_percent: e.target.value })} />
                </label>
                <button type="submit" disabled={saving}
                  className="rounded-lg bg-emerald-700 px-5 py-2.5 text-sm font-semibold text-white hover:bg-emerald-800 disabled:opacity-50">
                  บันทึก
                </button>
              </form>
            </Panel>
          </>
        )}
      </div>
    </main>
  );
}
