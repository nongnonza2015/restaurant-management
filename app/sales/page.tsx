"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import type { FormEvent } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { Minus, Plus } from "lucide-react";
import { createClient } from "@/lib/supabase/client";
import { ThaiDateInput } from "@/components/thai-date-input";
import {
  CHANNEL_LABELS,
  FINANCE_MIGRATION_HINT,
  SALES_CHANNELS,
  bangkokToday,
  isMissingFinanceTable,
  type SalesChannel,
} from "@/lib/finance";

type Menu = { recipe_id: string; recipe_name: string; selling_price: number | null; cost_per_serving: number | null };

type Summary = {
  id: string;
  channel: SalesChannel;
  sale_date: string;
  order_count: number;
  gross_amount: number;
  shop_discount: number;
  payout_amount: number | null;
  net_received: number;
  food_cost: number;
  note: string | null;
};

type Line = { quantity: string; price: string };

const baht = new Intl.NumberFormat("th-TH", { style: "currency", currency: "THB", maximumFractionDigits: 2 });
const thaiDate = new Intl.DateTimeFormat("th-TH", { weekday: "short", day: "numeric", month: "short", year: "2-digit", timeZone: "UTC" });

function describeRpcError(error: { code?: string; message: string }) {
  if (isMissingFinanceTable(error)) return FINANCE_MIGRATION_HINT;
  if (error.code === "42501") return "บันทึกยอดขายได้เฉพาะเจ้าของร้านและผู้จัดการ";
  if (/Invalid daily sales/i.test(error.message)) return "ข้อมูลไม่ถูกต้อง (วันที่ต้องไม่อยู่ในอนาคต และตัวเลขต้องไม่ติดลบ)";
  if (/Invalid sales item/i.test(error.message)) return "จำนวนจานต้องเป็นจำนวนเต็มบวก และราคาต้องไม่ติดลบ";
  return error.message;
}

