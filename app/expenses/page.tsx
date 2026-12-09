"use client";

import { useEffect, useMemo, useState } from "react";
import type { FormEvent } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { Trash2 } from "lucide-react";
import { createClient } from "@/lib/supabase/client";
import { useBangkokToday } from "@/lib/use-today";
import { ThaiDateInput } from "@/components/thai-date-input";
import {
  EXPENSE_CATEGORIES,
  EXPENSE_LABELS,
  FINANCE_MIGRATION_HINT,
  isMissingFinanceTable,
  type ExpenseCategory,
} from "@/lib/finance";

type Expense = {
  id: string;
  expense_date: string;
  category: ExpenseCategory;
  description: string;
  amount: number;
  note: string | null;
};

const baht = new Intl.NumberFormat("th-TH", { style: "currency", currency: "THB", maximumFractionDigits: 2 });
const thaiDate = new Intl.DateTimeFormat("th-TH", { day: "numeric", month: "short", year: "2-digit", timeZone: "UTC" });
const thaiMonth = new Intl.DateTimeFormat("th-TH", { month: "long", year: "numeric", timeZone: "UTC" });

function describeError(error: { code?: string; message: string }) {
  if (isMissingFinanceTable(error)) return FINANCE_MIGRATION_HINT;
  if (error.code === "42501") return "บันทึกรายจ่ายได้เฉพาะเจ้าของร้านและผู้จัดการ";
  if (/accounting period is closed/i.test(error.message)) {
    return "วันที่นี้อยู่ในงวดบัญชีที่ปิดแล้ว เพิ่ม แก้ หรือลบไม่ได้ — เจ้าของร้านเปิดงวดได้ที่หน้าบัญชีและสถิติ";
  }
  return error.message;
}

function shiftMonth(month: string, delta: number) {
  const d = new Date(`${month}-01T00:00:00Z`);
  d.setUTCMonth(d.getUTCMonth() + delta);
  return d.toISOString().slice(0, 7);
}

