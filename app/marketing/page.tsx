"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import type { FormEvent } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { Megaphone, Star, Trash2 } from "lucide-react";
import { createClient } from "@/lib/supabase/client";
import { useBangkokToday } from "@/lib/use-today";
import { readAll } from "@/lib/read-all";
import { ThaiDateInput } from "@/components/thai-date-input";
import {
  CHANNEL_LABELS,
  APP_CHANNELS,
  bangkokToday,
  isMissingFinanceTable,
  type AppChannel,
} from "@/lib/finance";

type Promotion = {
  id: string; name: string; channel: AppChannel | null; kind: PromoKind;
  start_date: string; end_date: string; note: string | null;
};
type Rating = { id: string; channel: AppChannel; rated_on: string; rating: number; review_count: number | null; note: string | null };
type DaySales = { channel: AppChannel; sale_date: string; gross_amount: number; net_received: number; food_cost: number; shop_discount: number; order_count: number };
type MarketingExpense = { expense_date: string; amount: number };

type PromoKind = "discount" | "ads" | "free_delivery" | "bundle" | "new_menu" | "other";
const PROMO_KINDS: Record<PromoKind, string> = {
  discount: "ลดราคา / โค้ดส่วนลด",
  ads: "ซื้อโฆษณาในแอป",
  free_delivery: "ส่งฟรี / ลดค่าส่ง",
  bundle: "จัดชุด / ซื้อคู่",
  new_menu: "เปิดเมนูใหม่",
  other: "อื่น ๆ",
};

const MIGRATION_HINT = "กรุณารันไฟล์ 202612090010_promotions_and_ratings.sql ใน Supabase (SQL Editor)";
const GOOD_RATING = 4.5; // below this the apps tend to show the shop less
const HISTORY_DAYS = 400;

const baht = new Intl.NumberFormat("th-TH", { style: "currency", currency: "THB", maximumFractionDigits: 0 });
const thaiDate = new Intl.DateTimeFormat("th-TH", { day: "numeric", month: "short", year: "2-digit", timeZone: "UTC" });
const rate = new Intl.NumberFormat("th-TH", { minimumFractionDigits: 1, maximumFractionDigits: 2 });
const percent = new Intl.NumberFormat("th-TH", { style: "percent", maximumFractionDigits: 0, signDisplay: "exceptZero" });

const n = (v: unknown) => Number(v) || 0;

