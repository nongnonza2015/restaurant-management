"use client";

import { useEffect, useEffectEvent, useMemo, useState } from "react";
import type { FormEvent } from "react";
import { useRouter } from "next/navigation";
import { createClient } from "@/lib/supabase/client";
import {
  APP_CHANNELS,
  CHANNEL_LABELS,
  equalProfitPrices,
  FINANCE_MIGRATION_HINT,
  SALES_CHANNELS,
  isMissingFinanceTable,
  type SalesChannel,
  isAppChannel,
  WALK_IN_MIGRATION_HINT,
} from "@/lib/finance";
import { mergeUnsaved } from "@/lib/unsaved";
import { PromotionPrices } from "./promotion-prices";

type Menu = { recipe_id: string; recipe_name: string; selling_price: number | null; cost_per_serving: number | null; has_estimated_cost?: boolean };

type Settings = { gp: Record<SalesChannel, string>; prices: Record<string, string> };

const emptyGp = () => Object.fromEntries(SALES_CHANNELS.map((c) => [c, ""])) as Record<SalesChannel, string>;

const TARGET_FOOD_COST = 0.35; // food cost ≤ 35% of the money the app pays the shop

const shopLoadError = "โหลดข้อมูลร้านไม่สำเร็จ กรุณาตรวจอินเทอร์เน็ต แล้วเปิดหน้านี้อีกครั้ง";
const baht = new Intl.NumberFormat("th-TH", { style: "currency", currency: "THB", maximumFractionDigits: 2 });