export default function ExpensesPage() {
  const router = useRouter();
  const supabase = useMemo(() => createClient(), []);

  const [organizationId, setOrganizationId] = useState("");
  const [allowed, setAllowed] = useState(true);
  const today = useBangkokToday();
  const [pickedMonth, setMonth] = useState(""); // YYYY-MM
  const month = pickedMonth || today.slice(0, 7);
  const [expenses, setExpenses] = useState<Expense[]>([]);

  const [pickedDate, setExpenseDate] = useState("");
  const expenseDate = pickedDate || today;
  const [category, setCategory] = useState<ExpenseCategory>("utilities");
  const [description, setDescription] = useState("");
  const [amount, setAmount] = useState("");
  const [note, setNote] = useState("");

  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const [message, setMessage] = useState("");

  // Bumped after a save or delete to re-read the month (the effect below does the fetching).
  const [reloadKey, setReloadKey] = useState(0);

  useEffect(() => {
    let cancelled = false;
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
      setOrganizationId(member.organization_id as string);
      setLoading(false);
    }

    initialize();
    return () => { cancelled = true; };
  }, [supabase, router]);

  useEffect(() => {
    if (!organizationId || !month) return;
    let cancelled = false;
    (async () => {
      const start = `${month}-01`;
      const end = `${shiftMonth(month, 1)}-01`;
      const { data, error: e } = await supabase.from("expenses")
        .select("id, expense_date, category, description, amount, note")
        .eq("organization_id", organizationId).gte("expense_date", start).lt("expense_date", end)
        .order("expense_date", { ascending: false }).order("created_at", { ascending: false });
      if (cancelled) return; // a newer month was picked while this one was loading
      if (e) { setError(describeError(e)); return; }
      setExpenses((data ?? []) as Expense[]);
    })();
    return () => { cancelled = true; };
  }, [supabase, organizationId, month, reloadKey]);

  const byCategory = useMemo(() => {
    const totals = new Map<ExpenseCategory, number>();
    for (const e of expenses) totals.set(e.category, (totals.get(e.category) ?? 0) + Number(e.amount));
    return [...totals].sort((a, b) => b[1] - a[1]);
  }, [expenses]);
  const monthTotal = expenses.reduce((s, e) => s + Number(e.amount), 0);

  async function handleAdd(event: FormEvent) {
    event.preventDefault();
    setError(""); setMessage("");
    const value = Number(amount);
    if (!description.trim() || !(value > 0) || !expenseDate) {
      setError("กรุณากรอก วันที่ รายการ และจำนวนเงิน");
      return;
    }
    setSaving(true);
    const { error: e } = await supabase.from("expenses").insert({
      organization_id: organizationId,
      expense_date: expenseDate,
      category,
      description: description.trim(),
      amount: Math.round(value * 100) / 100,
      note: note.trim() || null,
    });
    setSaving(false);
    if (e) { setError(describeError(e)); return; }
    setDescription(""); setAmount(""); setNote("");
    setMessage("บันทึกรายจ่ายแล้ว");
    const ym = expenseDate.slice(0, 7);
    if (ym !== month) setMonth(ym); else setReloadKey((k) => k + 1);
  }

  async function handleDelete(expense: Expense) {
    if (!window.confirm(`ลบรายจ่าย "${expense.description}" ${baht.format(Number(expense.amount))}?`)) return;
    const { error: e } = await supabase.from("expenses").delete().eq("id", expense.id);
    if (e) { setError(describeError(e)); return; }
    setReloadKey((k) => k + 1);
  }

  const input = "w-full rounded-lg border border-slate-300 bg-white px-3 py-2.5 text-sm";

  return (
    <main className="lablarr-workspace min-h-screen p-4 md:p-8">
      <div className="mx-auto max-w-6xl space-y-6">
        <header className="lablarr-hero rounded-3xl p-6 md:p-8">
          <h1 className="text-3xl font-bold">รายจ่ายของร้าน</h1>
          <p className="mt-2 text-sm leading-relaxed text-emerald-50">
            จดค่าใช้จ่ายที่ไม่ใช่วัตถุดิบ เช่น ค่าเช่า ค่าไฟ ค่าแก๊ส ค่าแรง ค่าโฆษณาในแอป ·
            ค่าวัตถุดิบ/บรรจุภัณฑ์ไม่ต้องจดที่นี่ (ระบบคิดจากสูตรแล้ว)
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

            <form onSubmit={handleAdd} className="space-y-3 rounded-xl border border-slate-200 bg-white p-5 shadow-sm">
              <h2 className="text-lg font-semibold text-slate-900">เพิ่มรายจ่าย</h2>
              <div className="grid gap-3 md:grid-cols-[auto_1fr_1fr_160px]">
                <fieldset>
                  <legend className="mb-1 text-sm font-medium text-slate-700">วันที่จ่าย</legend>
                  <ThaiDateInput label="วันที่จ่าย" value={expenseDate} onChange={setExpenseDate} required showToday />
                </fieldset>
                <label className="text-sm font-medium text-slate-700">
                  หมวด
                  <select className={`${input} mt-1`} value={category} onChange={(e) => setCategory(e.target.value as ExpenseCategory)}>
                    {EXPENSE_CATEGORIES.map((c) => <option key={c.value} value={c.value}>{c.label}</option>)}
                  </select>
                </label>
                <label className="text-sm font-medium text-slate-700">
                  รายการ
                  <input className={`${input} mt-1`} value={description} onChange={(e) => setDescription(e.target.value)}
                    placeholder="เช่น ค่าไฟเดือน ธ.ค." maxLength={200} required />
                </label>
                <label className="text-sm font-medium text-slate-700">
                  จำนวนเงิน (บาท)
                  <input className={`${input} mt-1 tabular-nums`} type="number" inputMode="decimal" min="0.01" step="0.01"
                    value={amount} onChange={(e) => setAmount(e.target.value)} required />
                </label>
              </div>
              <label className="block text-sm font-medium text-slate-700">
                หมายเหตุ
                <input className={`${input} mt-1`} value={note} onChange={(e) => setNote(e.target.value)} maxLength={500} />
              </label>
              <button type="submit" disabled={saving}
                className="rounded-lg bg-emerald-700 px-5 py-2.5 text-sm font-semibold text-white hover:bg-emerald-800 disabled:opacity-50">
                {saving ? "กำลังบันทึก…" : "บันทึกรายจ่าย"}
              </button>
            </form>

            <section className="space-y-4 rounded-xl border border-slate-200 bg-white p-5 shadow-sm">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div className="flex items-center gap-2">
                  <button type="button" onClick={() => setMonth((m) => shiftMonth(m, -1))}
                    className="rounded-md border border-slate-300 px-3 py-1.5 text-sm hover:bg-slate-50" aria-label="เดือนก่อน">‹</button>
                  <h2 className="min-w-40 text-center text-lg font-semibold text-slate-900">
                    {month && thaiMonth.format(new Date(`${month}-01T00:00:00Z`))}
                  </h2>
                  <button type="button" onClick={() => setMonth((m) => shiftMonth(m, 1))}
                    className="rounded-md border border-slate-300 px-3 py-1.5 text-sm hover:bg-slate-50" aria-label="เดือนถัดไป">›</button>
                </div>
                <p className="text-sm text-slate-600">รวมทั้งเดือน <strong className="text-lg tabular-nums text-slate-900">{baht.format(monthTotal)}</strong></p>
              </div>

              {byCategory.length > 0 && (
                <ul className="flex flex-wrap gap-2">
                  {byCategory.map(([cat, total]) => (
                    <li key={cat} className="rounded-full bg-slate-100 px-3 py-1 text-sm text-slate-700">
                      {EXPENSE_LABELS[cat]} <strong className="tabular-nums">{baht.format(total)}</strong>
                    </li>
                  ))}
                </ul>
              )}

              {expenses.length === 0 ? (
                <p className="text-sm text-slate-600">ยังไม่มีรายจ่ายในเดือนนี้</p>
              ) : (
                <div className="overflow-x-auto">
                  <table className="w-full min-w-[640px] text-sm">
                    <thead className="bg-slate-50 text-slate-700">
                      <tr>
                        <th scope="col" className="px-3 py-2 text-left">วันที่</th>
                        <th scope="col" className="px-3 py-2 text-left">หมวด</th>
                        <th scope="col" className="px-3 py-2 text-left">รายการ</th>
                        <th scope="col" className="px-3 py-2 text-right">จำนวนเงิน</th>
                        <th scope="col" className="px-3 py-2"><span className="sr-only">ลบ</span></th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {expenses.map((e) => (
                        <tr key={e.id}>
                          <td className="px-3 py-2 whitespace-nowrap">{thaiDate.format(new Date(`${e.expense_date}T00:00:00Z`))}</td>
                          <td className="px-3 py-2">{EXPENSE_LABELS[e.category]}</td>
                          <td className="px-3 py-2">
                            {e.description}
                            {e.note && <span className="block text-xs text-slate-500">{e.note}</span>}
                          </td>
                          <td className="px-3 py-2 text-right tabular-nums font-medium">{baht.format(Number(e.amount))}</td>
                          <td className="px-3 py-2 text-right">
                            <button type="button" onClick={() => handleDelete(e)} aria-label={`ลบ ${e.description}`}
                              className="rounded p-1 text-slate-400 hover:bg-red-50 hover:text-red-700">
                              <Trash2 className="h-4 w-4" />
                            </button>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
              <Link href="/finance" className="inline-block text-sm font-medium text-emerald-700 underline">ดูงบกำไรขาดทุน →</Link>
            </section>
          </>
        )}
      </div>
    </main>
  );
}
