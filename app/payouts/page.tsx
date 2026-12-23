"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import type { FormEvent } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { Banknote, CircleAlert, Trash2 } from "lucide-react";
import { createClient } from "@/lib/supabase/client";
import { ThaiDateInput } from "@/components/thai-date-input";
import { overlappingBatches, restOfTransfer, typedDays } from "@/lib/payouts";
import { readAll } from "@/lib/read-all";
import {
  APP_CHANNELS,
  bangkokToday,
  CHANNEL_LABELS,
  isMissingFeature,
  PAYOUT_MIGRATION_HINT,
  type AppChannel,
} from "@/lib/finance";
import { baht, daysBetween, formatThaiDate, formatThaiDay, percent1, signedBaht } from "@/lib/format";

type PendingDay = {
  id: string; channel: AppChannel; sale_date: string;
  gross_amount: number; shop_discount: number; net_received: number;
};
type TypedDay = { id: string; channel: AppChannel; sale_date: string; gross_amount: number; payout_amount: number };
type Batch = {
  id: string; channel: AppChannel; period_start: string; period_end: string; received_on: string;
  amount: number; expected_amount: number; day_count: number; note: string | null;
};

const STALE_AFTER_DAYS = 14;
const input = "w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm tabular-nums";

function describeError(error: { code?: string; message: string }) {
  if (isMissingFeature(error)) return PAYOUT_MIGRATION_HINT;
  if (error.code === "42501") return "ใช้ได้เฉพาะเจ้าของร้านและผู้จัดการ";
  if (/No unreconciled sales/i.test(error.message)) {
    return "ไม่มียอดขายที่รอเทียบในช่วงวันที่นี้ (อาจเทียบไปแล้ว หรือกรอกยอดโอนรายวันไว้เองแล้ว)";
  }
  if (/Invalid payout/i.test(error.message)) {
    return "ข้อมูลไม่ถูกต้อง: ช่วงวันที่ต้องไม่เกิน 92 วัน ไม่อยู่ในอนาคต และวันที่ได้รับเงินต้องไม่ก่อนวันแรกของช่วง";
  }
  if (/accounting period is closed/i.test(error.message)) {
    return "ช่วงวันที่นี้อยู่ในงวดบัญชีที่ปิดแล้ว — เจ้าของร้านเปิดงวดได้ที่หน้าบัญชีและสถิติ";
  }
  return error.message;
}