export default function SalesChannelsPage() {
  const router = useRouter();
  const supabase = useMemo(() => createClient(), []);

  const [organizationId, setOrganizationId] = useState("");
  const [allowed, setAllowed] = useState(true);
  const [menus, setMenus] = useState<Menu[]>([]);
  const [gp, setGp] = useState<Record<SalesChannel, string>>(emptyGp);
  const [prices, setPrices] = useState<Record<string, string>>({}); // key `${channel}:${recipeId}`
  const [saved, setSaved] = useState<Settings | null>(null);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const [message, setMessage] = useState("");

  // The settings are read again whenever the page is shown again; what is typed and not saved must survive that.
  const showSettings = useEffectEvent((latest: Settings) => {
    const next = saved ? mergeUnsaved({ gp, prices }, saved, latest) : latest;
    setGp(next.gp);
    setPrices(next.prices);
    setSaved(latest);
  });

  useEffect(() => {
    let cancelled = false;

    async function initialize() {
      const { data: { user } } = await supabase.auth.getUser();
      if (cancelled) return;
      if (!user) { router.replace("/auth/login"); return; }

      const { data: member, error: memberError } = await supabase
        .from("organization_members").select("organization_id, role").eq("user_id", user.id).limit(1).maybeSingle();
      if (cancelled) return;
      if (memberError) { setError(shopLoadError); setLoading(false); return; } // not the same as having no access
      setError((current) => current === shopLoadError ? "" : current);
      if (!member || (member.role !== "owner" && member.role !== "manager")) {
        setAllowed(false);
        setLoading(false);
        return;
      }
      const orgId = member.organization_id as string;
      setOrganizationId(orgId);

      const [settingsResult, priceResult, menuResult] = await Promise.all([
        supabase.from("sales_channel_settings").select("channel, gp_percent").eq("organization_id", orgId),
        supabase.from("channel_menu_prices").select("channel, recipe_id, price").eq("organization_id", orgId),
        supabase.rpc("get_recipe_profit_report", { p_organization_id: orgId, p_service_mode: "takeaway" }),
      ]);
      if (cancelled) return;

      if (isMissingFinanceTable(settingsResult.error) || isMissingFinanceTable(priceResult.error)) {
        setError(FINANCE_MIGRATION_HINT);
      } else if (settingsResult.error || priceResult.error || menuResult.error) {
        setError((settingsResult.error ?? priceResult.error ?? menuResult.error)!.message);
      }

      const nextGp = emptyGp();
      for (const row of (settingsResult.data ?? []) as { channel: SalesChannel; gp_percent: number }[]) {
        nextGp[row.channel] = String(Number(row.gp_percent));
      }

      const nextPrices: Record<string, string> = {};
      for (const row of (priceResult.data ?? []) as { channel: string; recipe_id: string; price: number }[]) {
        nextPrices[`${row.channel}:${row.recipe_id}`] = String(Number(row.price));
      }
      // After a failed read the boxes keep what they had: saved while empty, they would wipe the GP and the prices.
      if (!settingsResult.error && !priceResult.error && !menuResult.error) {
        setMenus((menuResult.data ?? []) as Menu[]);
        showSettings({ gp: nextGp, prices: nextPrices });
      }
      setLoading(false);
    }

    initialize();
    return () => { cancelled = true; };
  }, [supabase, router]);

  function priceFor(channel: SalesChannel, menu: Menu) {
    const own = prices[`${channel}:${menu.recipe_id}`];
    if (own !== undefined && own !== "") return Number(own);
    return menu.selling_price === null ? null : Number(menu.selling_price);
  }

  /** Price per app at which this dish earns the same everywhere; only for apps that earn less now. */
  function matchingPrices(menu: Menu) {
    if (menu.cost_per_serving === null) return new Map<SalesChannel, number | null>();
    const found = equalProfitPrices(Number(menu.cost_per_serving), APP_CHANNELS.map((channel) => ({
      price: priceFor(channel, menu), gp: gp[channel] === "" ? null : Number(gp[channel]) / 100,
    })));
    return new Map<SalesChannel, number | null>(APP_CHANNELS.map((channel, index) => [channel, found[index]]));
  }

  async function handleSave(event: FormEvent) {
    event.preventDefault();
    if (!saved || saving) return;
    setError(""); setMessage("");

    for (const channel of SALES_CHANNELS) {
      const value = gp[channel] === "" ? 0 : Number(gp[channel]);
      if (!(value >= 0 && value <= 100)) {
        setError(`GP ของ ${CHANNEL_LABELS[channel]} ต้องอยู่ระหว่าง 0–100%`);
        return;
      }
    }

    const changes: { channel: SalesChannel; recipe_id: string; price: number | null }[] = [];
    for (const channel of SALES_CHANNELS) {
      for (const menu of menus) {
        const key = `${channel}:${menu.recipe_id}`;
        const raw = prices[key] ?? "";
        if (raw === (saved.prices[key] ?? "")) continue;
        if (raw === "") { changes.push({ channel, recipe_id: menu.recipe_id, price: null }); continue; }
        const price = Number(raw);
        if (!(price >= 0 && price <= 999999)) {
          setError(`ราคา ${menu.recipe_name} ใน ${CHANNEL_LABELS[channel]} ไม่ถูกต้อง`);
          return;
        }
        changes.push({ channel, recipe_id: menu.recipe_id, price: Math.round(price * 100) / 100 });
      }
    }

    setSaving(true);
    const { error: failed } = await supabase.rpc("save_sales_channel_settings", {
      p_organization_id: organizationId,
      p_settings: SALES_CHANNELS.filter((channel) => gp[channel] !== saved.gp[channel]).map((channel) => ({
        channel,
        gp_percent: gp[channel] === "" ? null : Number(gp[channel]),
      })),
      p_prices: changes,
    });
    setSaving(false);

    if (failed) {
      setError(
        isMissingFinanceTable(failed) ? "กรุณาติดตั้ง migration 202612090008_atomic_channel_settings.sql"
        : /Invalid sales channel/i.test(failed.message) ? WALK_IN_MIGRATION_HINT
        : failed.message,
      );
      return;
    }
    setSaved({ gp, prices });
    setMessage("บันทึกการตั้งค่าแล้ว");
  }

  const input = "w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm tabular-nums";

  return (
    <main className="lablarr-workspace min-h-screen p-4 md:p-8">
      <div className="mx-auto max-w-7xl space-y-6">
        <header className="lablarr-hero rounded-3xl p-6 md:p-8">
          <h1 className="text-3xl font-bold">ตั้งค่าช่องทางขาย (GP และราคา)</h1>
          <p className="mt-2 text-sm leading-relaxed text-emerald-50">
            ใส่ % ที่แอปหัก และราคาที่ตั้งในแต่ละช่องทาง ระบบจะคำนวณว่าแต่ละจานได้เงินจริงและกำไรเท่าไร ·
            ขายหน้าร้านไม่มี GP แอป (เว้นว่างได้)
          </p>
          {!loading && allowed && (
            <a href="#promotion-prices" className="mt-3 inline-flex text-sm font-semibold text-white underline underline-offset-4">
              ตั้งราคาโปรโมชัน
            </a>
          )}
        </header>

        {!allowed ? (
          <p className="rounded-lg bg-amber-50 p-4 text-sm text-amber-800">หน้านี้เปิดให้เจ้าของร้านและผู้จัดการ</p>
        ) : loading ? (
          <p role="status" className="text-sm text-slate-600">กำลังโหลด…</p>
        ) : (
          <form onSubmit={handleSave} className="space-y-6">
            {error && <p role="alert" className="rounded-lg bg-red-50 p-3 text-sm text-red-700">{error}</p>}
            {message && <p role="status" className="rounded-lg bg-emerald-50 p-3 text-sm text-emerald-800">{message}</p>}

            <section className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
              {SALES_CHANNELS.map((channel) => (
                <label key={channel} className="lablarr-panel rounded-2xl p-5">
                  <span className="block text-lg font-semibold text-slate-900">{CHANNEL_LABELS[channel]}</span>
                  {isAppChannel(channel) ? (
                    <span className="mt-1 block text-sm text-slate-600">
                      GP ที่แอปหัก (%) — รวม VAT ของค่า GP ด้วย เช่น 30% + VAT 7% ให้กรอก 32.1 ·
                      เว้นว่าง = ยังไม่ตั้ง (บันทึกยอดขายไม่ได้) · ไม่หัก GP จริง ๆ ให้กรอก <strong>0</strong>
                    </span>
                  ) : (
                    <span className="mt-1 block text-sm text-slate-600">
                      ค่าธรรมเนียมรับชำระ (%) เช่น บัตรเครดิต/QR — เว้นว่างได้ = ไม่มีค่าธรรมเนียม (เงินสดไม่ต้องกรอก)
                    </span>
                  )}
                  <div className="mt-2 flex items-center gap-2">
                    <input
                      className={`${input} max-w-32 text-lg`}
                      type="number" inputMode="decimal" min="0" max="100" step="0.01"
                      value={gp[channel]}
                      disabled={saving || !saved}
                      onChange={(e) => setGp((g) => ({ ...g, [channel]: e.target.value }))}
                      placeholder={isAppChannel(channel) ? "เช่น 32.1" : "ไม่มี"}
                    />
                    <span className="text-lg text-slate-700">%</span>
                  </div>
                  {gp[channel] !== "" && (
                    <span className="mt-2 block text-sm text-slate-600">
                      ขาย 100 บาท ร้านได้ประมาณ <strong>{baht.format(100 - Number(gp[channel]))}</strong>
                    </span>
                  )}
                </label>
              ))}
            </section>

            <section className="space-y-3 rounded-xl border border-slate-200 bg-white p-5 shadow-sm">
              <div>
                <h2 className="text-lg font-semibold text-slate-900">ราคาเมนูในแต่ละแอป</h2>
                <p className="text-sm text-slate-600">
                  เว้นว่าง = ใช้ราคาขายจากหน้าสูตร · ต้นทุนคิดแบบกลับบ้าน (รวมบรรจุภัณฑ์) ·
                  &quot;ราคาแนะนำ&quot; คือราคาที่ทำให้ต้นทุนอาหารไม่เกิน {TARGET_FOOD_COST * 100}% ของเงินที่ได้จริง ·
                  &quot;กำไรเท่ากันทุกแอป&quot; คือราคาที่ทำให้จานนี้เหลือกำไรเท่ากับแอปที่กำไรดีที่สุดตอนนี้ (คิดจากราคาปกติ ไม่ใช่ราคาโปร)
                </p>
              </div>
              {menus.length === 0 ? (
                <p className="text-sm text-slate-600">ยังไม่มีเมนูที่เปิดขาย (เพิ่มได้ที่หน้าสูตรอาหาร)</p>
              ) : (
                <div className="overflow-x-auto">
                  <table className="w-full min-w-[900px] text-sm">
                    <thead className="bg-slate-50 text-slate-700">
                      <tr>
                        <th scope="col" className="px-3 py-2 text-left">เมนู</th>
                        <th scope="col" className="px-3 py-2 text-right">ต้นทุน/จาน</th>
                        {SALES_CHANNELS.map((channel) => (
                          <th key={channel} scope="col" className="px-3 py-2 text-left">{CHANNEL_LABELS[channel]}</th>
                        ))}
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {menus.map((menu) => {
                        const equal = matchingPrices(menu);
                        return (
                        <tr key={menu.recipe_id}>
                          <th scope="row" className="px-3 py-3 text-left font-medium text-slate-900">{menu.recipe_name}</th>
                          <td className="px-3 py-3 text-right tabular-nums">
                            {menu.cost_per_serving === null ? <span className="text-amber-700">ต้นทุนไม่ครบ</span> : baht.format(menu.cost_per_serving)}
                            {menu.has_estimated_cost && <span className="block text-xs text-amber-800">มีราคาประเมิน</span>}
                          </td>
                          {SALES_CHANNELS.map((channel) => {
                            const price = priceFor(channel, menu);
                            // An empty box is "not set yet" for an app and "no fee" at the counter.
                            const gpRate = gp[channel] !== "" ? Number(gp[channel]) / 100 : isAppChannel(channel) ? null : 0;
                            const net = price === null || gpRate === null ? null : price * (1 - gpRate);
                            const profit = net === null || menu.cost_per_serving === null ? null : net - menu.cost_per_serving;
                            const suggested = menu.cost_per_serving !== null && gpRate !== null && gpRate < 1
                              ? Math.ceil(menu.cost_per_serving / (TARGET_FOOD_COST * (1 - gpRate)))
                              : null;
                            return (
                              <td key={channel} className="px-3 py-3 align-top">
                                <input
                                  className={input}
                                  type="number" inputMode="decimal" min="0" step="0.01"
                                  aria-label={`ราคา ${menu.recipe_name} ใน ${CHANNEL_LABELS[channel]}`}
                                  value={prices[`${channel}:${menu.recipe_id}`] ?? ""}
                                  placeholder={menu.selling_price === null ? "ราคา" : String(Number(menu.selling_price))}
                                  disabled={saving || !saved}
                                  onChange={(e) => setPrices((p) => ({ ...p, [`${channel}:${menu.recipe_id}`]: e.target.value }))}
                                />
                                <p className="mt-1 text-xs text-slate-600">
                                  {price === null ? "ยังไม่ตั้งราคา" : net === null ? "ยังไม่ตั้ง GP" : <>รับประมาณ {baht.format(net)}</>}
                                  {profit !== null && (
                                    <> · <span className={profit < 0 ? "font-semibold text-red-700" : "font-semibold text-emerald-700"}>
                                      กำไร {baht.format(profit)}
                                    </span></>
                                  )}
                                </p>
                                {suggested !== null && <p className="text-xs text-slate-500">ราคาแนะนำ ≥ {baht.format(suggested)}</p>}
                                {typeof equal.get(channel) === "number" && (
                                  <p className="text-xs font-medium text-emerald-900">กำไรเท่ากันทุกแอปที่ {baht.format(equal.get(channel)!)}</p>
                                )}
                              </td>
                            );
                          })}
                        </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              )}
            </section>

            <button type="submit" disabled={saving || !saved}
              className="rounded-lg bg-emerald-700 px-5 py-2.5 text-sm font-semibold text-white hover:bg-emerald-800 disabled:opacity-50">
              {saving ? "กำลังบันทึก…" : "บันทึกการตั้งค่า"}
            </button>
          </form>
        )}
        {!loading && allowed && organizationId && (
          <PromotionPrices key={organizationId} organizationId={organizationId} menus={menus} supabase={supabase} />
        )}
      </div>
    </main>
  );
}