export default function SalesPage() {
  const router = useRouter();
  const supabase = useMemo(() => createClient(), []);

  const [organizationId, setOrganizationId] = useState("");
  const [allowed, setAllowed] = useState(true);
  const [menus, setMenus] = useState<Menu[]>([]);
  const [gpByChannel, setGpByChannel] = useState<Record<string, number>>({});
  const [channelPrices, setChannelPrices] = useState<Record<string, number>>({});
  const [recent, setRecent] = useState<Summary[]>([]);

  const [saleDate, setSaleDate] = useState("");
  const [today, setToday] = useState("");
  const [channel, setChannel] = useState<SalesChannel>("lineman");
  const [lines, setLines] = useState<Record<string, Line>>({});
  const [orderCount, setOrderCount] = useState("");
  const [shopDiscount, setShopDiscount] = useState("");
  const [payout, setPayout] = useState("");
  const [note, setNote] = useState("");
  const [existing, setExisting] = useState<Summary | null>(null);

  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const [message, setMessage] = useState("");

  const defaultPrice = useCallback((ch: SalesChannel, menu: Menu) => {
    const own = channelPrices[`${ch}:${menu.recipe_id}`];
    if (own !== undefined) return own;
    return menu.selling_price === null ? null : Number(menu.selling_price);
  }, [channelPrices]);

  const loadRecent = useCallback(async (orgId: string) => {
    const { data, error: e } = await supabase.from("daily_sales_summaries")
      .select("id, channel, sale_date, order_count, gross_amount, shop_discount, payout_amount, net_received, food_cost, note")
      .eq("organization_id", orgId).order("sale_date", { ascending: false }).order("channel").limit(30);
    if (e) { setError(describeRpcError(e)); return; }
    setRecent((data ?? []) as Summary[]);
  }, [supabase]);

  // ---------- initial load ----------
  useEffect(() => {
    let cancelled = false;
    const now = bangkokToday();
    setToday(now);
    setSaleDate((d) => d || now);

    async function initialize() {
      const { data: { user } } = await supabase.auth.getUser();
      if (cancelled) return;
      if (!user) { router.replace("/auth/login"); return; }
      const { data: member } = await supabase
        .from("organization_members").select("organization_id, role").eq("user_id", user.id).limit(1).maybeSingle();
      if (cancelled) return;
      if (!member || (member.role !== "owner" && member.role !== "manager")) {
        setAllowed(false); setLoading(false); return;
      }
      const orgId = member.organization_id as string;
      setOrganizationId(orgId);

      const [menuResult, settingsResult, priceResult] = await Promise.all([
        supabase.rpc("get_recipe_profit_report", { p_organization_id: orgId, p_service_mode: "takeaway" }),
        supabase.from("sales_channel_settings").select("channel, gp_percent").eq("organization_id", orgId),
        supabase.from("channel_menu_prices").select("channel, recipe_id, price").eq("organization_id", orgId),
      ]);
      if (cancelled) return;
      if (isMissingFinanceTable(settingsResult.error) || isMissingFinanceTable(priceResult.error)) {
        setError(FINANCE_MIGRATION_HINT);
      } else if (menuResult.error) {
        setError(menuResult.error.message);
      }
      setMenus((menuResult.data ?? []) as Menu[]);
      setGpByChannel(Object.fromEntries(
        ((settingsResult.data ?? []) as { channel: string; gp_percent: number }[]).map((r) => [r.channel, Number(r.gp_percent)])
      ));
      setChannelPrices(Object.fromEntries(
        ((priceResult.data ?? []) as { channel: string; recipe_id: string; price: number }[])
          .map((r) => [`${r.channel}:${r.recipe_id}`, Number(r.price)])
      ));
      await loadRecent(orgId);
      if (!cancelled) setLoading(false);
    }

    initialize();
    return () => { cancelled = true; };
  }, [supabase, router, loadRecent]);

  // ---------- load the chosen day/app ----------
  useEffect(() => {
    if (!organizationId || !saleDate || loading) return;
    let cancelled = false;

    async function loadDay() {
      setMessage("");
      const { data: summary, error: e } = await supabase.from("daily_sales_summaries")
        .select("id, channel, sale_date, order_count, gross_amount, shop_discount, payout_amount, net_received, food_cost, note")
        .eq("organization_id", organizationId).eq("channel", channel).eq("sale_date", saleDate).maybeSingle();
      if (cancelled) return;
      if (e) { setError(describeRpcError(e)); return; }

      const saved: Record<string, { quantity: number; unit_price: number }> = {};
      if (summary) {
        const { data: items } = await supabase.from("daily_sales_items")
          .select("recipe_id, quantity, unit_price").eq("organization_id", organizationId).eq("summary_id", summary.id);
        if (cancelled) return;
        for (const i of (items ?? []) as { recipe_id: string; quantity: number; unit_price: number }[]) saved[i.recipe_id] = i;
      }

      const next: Record<string, Line> = {};
      for (const menu of menus) {
        const s = saved[menu.recipe_id];
        const price = s ? Number(s.unit_price) : defaultPrice(channel, menu);
        next[menu.recipe_id] = { quantity: s ? String(s.quantity) : "", price: price === null ? "" : String(price) };
      }
      setLines(next);
      setExisting((summary as Summary | null) ?? null);
      setOrderCount(summary ? String(summary.order_count) : "");
      setShopDiscount(summary && Number(summary.shop_discount) > 0 ? String(Number(summary.shop_discount)) : "");
      setPayout(summary?.payout_amount !== null && summary?.payout_amount !== undefined ? String(Number(summary.payout_amount)) : "");
      setNote(summary?.note ?? "");
    }

    loadDay();
    return () => { cancelled = true; };
  }, [organizationId, saleDate, channel, menus, loading, supabase, defaultPrice]);

  // ---------- live totals ----------
  const totals = useMemo(() => {
    let gross = 0, food = 0, plates = 0, missing = false;
    for (const menu of menus) {
      const line = lines[menu.recipe_id];
      const qty = Number(line?.quantity) || 0;
      if (qty <= 0) continue;
      plates += qty;
      gross += qty * (Number(line.price) || 0);
      if (menu.cost_per_serving === null) missing = true;
      food += qty * (Number(menu.cost_per_serving) || 0);
    }
    const gpRate = (gpByChannel[channel] ?? 0) / 100;
    const discount = Number(shopDiscount) || 0;
    const net = payout !== "" ? Number(payout) || 0 : gross - discount - gross * gpRate;
    const fees = gross - discount - net;
    return { gross, food, plates, missing, discount, net, fees, profit: net - food };
  }, [menus, lines, gpByChannel, channel, shopDiscount, payout]);

  function setQty(recipeId: string, value: string) {
    setLines((l) => ({ ...l, [recipeId]: { ...l[recipeId], quantity: value } }));
  }

  function bump(recipeId: string, delta: number) {
    const current = Number(lines[recipeId]?.quantity) || 0;
    setQty(recipeId, String(Math.max(0, current + delta) || ""));
  }

  async function handleSave(event: FormEvent) {
    event.preventDefault();
    setError(""); setMessage("");

    const items = [];
    for (const menu of menus) {
      const line = lines[menu.recipe_id];
      const qty = Number(line?.quantity) || 0;
      if (qty <= 0) continue;
      if (!Number.isInteger(qty)) { setError(`จำนวนของ ${menu.recipe_name} ต้องเป็นจำนวนเต็ม`); return; }
      const price = Number(line.price);
      if (line.price === "" || !(price >= 0)) { setError(`กรุณาใส่ราคาของ ${menu.recipe_name}`); return; }
      items.push({ recipe_id: menu.recipe_id, quantity: qty, unit_price: price });
    }

    setSaving(true);
    const { data, error: e } = await supabase.rpc("save_daily_sales", {
      p_organization_id: organizationId,
      p_channel: channel,
      p_sale_date: saleDate,
      p_order_count: Math.max(0, Math.round(Number(orderCount) || 0)),
      p_shop_discount: Number(shopDiscount) || 0,
      p_payout_amount: payout === "" ? null : Number(payout),
      p_note: note.trim() || null,
      p_items: items,
    });
    setSaving(false);
    if (e) { setError(describeRpcError(e)); return; }

    await loadRecent(organizationId);
    const cleared = (data as { cleared?: boolean } | null)?.cleared;
    setExisting(cleared ? null : ({ id: "saved" } as Summary));
    setMessage(cleared
      ? "ลบยอดขายของวันนี้ออกแล้ว"
      : `บันทึกยอดขาย ${CHANNEL_LABELS[channel]} วันที่ ${thaiDate.format(new Date(`${saleDate}T00:00:00Z`))} แล้ว`);
  }

  const input = "w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm tabular-nums";
  const gpMissing = gpByChannel[channel] === undefined || gpByChannel[channel] === 0;

  return (
    <main className="lablarr-workspace min-h-screen p-4 md:p-8">
      <div className="mx-auto max-w-6xl space-y-6">
        <header className="lablarr-hero rounded-3xl p-6 md:p-8">
          <h1 className="text-3xl font-bold">บันทึกยอดขายรายวัน</h1>
          <p className="mt-2 text-sm leading-relaxed text-emerald-50">
            ปิดร้านแล้วเปิดสรุปยอดในแอป LINE MAN / Grab แล้วกรอกจำนวนจานที่ขายได้ของแต่ละเมนู ·
            หน้านี้ไม่ได้ตัดสต็อก (ตัดสต็อกที่หน้าบันทึกการผลิต)
          </p>
        </header>

        {!allowed ? (
          <p className="rounded-lg bg-amber-50 p-4 text-sm text-amber-800">หน้านี้เปิดให้เจ้าของร้านและผู้จัดการ</p>
        ) : loading ? (
          <p role="status" className="text-sm text-slate-600">กำลังโหลด…</p>
        ) : (
          <>
            {error && <p role="alert" className="rounded-lg bg-red-50 p-3 text-sm text-red-700">{error}</p>}
            {message && <p role="status" className="rounded-lg bg-emerald-50 p-3 text-sm text-emerald-800">{message}</p>}

            <form onSubmit={handleSave} className="space-y-6">
              <section className="flex flex-wrap items-end gap-4 rounded-xl border border-slate-200 bg-white p-5 shadow-sm">
                <fieldset>
                  <legend className="mb-1.5 text-sm font-medium text-slate-700">วันที่ขาย</legend>
                  <ThaiDateInput label="วันที่ขาย" value={saleDate} onChange={setSaleDate} required yearsForward={0} showToday />
                </fieldset>
                <div role="group" aria-label="เลือกแอป" className="flex gap-2">
                  {SALES_CHANNELS.map((ch) => (
                    <button
                      key={ch}
                      type="button"
                      onClick={() => setChannel(ch)}
                      aria-pressed={ch === channel}
                      className={`rounded-lg border px-5 py-2.5 text-sm font-semibold ${ch === channel
                        ? "border-emerald-600 bg-emerald-600 text-white"
                        : "border-slate-300 bg-white text-slate-700 hover:bg-slate-50"}`}
                    >
                      {CHANNEL_LABELS[ch]}
                    </button>
                  ))}
                </div>
                {existing && <span className="rounded-full bg-blue-50 px-3 py-1 text-xs font-medium text-blue-800">มีข้อมูลวันนี้แล้ว — แก้ไขแล้วกดบันทึกเพื่อแทนที่</span>}
                {saleDate && today && saleDate > today && <span className="text-sm text-red-700">วันที่อยู่ในอนาคต</span>}
              </section>

              {gpMissing && (
                <p className="rounded-lg bg-amber-50 p-3 text-sm text-amber-800">
                  ยังไม่ได้ตั้ง GP ของ {CHANNEL_LABELS[channel]} — <Link href="/sales-channels" className="font-semibold underline">ตั้งค่าที่นี่</Link>{" "}
                  (หรือกรอก &quot;ยอดที่แอปโอนให้จริง&quot; ด้านล่าง)
                </p>
              )}

              <section className="space-y-3 rounded-xl border border-slate-200 bg-white p-5 shadow-sm">
                <h2 className="text-lg font-semibold text-slate-900">จำนวนที่ขายได้</h2>
                {menus.length === 0 ? (
                  <p className="text-sm text-slate-600">ยังไม่มีเมนูที่เปิดขาย (เพิ่มได้ที่หน้าสูตรอาหาร)</p>
                ) : (
                  <ul className="divide-y divide-slate-100">
                    {menus.map((menu) => {
                      const line = lines[menu.recipe_id] ?? { quantity: "", price: "" };
                      const qty = Number(line.quantity) || 0;
                      return (
                        <li key={menu.recipe_id} className="grid items-center gap-3 py-3 sm:grid-cols-[minmax(0,1fr)_auto_140px_120px]">
                          <span className="font-medium text-slate-900">{menu.recipe_name}</span>
                          <div className="flex items-center gap-1">
                            <button type="button" onClick={() => bump(menu.recipe_id, -1)} aria-label={`ลด ${menu.recipe_name}`}
                              className="rounded-md border border-slate-300 p-2 hover:bg-slate-50"><Minus className="h-4 w-4" /></button>
                            <input
                              className={`${input} w-20 text-center text-base`}
                              type="number" inputMode="numeric" min="0" step="1"
                              aria-label={`จำนวน ${menu.recipe_name}`}
                              value={line.quantity}
                              onChange={(e) => setQty(menu.recipe_id, e.target.value)}
                              placeholder="0"
                            />
                            <button type="button" onClick={() => bump(menu.recipe_id, 1)} aria-label={`เพิ่ม ${menu.recipe_name}`}
                              className="rounded-md border border-slate-300 p-2 hover:bg-slate-50"><Plus className="h-4 w-4" /></button>
                          </div>
                          <label className="flex items-center gap-1 text-sm text-slate-600">
                            ราคา
                            <input
                              className={input}
                              type="number" inputMode="decimal" min="0" step="0.01"
                              aria-label={`ราคา ${menu.recipe_name}`}
                              value={line.price}
                              onChange={(e) => setLines((l) => ({ ...l, [menu.recipe_id]: { ...line, price: e.target.value } }))}
                            />
                          </label>
                          <span className="text-right tabular-nums text-slate-700">
                            {qty > 0 ? baht.format(qty * (Number(line.price) || 0)) : "—"}
                          </span>
                        </li>
                      );
                    })}
                  </ul>
                )}
              </section>

              <section className="grid gap-4 rounded-xl border border-slate-200 bg-white p-5 shadow-sm md:grid-cols-4">
                <label className="text-sm font-medium text-slate-700">
                  จำนวนออเดอร์
                  <input className={`${input} mt-1`} type="number" inputMode="numeric" min="0" step="1"
                    value={orderCount} onChange={(e) => setOrderCount(e.target.value)} placeholder="0" />
                </label>
                <label className="text-sm font-medium text-slate-700">
                  ส่วนลดที่ร้านออกเอง (บาท)
                  <input className={`${input} mt-1`} type="number" inputMode="decimal" min="0" step="0.01"
                    value={shopDiscount} onChange={(e) => setShopDiscount(e.target.value)} placeholder="0" />
                </label>
                <label className="text-sm font-medium text-slate-700">
                  ยอดที่แอปโอนให้จริง (ถ้ารู้)
                  <input className={`${input} mt-1`} type="number" inputMode="decimal" min="0" step="0.01"
                    value={payout} onChange={(e) => setPayout(e.target.value)} placeholder="เว้นว่าง = คำนวณจาก GP" />
                </label>
                <label className="text-sm font-medium text-slate-700">
                  หมายเหตุ
                  <input className={`${input} mt-1`} value={note} onChange={(e) => setNote(e.target.value)} maxLength={500}
                    placeholder="เช่น ฝนตก, มีโปรลด 20%" />
                </label>
              </section>

              {/* Live summary */}
              <section className="grid gap-3 rounded-xl border border-emerald-200 bg-emerald-50 p-5 sm:grid-cols-3 lg:grid-cols-6">
                {[
                  { label: "ยอดขาย", value: baht.format(totals.gross), sub: `${totals.plates} จาน` },
                  { label: "ส่วนลดร้าน", value: totals.discount ? `−${baht.format(totals.discount)}` : "—" },
                  { label: payout !== "" ? "ค่าธรรมเนียมแอป" : `GP ${gpByChannel[channel] ?? 0}%`, value: `−${baht.format(totals.fees)}` },
                  { label: "ร้านได้จริง", value: baht.format(totals.net), strong: true },
                  { label: "ต้นทุนอาหาร", value: `−${baht.format(totals.food)}`, sub: totals.missing ? "บางเมนูต้นทุนไม่ครบ" : undefined },
                  { label: "กำไรขั้นต้น", value: baht.format(totals.profit), strong: true, bad: totals.profit < 0 },
                ].map((t) => (
                  <div key={t.label}>
                    <p className="text-xs text-emerald-900">{t.label}</p>
                    <p className={`tabular-nums ${t.strong ? "text-xl font-bold" : "text-lg font-semibold"} ${t.bad ? "text-red-700" : "text-slate-900"}`}>{t.value}</p>
                    {t.sub && <p className="text-xs text-slate-600">{t.sub}</p>}
                  </div>
                ))}
              </section>

              <button type="submit" disabled={saving || !saleDate || (Boolean(today) && saleDate > today)}
                className="w-full rounded-lg bg-emerald-700 px-5 py-3 text-base font-semibold text-white hover:bg-emerald-800 disabled:opacity-50 sm:w-auto">
                {saving ? "กำลังบันทึก…" : `บันทึกยอดขาย ${CHANNEL_LABELS[channel]}`}
              </button>
            </form>

            <section className="space-y-3 rounded-xl border border-slate-200 bg-white p-5 shadow-sm">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h2 className="text-lg font-semibold text-slate-900">ยอดขายล่าสุด</h2>
                <Link href="/finance" className="text-sm font-medium text-emerald-700 underline">ดูบัญชีและกราฟทั้งหมด →</Link>
              </div>
              {recent.length === 0 ? (
                <p className="text-sm text-slate-600">ยังไม่มียอดขายที่บันทึก</p>
              ) : (
                <div className="overflow-x-auto">
                  <table className="w-full min-w-[640px] text-sm">
                    <thead className="bg-slate-50 text-slate-700">
                      <tr>
                        <th scope="col" className="px-3 py-2 text-left">วันที่</th>
                        <th scope="col" className="px-3 py-2 text-left">แอป</th>
                        <th scope="col" className="px-3 py-2 text-right">ออเดอร์</th>
                        <th scope="col" className="px-3 py-2 text-right">ยอดขาย</th>
                        <th scope="col" className="px-3 py-2 text-right">ได้จริง</th>
                        <th scope="col" className="px-3 py-2 text-right">กำไรขั้นต้น</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100 tabular-nums">
                      {recent.map((r) => {
                        const profit = Number(r.net_received) - Number(r.food_cost);
                        return (
                          <tr key={r.id} className="cursor-pointer hover:bg-slate-50"
                            onClick={() => { setSaleDate(r.sale_date); setChannel(r.channel); window.scrollTo({ top: 0, behavior: "smooth" }); }}>
                            <td className="px-3 py-2">{thaiDate.format(new Date(`${r.sale_date}T00:00:00Z`))}</td>
                            <td className="px-3 py-2">{CHANNEL_LABELS[r.channel]}</td>
                            <td className="px-3 py-2 text-right">{r.order_count}</td>
                            <td className="px-3 py-2 text-right">{baht.format(Number(r.gross_amount))}</td>
                            <td className="px-3 py-2 text-right">{baht.format(Number(r.net_received))}</td>
                            <td className={`px-3 py-2 text-right font-semibold ${profit < 0 ? "text-red-700" : "text-emerald-700"}`}>{baht.format(profit)}</td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                  <p className="mt-2 text-xs text-slate-500">กดที่แถวเพื่อเปิดแก้ไข</p>
                </div>
              )}
            </section>
          </>
        )}
      </div>
    </main>
  );
}
