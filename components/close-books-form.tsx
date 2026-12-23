"use client";

import { useMemo, useState } from "react";
import { useRouter } from "next/navigation";
import { Lock, LockOpen } from "lucide-react";
import { createClient } from "@/lib/supabase/client";
import { formatThaiDate } from "@/lib/format";

type Option = { value: string; label: string };

function describe(error: { code?: string; message: string }) {
  if (error.code === "42501") return "เฉพาะเจ้าของร้านเท่านั้นที่ปิดหรือเปิดงวดบัญชีได้";
  if (error.code === "42883" || error.code === "PGRST202" || error.code === "42P01" || error.code === "PGRST205") {
    return "ยังปิดงวดไม่ได้ กรุณารันไฟล์ 202612090014_audit_log_and_period_close.sql ใน Supabase (SQL Editor) ก่อน";
  }
  return error.message;
}

/**
 * Close the books "through" a month end: sales days and expenses dated on or before it can no longer be
 * added, edited or deleted. Owners can move or lift the date; managers only see it.
 */
export function CloseBooksForm({ organizationId, closedThrough, options, canEdit }: {
  organizationId: string;
  closedThrough: string | null;
  options: Option[];
  canEdit: boolean;
}) {
  const router = useRouter();
  const supabase = useMemo(() => createClient(), []);
  const [choice, setChoice] = useState(options[0]?.value ?? "");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  async function apply(date: string | null) {
    const label = options.find((o) => o.value === date)?.label ?? "";
    const question = date === null
      ? "เปิดงวดบัญชีทั้งหมด?\nยอดขายและรายจ่ายทุกวันจะแก้ไขได้อีกครั้ง"
      : `ปิดงวดบัญชี${label}?\nหลังปิด จะเพิ่ม แก้ หรือลบยอดขายและรายจ่ายที่มีวันที่ภายในงวดนี้ไม่ได้ (เจ้าของร้านเปิดงวดใหม่ได้ภายหลัง)`;
    const reopens = date !== null && closedThrough !== null && date < closedThrough
      ? `\n\nตอนนี้ปิดไว้ถึง ${formatThaiDate(closedThrough)} ถ้าทำต่อ วันที่หลัง ${formatThaiDate(date)} จะเปิดให้แก้ไขได้อีกครั้ง` : "";
    if (!window.confirm(question + reopens)) return;
    setBusy(true); setError("");
    const { error: failed } = await supabase.rpc("set_accounting_lock", { p_organization_id: organizationId, p_closed_through: date });
    setBusy(false);
    if (failed) { setError(describe(failed)); return; }
    router.refresh();
  }

  return (
    <section id="close" aria-labelledby="close-title" className="lablarr-panel scroll-mt-4 space-y-3 rounded-2xl p-5">
      <div className="flex items-start gap-3">
        <span className={`grid size-10 shrink-0 place-items-center rounded-xl ${closedThrough ? "bg-[#e8f2e6] text-emerald-800" : "bg-[#f8eedc] text-amber-900"}`}>
          {closedThrough ? <Lock className="size-5" aria-hidden="true" /> : <LockOpen className="size-5" aria-hidden="true" />}
        </span>
        <div>
          <h2 id="close-title" className="text-lg font-bold text-emerald-950">ปิดงวดบัญชี</h2>
          <p className="mt-0.5 text-sm text-slate-600">
            {closedThrough
              ? <>ปิดงวดถึงวันที่ <strong>{formatThaiDate(closedThrough)}</strong> — ยอดขายและรายจ่ายที่มีวันที่ภายในงวดนี้แก้ไขไม่ได้</>
              : "ยังไม่ได้ปิดงวด ทุกวันที่ยังแก้ไขได้ — ปิดงวดหลังส่งตัวเลขให้นักบัญชีเพื่อไม่ให้ตัวเลขเปลี่ยนภายหลัง"}
          </p>
        </div>
      </div>

      {canEdit ? (
        <div className="flex flex-wrap items-end gap-3">
          <label className="text-sm font-medium text-slate-700">
            ปิดงวดถึง
            <select className="mt-1 block rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm" value={choice}
              disabled={busy} onChange={(e) => setChoice(e.target.value)}>
              {options.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
            </select>
          </label>
          <button type="button" disabled={busy || !choice} onClick={() => apply(choice)}
            className="min-h-10 rounded-lg bg-emerald-800 px-4 text-sm font-semibold text-white hover:bg-emerald-900 disabled:opacity-50">
            {busy ? "กำลังบันทึก…" : "ปิดงวด"}
          </button>
          {closedThrough && (
            <button type="button" disabled={busy} onClick={() => apply(null)}
              className="min-h-10 rounded-lg border border-slate-300 bg-white px-4 text-sm font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-50">
              เปิดงวดทั้งหมด
            </button>
          )}
        </div>
      ) : (
        <p className="text-xs text-slate-500">เฉพาะเจ้าของร้านเท่านั้นที่ปิดหรือเปิดงวดได้</p>
      )}
      {error && <p role="alert" className="text-sm text-red-700">{error}</p>}
    </section>
  );
}