function shiftDays(iso: string, days: number) {
  const d = new Date(`${iso}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}
const dayCount = (from: string, to: string) => Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 86_400_000) + 1;

function describeError(error: { code?: string; message: string }) {
  if (isMissingFinanceTable(error)) return MIGRATION_HINT;
  if (error.code === "42501") return "หน้านี้แก้ไขได้เฉพาะเจ้าของร้านและผู้จัดการ";
  if (error.code === "23505") return "วันนี้บันทึกคะแนนของแอปนี้ไปแล้ว ถ้าจะแก้ให้ลบรายการเดิมก่อน";
  return error.message;
}

/** Compares a promotion's days with the same number of days just before it. */
function measure(promo: Promotion, sales: DaySales[], marketing: MarketingExpense[], today: string) {
  const end = promo.end_date < today ? promo.end_date : shiftDays(today, -1);
  if (end < promo.start_date) return { status: "upcoming" as const };
  const days = dayCount(promo.start_date, end);
  const beforeFrom = shiftDays(promo.start_date, -days);
  const beforeTo = shiftDays(promo.start_date, -1);
  const pick = (from: string, to: string) => sales.filter((s) =>
    s.sale_date >= from && s.sale_date <= to && (promo.channel === null || s.channel === promo.channel));
  const sum = (rows: DaySales[]) => ({
    gross: rows.reduce((t, r) => t + n(r.gross_amount), 0),
    orders: rows.reduce((t, r) => t + n(r.order_count), 0),
    profit: rows.reduce((t, r) => t + n(r.net_received) - n(r.food_cost), 0),
    discount: rows.reduce((t, r) => t + n(r.shop_discount), 0),
    salesDays: new Set(rows.map((r) => r.sale_date)).size,
  });
  const during = sum(pick(promo.start_date, end));
  const before = sum(pick(beforeFrom, beforeTo));
  const adSpend = marketing.filter((e) => e.expense_date >= promo.start_date && e.expense_date <= end)
    .reduce((t, e) => t + n(e.amount), 0);
  const extraProfit = during.profit - before.profit; // same number of days on both sides
  return {
    status: promo.end_date < today ? ("finished" as const) : ("running" as const),
    days, beforeFrom, beforeTo, during, before, adSpend,
    extraProfit,
    result: extraProfit - adSpend,
    hasBaseline: before.salesDays > 0,
  };
}

export default function MarketingPage() {
  const router = useRouter();
  const supabase = useMemo(() => createClient(), []);

  const [organizationId, setOrganizationId] = useState("");
  const [allowed, setAllowed] = useState(true);
  const today = useBangkokToday();
  const [promotions, setPromotions] = useState<Promotion[]>([]);
  const [ratings, setRatings] = useState<Rating[]>([]);
  const [sales, setSales] = useState<DaySales[]>([]);
  const [marketing, setMarketing] = useState<MarketingExpense[]>([]);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const [message, setMessage] = useState("");

  // rating form
  const [ratingChannel, setRatingChannel] = useState<AppChannel>("lineman");
  const [pickedRatedOn, setRatedOn] = useState("");
  const ratedOn = pickedRatedOn || today;
  const [ratingValue, setRatingValue] = useState("");
  const [reviewCount, setReviewCount] = useState("");

  // promotion form
  const [promoName, setPromoName] = useState("");
  const [promoChannel, setPromoChannel] = useState<AppChannel | "">("");
  const [promoKind, setPromoKind] = useState<PromoKind>("discount");
  const [pickedPromoStart, setPromoStart] = useState("");
  const [pickedPromoEnd, setPromoEnd] = useState("");
  const promoStart = pickedPromoStart || today;
  const promoEnd = pickedPromoEnd || (today ? shiftDays(today, 6) : "");
  const [promoNote, setPromoNote] = useState("");

  const load = useCallback(async (orgId: string, now: string) => {
    const since = shiftDays(now, -HISTORY_DAYS);
    try {
      const [promoRows, ratingRows, salesRows, expenseRows] = await Promise.all([
        readAll<Promotion>((from, to) => supabase.from("promotions")
          .select("id, name, channel, kind, start_date, end_date, note", { count: "exact" })
          .eq("organization_id", orgId).order("start_date", { ascending: false }).order("id").range(from, to)),
        readAll<Rating>((from, to) => supabase.from("channel_ratings")
          .select("id, channel, rated_on, rating, review_count, note", { count: "exact" })
          .eq("organization_id", orgId).order("rated_on", { ascending: false }).order("id").range(from, to)),
        readAll<DaySales>((from, to) => supabase.from("daily_sales_summaries")
          .select("channel, sale_date, gross_amount, net_received, food_cost, shop_discount, order_count", { count: "exact" })
          // Promotions are an app feature: counter sales must not count towards "all apps".
          .eq("organization_id", orgId).in("channel", [...APP_CHANNELS]).gte("sale_date", since).order("id").range(from, to)),
        readAll<MarketingExpense>((from, to) => supabase.from("expenses")
          .select("expense_date, amount", { count: "exact" })
          .eq("organization_id", orgId).eq("category", "marketing").gte("expense_date", since)
          .order("id").range(from, to)),
      ]);
      setPromotions(promoRows);
      setRatings(ratingRows);
      setSales(salesRows);
      setMarketing(expenseRows);
    } catch (e) {
      setError(describeError(e as { code?: string; message: string }));
    }
  }, [supabase]);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      const { data: { user } } = await supabase.auth.getUser();
      if (cancelled) return;
      if (!user) { router.replace("/auth/login"); return; }
      const { data: member } = await supabase.from("organization_members")
        .select("organization_id, role").eq("user_id", user.id).limit(1).maybeSingle();
      if (cancelled) return;
      if (!member || (member.role !== "owner" && member.role !== "manager")) {
        setAllowed(false); setLoading(false); return;
      }
      const orgId = member.organization_id as string;
      setOrganizationId(orgId);
      await load(orgId, bangkokToday());
      if (!cancelled) setLoading(false);
    })();
    return () => { cancelled = true; };
  }, [supabase, router, load]);

  const latestByChannel = useMemo(() => APP_CHANNELS.map((channel) => {
    const list = ratings.filter((r) => r.channel === channel); // newest first
    return { channel, latest: list[0], previous: list[1] };
  }), [ratings]);

  async function handleAddRating(event: FormEvent) {
    event.preventDefault();
    setError(""); setMessage("");
    const value = Number(ratingValue);
    const count = reviewCount === "" ? null : Number(reviewCount);
    if (!ratedOn || !(value >= 0 && value <= 5) || ratingValue === "") { setError("คะแนนต้องอยู่ระหว่าง 0 ถึง 5"); return; }
    if (count !== null && !(Number.isInteger(count) && count >= 0)) { setError("จำนวนรีวิวต้องเป็นจำนวนเต็ม"); return; }
    setSaving(true);
    const { error: e } = await supabase.from("channel_ratings").insert({
      organization_id: organizationId, channel: ratingChannel, rated_on: ratedOn,
      rating: Math.round(value * 100) / 100, review_count: count,
    });
    setSaving(false);
    if (e) { setError(describeError(e)); return; }
    setRatingValue(""); setReviewCount("");
    setMessage(`บันทึกคะแนน ${CHANNEL_LABELS[ratingChannel]} แล้ว`);
    await load(organizationId, today);
  }

  async function handleAddPromotion(event: FormEvent) {
    event.preventDefault();
    setError(""); setMessage("");
    if (!promoName.trim() || !promoStart || !promoEnd) { setError("กรุณากรอกชื่อโปรและวันที่"); return; }
    if (promoEnd < promoStart) { setError("วันสิ้นสุดต้องไม่ก่อนวันเริ่ม"); return; }
    if (dayCount(promoStart, promoEnd) > 367) { setError("โปรหนึ่งรายการยาวได้ไม่เกิน 1 ปี"); return; }
    setSaving(true);
    const { error: e } = await supabase.from("promotions").insert({
      organization_id: organizationId, name: promoName.trim(), channel: promoChannel || null, kind: promoKind,
      start_date: promoStart, end_date: promoEnd, note: promoNote.trim() || null,
    });
    setSaving(false);
    if (e) { setError(describeError(e)); return; }
    setPromoName(""); setPromoNote("");
    setMessage("บันทึกโปรโมชันแล้ว");
    await load(organizationId, today);
  }

  async function handleDelete(table: "promotions" | "channel_ratings", id: string, label: string) {
    if (!window.confirm(`ลบ ${label}?`)) return;
    setSaving(true); setError(""); setMessage("");
    const { error: e } = await supabase.from(table).delete().eq("id", id);
    setSaving(false);
    if (e) { setError(describeError(e)); return; }
    await load(organizationId, today);
  }

  const input = "min-h-11 w-full rounded-xl border border-[#cbd8c7] bg-white px-3 py-2 text-base sm:text-sm";
  const label = "text-sm font-medium text-slate-700";

  return (
    <main className="lablarr-workspace min-h-screen p-4 md:p-8">
      <div className="mx-auto max-w-6xl space-y-6">
        <header className="lablarr-hero rounded-3xl p-6 md:p-8">
          <div className="flex items-start gap-3 sm:gap-4">
            <span className="grid size-10 shrink-0 place-items-center rounded-xl border border-white/20 bg-white/10 sm:size-12">
              <Megaphone className="size-5 sm:size-6" aria-hidden="true" />
            </span>
            <div>
              <h1 className="text-2xl font-bold tracking-tight sm:text-3xl">โปรโมชันและรีวิว</h1>
              <p className="mt-2 max-w-xl text-sm leading-relaxed text-emerald-50">
                จดคะแนนร้านในแต่ละแอป และดูว่าโปรหรือโฆษณาที่ทำ ได้กำไรเพิ่มคุ้มกับเงินที่จ่ายไปไหม
              </p>
            </div>
          </div>
        </header>

        {!allowed ? (
          <p className="rounded-lg bg-amber-50 p-4 text-sm text-amber-800">หน้านี้เปิดให้เจ้าของร้านและผู้จัดการ</p>
        ) : loading ? (
          <p role="status" className="text-sm text-slate-600">กำลังโหลด…</p>
        ) : (
          <>
            {error && <p role="alert" className="rounded-lg bg-red-50 p-3 text-sm text-red-700">{error}</p>}
            {message && <p role="status" className="rounded-lg bg-emerald-50 p-3 text-sm text-emerald-800">{message}</p>}

            {/* ---------- Ratings ---------- */}
            <section aria-labelledby="ratings-title" className="space-y-4">
              <h2 id="ratings-title" className="flex items-center gap-2 text-xl font-bold text-emerald-950">
                <Star className="size-5 text-emerald-700" aria-hidden="true" /> คะแนนร้านในแอป
              </h2>
              <div className="grid gap-3 sm:grid-cols-3">
                {latestByChannel.map(({ channel, latest, previous }) => {
                  const low = latest && n(latest.rating) < GOOD_RATING;
                  const diff = latest && previous ? n(latest.rating) - n(previous.rating) : null;
                  return (
                    <div key={channel} className={`lablarr-panel rounded-2xl p-4 ${low ? "bg-[#fcf6e9]" : ""}`}>
                      <p className="text-sm font-semibold text-slate-700">{CHANNEL_LABELS[channel]}</p>
                      {latest ? (
                        <>
                          <p className={`mt-1 text-3xl font-bold tabular-nums ${low ? "text-red-700" : "text-emerald-900"}`}>
                            {rate.format(n(latest.rating))} <span className="text-base font-medium text-slate-500">/ 5</span>
                          </p>
                          <p className="text-xs text-slate-600">
                            จดเมื่อ {thaiDate.format(new Date(`${latest.rated_on}T00:00:00Z`))}
                            {latest.review_count !== null && ` · ${latest.review_count.toLocaleString("th-TH")} รีวิว`}
                            {diff !== null && diff !== 0 && ` · ${diff > 0 ? "▲" : "▼"} ${rate.format(Math.abs(diff))}`}
                          </p>
                          {low && <p className="mt-1 text-xs font-semibold text-amber-900">ต่ำกว่า {GOOD_RATING} แอปอาจดันร้านน้อยลง ลองอ่านรีวิวล่าสุดว่าลูกค้าติอะไร</p>}
                        </>
                      ) : (
                        <p className="mt-2 text-sm text-slate-500">ยังไม่ได้จดคะแนน</p>
                      )}
                    </div>
                  );
                })}
              </div>

              <form onSubmit={handleAddRating} className="lablarr-panel grid items-end gap-3 rounded-2xl p-4 sm:grid-cols-2 lg:grid-cols-[1fr_auto_8rem_8rem_auto]">
                <label className={label}>แอป
                  <select className={`${input} mt-1`} value={ratingChannel} onChange={(e) => setRatingChannel(e.target.value as AppChannel)}>
                    {APP_CHANNELS.map((c) => <option key={c} value={c}>{CHANNEL_LABELS[c]}</option>)}
                  </select>
                </label>
                <fieldset>
                  <legend className={`${label} mb-1`}>วันที่ดู</legend>
                  <ThaiDateInput label="วันที่ดูคะแนน" value={ratedOn} onChange={setRatedOn} required yearsForward={0} showToday disabled={saving} />
                </fieldset>
                <label className={label}>คะแนน (0–5)
                  <input className={`${input} mt-1`} type="number" inputMode="decimal" min="0" max="5" step="0.01"
                    value={ratingValue} onChange={(e) => setRatingValue(e.target.value)} placeholder="4.8" required />
                </label>
                <label className={label}>จำนวนรีวิว
                  <input className={`${input} mt-1`} type="number" inputMode="numeric" min="0" step="1"
                    value={reviewCount} onChange={(e) => setReviewCount(e.target.value)} placeholder="ไม่บังคับ" />
                </label>
                <button type="submit" disabled={saving || !organizationId}
                  className="min-h-11 rounded-xl bg-emerald-800 px-4 text-sm font-semibold text-white hover:bg-emerald-900 disabled:opacity-50">
                  บันทึกคะแนน
                </button>
              </form>
              <p className="text-xs text-slate-600">แนะนำให้จดสัปดาห์ละครั้ง (เช่น ทุกวันจันทร์) จะเห็นว่าคะแนนขึ้นหรือลงหลังเปลี่ยนเมนูหรือบรรจุภัณฑ์</p>

              {ratings.length > 0 && (
                <details className="lablarr-panel rounded-2xl p-4 text-sm">
                  <summary className="cursor-pointer font-semibold text-emerald-900">ประวัติคะแนนทั้งหมด ({ratings.length})</summary>
                  <ul className="mt-2 divide-y divide-[#edf1e9]">
                    {ratings.map((r) => (
                      <li key={r.id} className="flex items-center justify-between gap-2 py-2">
                        <span>{thaiDate.format(new Date(`${r.rated_on}T00:00:00Z`))} · {CHANNEL_LABELS[r.channel]}</span>
                        <span className="flex items-center gap-2">
                          <strong className="tabular-nums">{rate.format(n(r.rating))}</strong>
                          <button type="button" disabled={saving} onClick={() => handleDelete("channel_ratings", r.id, `คะแนน ${CHANNEL_LABELS[r.channel]} วันที่ ${thaiDate.format(new Date(`${r.rated_on}T00:00:00Z`))}`)}
                            aria-label="ลบคะแนนนี้" className="inline-grid size-9 place-items-center rounded-lg text-slate-500 hover:bg-red-50 hover:text-red-700">
                            <Trash2 className="size-4" aria-hidden="true" />
                          </button>
                        </span>
                      </li>
                    ))}
                  </ul>
                </details>
              )}
            </section>

            {/* ---------- Promotions ---------- */}
            <section aria-labelledby="promo-title" className="space-y-4">
              <h2 id="promo-title" className="flex items-center gap-2 text-xl font-bold text-emerald-950">
                <Megaphone className="size-5 text-emerald-700" aria-hidden="true" /> โปรโมชันคุ้มไหม
              </h2>
              <p className="text-sm leading-relaxed text-slate-700">
                ระบบเทียบ <strong>กำไรช่วงทำโปร</strong> กับ <strong>ช่วงก่อนโปรที่ยาวเท่ากัน</strong> แล้วหักค่าการตลาดที่บันทึกไว้ในหน้า
                {" "}<Link href="/expenses" className="font-semibold text-emerald-800 underline">รายจ่ายของร้าน</Link> หมวด &quot;ค่าโฆษณา / โปรโมชันในแอป&quot; ในช่วงโปร
                (ส่วนลดที่ร้านออกเองถูกหักอยู่ในกำไรแล้ว ไม่ต้องลงซ้ำ)
              </p>

              <form onSubmit={handleAddPromotion} className="lablarr-panel grid gap-3 rounded-2xl p-4 md:grid-cols-3">
                <label className={`${label} md:col-span-2`}>ชื่อโปร *
                  <input className={`${input} mt-1`} value={promoName} onChange={(e) => setPromoName(e.target.value)}
                    placeholder="เช่น ลด 20% เมนูอกไก่ / ซื้อโฆษณา Grab" maxLength={120} required />
                </label>
                <label className={label}>ประเภท
                  <select className={`${input} mt-1`} value={promoKind} onChange={(e) => setPromoKind(e.target.value as PromoKind)}>
                    {(Object.keys(PROMO_KINDS) as PromoKind[]).map((k) => <option key={k} value={k}>{PROMO_KINDS[k]}</option>)}
                  </select>
                </label>
                <label className={label}>แอป
                  <select className={`${input} mt-1`} value={promoChannel} onChange={(e) => setPromoChannel(e.target.value as AppChannel | "")}>
                    <option value="">ทุกแอป</option>
                    {APP_CHANNELS.map((c) => <option key={c} value={c}>{CHANNEL_LABELS[c]}</option>)}
                  </select>
                </label>
                <fieldset>
                  <legend className={`${label} mb-1`}>เริ่ม *</legend>
                  <ThaiDateInput label="วันเริ่มโปร" value={promoStart} onChange={setPromoStart} required disabled={saving} />
                </fieldset>
                <fieldset>
                  <legend className={`${label} mb-1`}>สิ้นสุด *</legend>
                  <ThaiDateInput label="วันสิ้นสุดโปร" value={promoEnd} onChange={setPromoEnd} required disabled={saving} />
                </fieldset>
                <label className={`${label} md:col-span-2`}>หมายเหตุ
                  <input className={`${input} mt-1`} value={promoNote} onChange={(e) => setPromoNote(e.target.value)} maxLength={500}
                    placeholder="เช่น ใช้งบโฆษณา 500 บาท (ลงในหน้ารายจ่ายด้วย)" />
                </label>
                <div className="flex items-end">
                  <button type="submit" disabled={saving || !organizationId}
                    className="min-h-11 w-full rounded-xl bg-emerald-800 px-4 text-sm font-semibold text-white hover:bg-emerald-900 disabled:opacity-50">
                    บันทึกโปร
                  </button>
                </div>
              </form>

              {promotions.length === 0 ? (
                <p className="rounded-xl bg-[#f7f8f0] p-4 text-sm text-slate-600">ยังไม่มีโปรโมชัน จดไว้ทุกครั้งที่ทำโปร จะรู้ว่าแบบไหนได้ผล</p>
              ) : (
                <ul className="space-y-3">
                  {promotions.map((promo) => {
                    const m = measure(promo, sales, marketing, today);
                    return (
                      <li key={promo.id} className="lablarr-panel rounded-2xl p-4">
                        <div className="flex flex-wrap items-start justify-between gap-2">
                          <div className="min-w-0">
                            <p className="break-words font-bold text-emerald-950">{promo.name}</p>
                            <p className="text-xs text-slate-600">
                              {PROMO_KINDS[promo.kind]} · {promo.channel ? CHANNEL_LABELS[promo.channel] : "ทุกแอป"} ·{" "}
                              {thaiDate.format(new Date(`${promo.start_date}T00:00:00Z`))} – {thaiDate.format(new Date(`${promo.end_date}T00:00:00Z`))}
                            </p>
                            {promo.note && <p className="text-xs text-slate-500">{promo.note}</p>}
                          </div>
                          <div className="flex items-center gap-2">
                            {m.status === "upcoming" ? (
                              <span className="rounded-full bg-slate-100 px-3 py-1 text-xs font-semibold text-slate-700">ยังไม่เริ่ม</span>
                            ) : !m.hasBaseline ? (
                              <span className="rounded-full bg-slate-100 px-3 py-1 text-xs font-semibold text-slate-700">ไม่มีข้อมูลก่อนโปรให้เทียบ</span>
                            ) : (
                              <span className={`rounded-full px-3 py-1 text-xs font-semibold ${m.result >= 0 ? "bg-emerald-100 text-emerald-900" : "bg-red-100 text-red-800"}`}>
                                {m.status === "running" ? "ระหว่างโปร · " : ""}{m.result >= 0 ? "คุ้ม" : "ไม่คุ้ม"} {m.result >= 0 ? "+" : ""}{baht.format(m.result)}
                              </span>
                            )}
                            <button type="button" disabled={saving} onClick={() => handleDelete("promotions", promo.id, `โปร "${promo.name}"`)}
                              aria-label={`ลบโปร ${promo.name}`} className="inline-grid size-9 place-items-center rounded-lg text-slate-500 hover:bg-red-50 hover:text-red-700">
                              <Trash2 className="size-4" aria-hidden="true" />
                            </button>
                          </div>
                        </div>
                        {m.status !== "upcoming" && m.hasBaseline && (
                          <dl className="mt-3 grid gap-2 text-sm sm:grid-cols-4">
                            {[
                              { label: `ยอดขาย ${m.days} วัน`, value: baht.format(m.during.gross), change: m.before.gross ? m.during.gross / m.before.gross - 1 : null },
                              { label: "ออเดอร์", value: m.during.orders.toLocaleString("th-TH"), change: m.before.orders ? m.during.orders / m.before.orders - 1 : null },
                              { label: "กำไรเพิ่มจากช่วงก่อน", value: baht.format(m.extraProfit), change: null },
                              { label: "ค่าการตลาดในช่วงโปร", value: baht.format(m.adSpend), change: null },
                            ].map((item) => (
                              <div key={item.label} className="rounded-xl bg-[#f7f8f0] p-3">
                                <dt className="text-xs text-slate-600">{item.label}</dt>
                                <dd className="font-semibold tabular-nums text-slate-900">
                                  {item.value}
                                  {item.change !== null && (
                                    <span className={`ml-1 text-xs ${item.change >= 0 ? "text-emerald-800" : "text-red-700"}`}>{percent.format(item.change)}</span>
                                  )}
                                </dd>
                              </div>
                            ))}
                          </dl>
                        )}
                        {m.status !== "upcoming" && m.hasBaseline && (
                          <p className="mt-2 text-xs text-slate-500">
                            เทียบกับ {thaiDate.format(new Date(`${m.beforeFrom}T00:00:00Z`))} – {thaiDate.format(new Date(`${m.beforeTo}T00:00:00Z`))}
                            {m.during.discount > 0 && ` · ส่วนลดร้านช่วงโปร ${baht.format(m.during.discount)} (หักในกำไรแล้ว)`}
                            {" "}· ผลอาจมาจากปัจจัยอื่นด้วย เช่น วันหยุด อากาศ
                          </p>
                        )}
                      </li>
                    );
                  })}
                </ul>
              )}
            </section>
          </>
        )}
      </div>
    </main>
  );
}