export default function PayoutsPage() {
  const router = useRouter();
  const supabase = useMemo(() => createClient(), []);

  const [organizationId, setOrganizationId] = useState("");
  const [allowed, setAllowed] = useState(true);
  const [pending, setPending] = useState<PendingDay[]>([]);
  const [typed, setTyped] = useState<TypedDay[]>([]);
  const [batches, setBatches] = useState<Batch[]>([]);
  const [today, setToday] = useState("");

  const [channel, setChannel] = useState<AppChannel>("lineman");
  const [from, setFrom] = useState("");
  const [to, setTo] = useState("");
  const [received, setReceived] = useState("");
  const [amount, setAmount] = useState("");
  const [note, setNote] = useState("");
  // Does the transfer also pay for the days whose amount was typed on /sales? Only the owner can tell.
  const [typedPaid, setTypedPaid] = useState<"" | "included" | "separate">("");

  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const [message, setMessage] = useState("");

  const load = useCallback(async (orgId: string) => {
    try {
      const [pendingRows, typedRows, batchRows] = await Promise.all([
        readAll<PendingDay>((a, b) => supabase.from("daily_sales_summaries")
          .select("id, channel, sale_date, gross_amount, shop_discount, net_received", { count: "exact" })
          .eq("organization_id", orgId).in("channel", [...APP_CHANNELS])
          .is("payout_batch_id", null).is("payout_amount", null)
          .order("sale_date").order("id").range(a, b)),
        readAll<TypedDay>((a, b) => supabase.from("daily_sales_summaries")
          .select("id, channel, sale_date, gross_amount, payout_amount", { count: "exact" })
          .eq("organization_id", orgId).in("channel", [...APP_CHANNELS])
          .is("payout_batch_id", null).not("payout_amount", "is", null)
          .order("sale_date").order("id").range(a, b)),
        readAll<Batch>((a, b) => supabase.from("payout_batches")
          .select("id, channel, period_start, period_end, received_on, amount, expected_amount, day_count, note", { count: "exact" })
          .eq("organization_id", orgId).order("received_on", { ascending: false }).order("id").range(a, b)),
      ]);
      setPending(pendingRows);
      setTyped(typedRows);
      setBatches(batchRows);
      return true;
    } catch (e) {
      setError(describeError(e as { code?: string; message: string }));
      return false;
    }
  }, [supabase]);

  useEffect(() => {
    let cancelled = false;

    async function initialize() {
      const { data: { user } } = await supabase.auth.getUser();
      if (cancelled) return;
      setToday(bangkokToday());
      if (!user) { router.replace("/auth/login"); return; }
      const { data: member } = await supabase
        .from("organization_members").select("organization_id, role").eq("user_id", user.id).limit(1).maybeSingle();
      if (cancelled) return;
      if (!member || (member.role !== "owner" && member.role !== "manager")) {
        setAllowed(false); setLoading(false); return;
      }
      const orgId = member.organization_id as string;
      setOrganizationId(orgId);
      await load(orgId);
      if (!cancelled) setLoading(false);
    }

    initialize();
    return () => { cancelled = true; };
  }, [supabase, router, load]);

  // Per-app summary of days still waiting for a transfer.
  const waiting = useMemo(() => APP_CHANNELS.map((c) => {
    const days = pending.filter((d) => d.channel === c);
    return {
      channel: c,
      count: days.length,
      expected: days.reduce((t, d) => t + Number(d.net_received), 0),
      oldest: days[0]?.sale_date ?? "",
      newest: days[days.length - 1]?.sale_date ?? "",
    };
  }), [pending]);

  const inRange = useMemo(
    () => (from && to ? pending.filter((d) => d.channel === channel && d.sale_date >= from && d.sale_date <= to) : []),
    [pending, channel, from, to],
  );
  const typedInRange = useMemo(() => (from && to ? typedDays(typed, channel, from, to) : []), [typed, channel, from, to]);
  const overlaps = useMemo(() => (from && to ? overlappingBatches(batches, channel, from, to) : []), [batches, channel, from, to]);
  // The part of the transfer that belongs to the days being matched.
  const share = amount === "" ? null : typedPaid === "included" ? restOfTransfer(Number(amount), typedInRange) : Number(amount);
  const preview = useMemo(() => {
    const gross = inRange.reduce((t, d) => t + Number(d.gross_amount), 0);
    const discount = inRange.reduce((t, d) => t + Number(d.shop_discount), 0);
    const expected = inRange.reduce((t, d) => t + Number(d.net_received), 0);
    const real = share;
    return {
      days: inRange.length,
      gross, expected,
      diff: real === null || Number.isNaN(real) ? null : real - expected,
      // What share of the sales value the app really kept, versus what the GP % assumed.
      realFee: real !== null && gross > 0 ? ((gross - discount - real) / gross) * 100 : null,
      assumedFee: gross > 0 ? ((gross - discount - expected) / gross) * 100 : null,
    };
  }, [inRange, share]);

  function pick(c: AppChannel) {
    const row = waiting.find((w) => w.channel === c);
    setChannel(c);
    if (row?.count) { setFrom(row.oldest); setTo(row.newest); }
    setTypedPaid("");
    setMessage(""); setError("");
    document.getElementById("payout-form")?.scrollIntoView({ behavior: "smooth", block: "start" });
  }

  async function handleSubmit(event: FormEvent) {
    event.preventDefault();
    if (saving) return;
    setError(""); setMessage("");
    const real = Number(amount);
    if (amount === "" || !(real >= 0)) { setError("กรุณาใส่ยอดที่แอปโอนเข้าบัญชีจริง"); return; }
    if (!from || !to || !received) { setError("กรุณาเลือกช่วงวันที่ของยอดขายและวันที่ได้รับเงิน"); return; }
    if (from > to) { setError("วันแรกของช่วงต้องไม่หลังวันสุดท้าย"); return; }
    if (preview.days === 0) { setError("ไม่มียอดขายที่รอเทียบในช่วงวันที่นี้ของแอปที่เลือก"); return; }

    if (typedInRange.length > 0 && typedPaid === "") { setError("กรุณาเลือกว่ายอดโอนก้อนนี้รวมเงินของวันที่กรอกยอดโอนเองไว้แล้วหรือไม่"); return; }
    if (share === null || share < 0) {
      setError("ยอดโอนน้อยกว่ายอดของวันที่กรอกเองไว้ กรุณาตรวจยอดของวันเหล่านั้นที่หน้าบันทึกยอดขาย");
      return;
    }
    if (share === 0 && !window.confirm(
      `${real > 0 ? "หักวันที่กรอกยอดโอนเองแล้ว ยอดโอนก้อนนี้เหลือ 0 บาท" : "ยอดโอนที่กรอกคือ 0 บาท"}\n\n` +
      `อีก ${preview.days} วันที่รอเทียบ (ขายได้รวม ${baht.format(preview.gross)}) จะถูกบันทึกว่าแอปไม่ได้จ่ายเงินให้เลย\n\n` +
      "แอปไม่ได้จ่ายเงินของวันเหล่านี้จริง และต้องการบันทึกหรือไม่?",
    )) return;
    if (overlaps.length > 0 && !window.confirm(
      `ช่วงวันที่นี้ทับกับยอดโอนที่จับคู่ไว้แล้ว ${overlaps.map((b) => `${formatThaiDay(b.period_start)} – ${formatThaiDay(b.period_end)} (${baht.format(Number(b.amount))})`).join(", ")}\n\n` +
      "ถ้าเงินก้อนนี้คือก้อนเดียวกับที่บันทึกไปแล้ว ให้กดยกเลิก แล้วลบการจับคู่เดิมก่อนจับคู่ใหม่ ไม่เช่นนั้นรายรับจะถูกนับซ้ำ\n\nเป็นเงินคนละก้อนและต้องการบันทึกต่อหรือไม่?",
    )) return;
    const deducted = typedPaid === "included" && typedInRange.length > 0
      ? `ยอดโอนทั้งก้อน ${baht.format(real)} หักวันที่กรอกเอง ${typedInRange.length} วัน` : "";

    setSaving(true);
    const { data, error: failed } = await supabase.rpc("reconcile_payout", {
      p_organization_id: organizationId,
      p_channel: channel,
      p_period_start: from,
      p_period_end: to,
      p_received_on: received,
      p_amount: share,
      p_note: [note.trim(), deducted].filter(Boolean).join(" · ").slice(0, 500) || null,
    });
    setSaving(false);
    if (failed) { setError(describeError(failed)); return; }

    const result = data as { days: number; expected_amount: number; difference: number };
    await load(organizationId);
    setAmount(""); setNote(""); setFrom(""); setTo(""); setTypedPaid("");
    setMessage(
      `จับคู่ยอดโอน ${CHANNEL_LABELS[channel]} แล้ว (${result.days} วัน) · ระบบคาดไว้ ${baht.format(Number(result.expected_amount))} ` +
      `ส่วนต่าง ${signedBaht(Number(result.difference))} — ยอดรายวันและรายงานปรับเป็นเงินจริงแล้ว`,
    );
  }

  async function handleDelete(batch: Batch) {
    if (saving) return;
    if (!window.confirm(`ลบการจับคู่ยอดโอน ${CHANNEL_LABELS[batch.channel]} ${formatThaiDate(batch.received_on)} (${baht.format(Number(batch.amount))})?\nยอดรายวันจะกลับไปเป็นยอดประมาณการจาก GP`)) return;
    setError(""); setMessage(""); setSaving(true);
    const { error: failed } = await supabase.rpc("delete_payout_batch", { p_organization_id: organizationId, p_batch_id: batch.id });
    setSaving(false);
    if (failed) { setError(describeError(failed)); return; }
    await load(organizationId);
    setMessage("ลบการจับคู่แล้ว ยอดรายวันกลับไปเป็นยอดประมาณการ");
  }

  const totalWaiting = waiting.reduce((t, w) => t + w.count, 0);

  return (
    <main className="lablarr-workspace min-h-screen p-4 md:p-8">
      <div className="mx-auto max-w-6xl space-y-6">
        <header className="lablarr-hero rounded-3xl p-6 md:p-8">
          <h1 className="text-3xl font-bold">ยอดโอนจากแอป</h1>
          <p className="mt-2 max-w-3xl text-sm leading-relaxed text-emerald-50">
            แอปโอนเงินเป็นก้อนทุกสัปดาห์ กรอกยอดที่เข้าบัญชีจริง ระบบจะเทียบกับยอดที่คำนวณจาก GP แล้วปรับยอดรายวันให้ตรงกับเงินจริง
            ส่วนต่างที่ติดลบสม่ำเสมอแปลว่า GP ที่ตั้งไว้ต่ำไป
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

            <section aria-labelledby="waiting-title" className="space-y-3">
              <h2 id="waiting-title" className="text-xl font-semibold text-emerald-950">รอเทียบยอดโอน</h2>
              <div className="grid gap-4 sm:grid-cols-3">
                {waiting.map((w) => {
                  const age = w.oldest && today ? daysBetween(w.oldest, today) : 0;
                  const stale = age > STALE_AFTER_DAYS;
                  return (
                    <div key={w.channel} className={`lablarr-panel rounded-2xl p-5 ${stale ? "ring-2 ring-amber-300" : ""}`}>
                      <p className="text-lg font-semibold text-slate-900">{CHANNEL_LABELS[w.channel]}</p>
                      {w.count === 0 ? (
                        <p className="mt-2 text-sm text-slate-600">ไม่มียอดค้าง</p>
                      ) : (
                        <>
                          <p className="mt-2 text-2xl font-bold tabular-nums text-slate-900">{baht.format(w.expected)}</p>
                          <p className="text-sm text-slate-600">
                            ประมาณจาก GP · {w.count} วัน ({formatThaiDay(w.oldest)} – {formatThaiDay(w.newest)})
                          </p>
                          {stale && (
                            <p className="mt-2 flex items-center gap-1.5 text-sm font-medium text-amber-800">
                              <CircleAlert className="size-4 shrink-0" aria-hidden="true" />
                              ค้างมา {age} วันแล้ว — ตรวจสอบกับแอป
                            </p>
                          )}
                          <button type="button" onClick={() => pick(w.channel)}
                            className="mt-3 inline-flex min-h-10 items-center gap-2 rounded-lg bg-emerald-800 px-3 text-sm font-semibold text-white hover:bg-emerald-900">
                            <Banknote className="size-4" aria-hidden="true" /> จับคู่ยอดโอน
                          </button>
                        </>
                      )}
                    </div>
                  );
                })}
              </div>
              {totalWaiting === 0 && (
                <p className="text-sm text-slate-600">
                  ยังไม่มียอดขายแอปที่รอเทียบ — บันทึกยอดขายได้ที่ <Link href="/sales" className="font-semibold text-emerald-800 underline">บันทึกยอดขายรายวัน</Link>
                </p>
              )}
            </section>

            <form id="payout-form" onSubmit={handleSubmit} className="lablarr-panel space-y-4 rounded-2xl p-5 scroll-mt-4">
              <h2 className="text-xl font-semibold text-emerald-950">บันทึกยอดที่แอปโอนเข้าบัญชี</h2>
              <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-4">
                <label className="text-sm font-medium text-slate-700">
                  แอป
                  <select className={`${input} mt-1`} value={channel} disabled={saving}
                    onChange={(e) => { setChannel(e.target.value as AppChannel); setTypedPaid(""); }}>
                    {APP_CHANNELS.map((c) => <option key={c} value={c}>{CHANNEL_LABELS[c]}</option>)}
                  </select>
                </label>
                <fieldset>
                  <legend className="mb-1 text-sm font-medium text-slate-700">ยอดขายตั้งแต่วันที่</legend>
                  <ThaiDateInput label="ตั้งแต่วันที่" value={from} onChange={(value) => { setFrom(value); setTypedPaid(""); }} required yearsForward={0} max={today} disabled={saving} />
                </fieldset>
                <fieldset>
                  <legend className="mb-1 text-sm font-medium text-slate-700">ถึงวันที่</legend>
                  <ThaiDateInput label="ถึงวันที่" value={to} onChange={(value) => { setTo(value); setTypedPaid(""); }} required yearsForward={0} max={today} disabled={saving} />
                </fieldset>
                <fieldset>
                  <legend className="mb-1 text-sm font-medium text-slate-700">วันที่เงินเข้าบัญชี</legend>
                  <ThaiDateInput label="วันที่เงินเข้า" value={received} onChange={setReceived} required yearsForward={0} max={today} showToday disabled={saving} />
                </fieldset>
              </div>
              <div className="grid gap-4 md:grid-cols-2">
                <label className="text-sm font-medium text-slate-700">
                  ยอดที่โอนเข้าบัญชีจริง (บาท)
                  <input className={`${input} mt-1 text-lg`} type="number" inputMode="decimal" min="0" step="0.01" required
                    value={amount} onChange={(e) => setAmount(e.target.value)} placeholder="เช่น 8,420.50" disabled={saving} />
                </label>
                <label className="text-sm font-medium text-slate-700">
                  หมายเหตุ
                  <input className={`${input} mt-1`} value={note} maxLength={500} disabled={saving}
                    onChange={(e) => setNote(e.target.value)} placeholder="เช่น งวด 1–7 ธ.ค. เลขที่อ้างอิงในสเตทเมนต์" />
                </label>
              </div>

              {overlaps.length > 0 && (
                <p className="flex items-start gap-2 rounded-xl bg-amber-50 p-4 text-sm text-amber-900">
                  <CircleAlert className="mt-0.5 size-4 shrink-0" aria-hidden="true" />
                  <span>
                    ช่วงนี้ทับกับยอดโอนที่จับคู่ไว้แล้ว ({overlaps.map((b) => `${formatThaiDay(b.period_start)} – ${formatThaiDay(b.period_end)}`).join(", ")})
                    ถ้าลงยอดขายบางวันหลังจับคู่ไปแล้ว ให้ลบการจับคู่เดิมในประวัติด้านล่าง แล้วจับคู่ใหม่ทั้งช่วงด้วยยอดโอนเดิม เงินจะได้ไม่ถูกนับซ้ำ
                  </span>
                </p>
              )}

              {typedInRange.length > 0 && (
                <fieldset disabled={saving} className="space-y-2 rounded-xl border border-amber-200 bg-amber-50 p-4 text-sm text-slate-800">
                  <legend className="sr-only">วันที่กรอกยอดโอนเอง</legend>
                  <p>
                    ในช่วงนี้มี {typedInRange.length} วันที่กรอกยอดโอนไว้เองแล้ว รวม{" "}
                    <strong>{baht.format(typedInRange.reduce((sum, day) => sum + Number(day.payout_amount), 0))}</strong>{" "}
                    ({typedInRange.map((day) => formatThaiDay(day.sale_date)).join(", ")}) ยอดโอนก้อนนี้รวมเงินของวันเหล่านี้ด้วยไหม
                  </p>
                  <label className="flex min-h-9 items-center gap-2">
                    <input type="radio" name="typed-paid" checked={typedPaid === "included"} onChange={() => setTypedPaid("included")} />
                    รวมอยู่แล้ว ให้หักออกก่อนกระจายให้วันอื่น (ปกติเป็นแบบนี้)
                  </label>
                  <label className="flex min-h-9 items-center gap-2">
                    <input type="radio" name="typed-paid" checked={typedPaid === "separate"} onChange={() => setTypedPaid("separate")} />
                    ไม่รวม แอปโอนเงินของวันเหล่านี้แยกมาแล้ว
                  </label>
                  <p className="text-xs text-slate-600">
                    ถ้ายอดที่กรอกเองไม่ถูกต้อง ให้ลบออกจากช่องยอดโอนที่ <Link href="/sales" className="underline">บันทึกยอดขาย</Link> ก่อน วันนั้นจะมารวมในการจับคู่นี้
                  </p>
                </fieldset>
              )}

              {from && to && (
                <div className="rounded-xl border border-emerald-200 bg-emerald-50 p-4 text-sm" aria-live="polite">
                  {preview.days === 0 ? (
                    <p className="text-amber-800">ไม่มียอดขาย {CHANNEL_LABELS[channel]} ที่รอเทียบในช่วงวันที่นี้</p>
                  ) : (
                    <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
                      <div>
                        <p className="text-xs text-emerald-900">ระบบคาดไว้ ({preview.days} วัน)</p>
                        <p className="text-lg font-semibold tabular-nums">{baht.format(preview.expected)}</p>
                      </div>
                      <div>
                        <p className="text-xs text-emerald-900">ส่วนต่างจากยอดโอนจริง</p>
                        <p className={`text-lg font-semibold tabular-nums ${preview.diff !== null && preview.diff < -0.005 ? "text-red-700" : ""}`}>
                          {preview.diff === null ? "—" : signedBaht(preview.diff)}
                        </p>
                      </div>
                      <div>
                        <p className="text-xs text-emerald-900">ค่าธรรมเนียมที่ตั้งไว้ (เฉลี่ย)</p>
                        <p className="text-lg font-semibold tabular-nums">{preview.assumedFee === null ? "—" : `${percent1.format(preview.assumedFee)}%`}</p>
                      </div>
                      <div>
                        <p className="text-xs text-emerald-900">ค่าธรรมเนียมจริงที่แอปหัก</p>
                        <p className="text-lg font-semibold tabular-nums">{preview.realFee === null ? "—" : `${percent1.format(preview.realFee)}%`}</p>
                      </div>
                    </div>
                  )}
                </div>
              )}

              <button type="submit" disabled={saving || preview.days === 0 || amount === ""}
                className="min-h-11 w-full rounded-lg bg-emerald-700 px-5 py-3 text-base font-semibold text-white hover:bg-emerald-800 disabled:opacity-50 sm:w-auto">
                {saving ? "กำลังบันทึก…" : "จับคู่ยอดโอน"}
              </button>
              <p className="text-xs text-slate-600">
                ยอดโอนจะถูกกระจายให้แต่ละวันตามสัดส่วนของยอดประมาณการ เฉพาะวันที่ยังไม่ได้กรอก &quot;ยอดที่แอปโอนให้จริง&quot; เอง ·
                วันที่จับคู่แล้วจะแก้ไขไม่ได้จนกว่าจะลบการจับคู่
              </p>
            </form>

            <section className="lablarr-panel space-y-3 rounded-2xl p-5" aria-labelledby="history-title">
              <h2 id="history-title" className="text-xl font-semibold text-emerald-950">ประวัติการจับคู่</h2>
              {batches.length === 0 ? (
                <p className="text-sm text-slate-600">ยังไม่มีการจับคู่ยอดโอน</p>
              ) : (
                <div className="relative overflow-x-auto">
                  <table className="w-full min-w-[720px] text-sm">
                    <thead className="bg-slate-50 text-left text-slate-700">
                      <tr>
                        <th scope="col" className="px-3 py-2">รับเงิน</th>
                        <th scope="col" className="px-3 py-2">แอป</th>
                        <th scope="col" className="px-3 py-2">ช่วงยอดขาย</th>
                        <th scope="col" className="px-3 py-2 text-right">คาดไว้</th>
                        <th scope="col" className="px-3 py-2 text-right">โอนจริง</th>
                        <th scope="col" className="px-3 py-2 text-right">ส่วนต่าง</th>
                        <th scope="col" className="px-3 py-2"><span className="sr-only">ลบ</span></th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100 tabular-nums">
                      {batches.map((b) => {
                        const diff = Number(b.amount) - Number(b.expected_amount);
                        return (
                          <tr key={b.id}>
                            <td className="px-3 py-2">{formatThaiDate(b.received_on)}</td>
                            <td className="px-3 py-2">{CHANNEL_LABELS[b.channel]}</td>
                            <td className="px-3 py-2">
                              {formatThaiDay(b.period_start)} – {formatThaiDay(b.period_end)} ({b.day_count} วัน)
                              {b.note && <span className="block text-xs text-slate-500">{b.note}</span>}
                            </td>
                            <td className="px-3 py-2 text-right">{baht.format(Number(b.expected_amount))}</td>
                            <td className="px-3 py-2 text-right font-medium">{baht.format(Number(b.amount))}</td>
                            <td className={`px-3 py-2 text-right font-medium ${diff < -0.005 ? "text-red-700" : diff > 0.005 ? "text-emerald-800" : ""}`}>
                              {signedBaht(diff)}
                            </td>
                            <td className="px-3 py-2 text-right">
                              <button type="button" disabled={saving} onClick={() => handleDelete(b)}
                                aria-label={`ลบการจับคู่ ${CHANNEL_LABELS[b.channel]} ${formatThaiDate(b.received_on)}`}
                                className="inline-flex size-9 items-center justify-center rounded-md text-slate-500 hover:bg-red-50 hover:text-red-700 disabled:opacity-50">
                                <Trash2 className="size-4" aria-hidden="true" />
                              </button>
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              )}
            </section>
          </>
        )}
      </div>
    </main>
  );
}
