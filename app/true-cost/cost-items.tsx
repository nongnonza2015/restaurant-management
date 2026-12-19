"use client";

import { useRef, useState } from "react";
import type { FormEvent } from "react";
import { Pencil, Trash2 } from "lucide-react";
import { baht } from "@/lib/format";
import type { createClient } from "@/lib/supabase/client";
import {
  BASIS_FIELDS, BASIS_LABELS, costPerBox, spend, STARTER_COST_ITEMS, type CostBasis, type CostItem, type Volume,
} from "@/lib/true-cost";

export type Item = CostItem & { id: string };
type DbError = { code?: string; message: string } | null;

type Draft = Record<"description" | "price" | "pack_qty" | "qty_used" | "note", string>
  & { basis: CostBasis; skip_if_packaged: boolean; is_estimate: boolean };

const emptyDraft: Draft = {
  description: "", basis: "month", price: "", pack_qty: "1", qty_used: "1", note: "", skip_if_packaged: false, is_estimate: false,
};
const input = "mt-1 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm";
const primary = "rounded-lg bg-emerald-700 px-5 py-2.5 text-sm font-semibold text-white hover:bg-emerald-800 disabled:opacity-50";

/** The list of things that are not in any recipe, with the form to add or correct them. */
export function CostItems({ items, volume, organizationId, supabase, saving, change }: {
  items: Item[];
  volume: Volume;
  organizationId: string;
  supabase: ReturnType<typeof createClient>;
  saving: boolean;
  /** Runs one change and reloads the list. Resolves to false when the database refused it. */
  change: (action: PromiseLike<{ error: DbError }>, done: string) => Promise<boolean>;
}) {
  const [draft, setDraft] = useState<Draft>(emptyDraft);
  const [editing, setEditing] = useState<Item | null>(null);
  const [invalid, setInvalid] = useState(false);
  const form = useRef<HTMLFormElement>(null);
  const table = () => supabase.from("true_cost_items");

  const fields = BASIS_FIELDS[draft.basis];
  const numbers = { basis: draft.basis, price: Number(draft.price), pack_qty: Number(draft.pack_qty), qty_used: Number(draft.qty_used) };
  const numbersOk = draft.price !== "" && numbers.price >= 0 && numbers.pack_qty > 0 && numbers.qty_used > 0;

  function clear() {
    setDraft(emptyDraft); setEditing(null); setInvalid(false);
  }

  function startEdit(item: Item) {
    setEditing(item); setInvalid(false);
    setDraft({
      description: item.description, basis: item.basis, note: item.note ?? "",
      price: String(item.price), pack_qty: String(item.pack_qty), qty_used: String(item.qty_used),
      skip_if_packaged: item.skip_if_packaged, is_estimate: item.is_estimate,
    });
    form.current?.scrollIntoView({ behavior: "smooth", block: "start" });
  }

  async function handleSave(event: FormEvent) {
    event.preventDefault();
    const description = draft.description.trim();
    if (!description || !numbersOk) { setInvalid(true); return; }
    setInvalid(false);
    const row = {
      ...numbers, description, note: draft.note.trim() || null,
      skip_if_packaged: draft.skip_if_packaged, is_estimate: draft.is_estimate,
    };
    const saved = await change(
      editing
        ? table().update(row).eq("id", editing.id).eq("organization_id", organizationId)
        : table().insert({ ...row, organization_id: organizationId }),
      editing ? `แก้ไข "${description}" แล้ว` : `เพิ่ม "${description}" แล้ว`,
    );
    if (saved) clear();
  }

  function addStarterItems() {
    return change(
      table().upsert(
        STARTER_COST_ITEMS.map((item) => ({ ...item, organization_id: organizationId })),
        { onConflict: "organization_id,description", ignoreDuplicates: true },
      ),
      "ใส่รายการตั้งต้นแล้ว ตรวจราคาทีละรายการแล้วแก้ให้ตรงกับที่ซื้อจริง",
    );
  }

  async function remove(item: Item) {
    if (!window.confirm(`ลบ "${item.description}" ออกจากต้นทุนแท้จริง?`)) return;
    const removed = await change(
      table().delete().eq("id", item.id).eq("organization_id", organizationId), `ลบ "${item.description}" แล้ว`);
    if (removed && editing?.id === item.id) clear();
  }

  const number = (key: "price" | "pack_qty" | "qty_used", label: string, min: string, step: string) => (
    <label className="text-sm font-medium text-slate-700">
      {label}
      <input className={input} type="number" inputMode="decimal" min={min} step={step} required value={draft[key]}
        onChange={(e) => setDraft({ ...draft, [key]: e.target.value })} />
    </label>
  );
  const tick = (key: "skip_if_packaged" | "is_estimate", label: string) => (
    <label className="flex items-center gap-2">
      <input type="checkbox" className="size-4 shrink-0 accent-emerald-800" checked={draft[key]}
        onChange={(e) => setDraft({ ...draft, [key]: e.target.checked })} />
      {label}
    </label>
  );

  return (
    <>
      <form ref={form} onSubmit={handleSave}
        className={`scroll-mt-20 space-y-3 rounded-xl border bg-white p-4 ${editing ? "border-amber-400" : "border-[#dce5d5]"}`}>
        <h3 className="font-bold text-emerald-950">{editing ? `แก้ไข “${editing.description}”` : "เพิ่มรายการ"}</h3>
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-5">
          <label className="text-sm font-medium text-slate-700 lg:col-span-2">
            ชื่อรายการ
            <input className={input} value={draft.description} maxLength={120} required placeholder="เช่น ถุงหิ้ว ค่าไฟครัว"
              onChange={(e) => setDraft({ ...draft, description: e.target.value })} />
          </label>
          <label className="text-sm font-medium text-slate-700 lg:col-span-3">
            ใช้บ่อยแค่ไหน
            <select className={input} value={draft.basis} onChange={(e) => setDraft({ ...draft, basis: e.target.value as CostBasis })}>
              {(Object.keys(BASIS_LABELS) as CostBasis[]).map((basis) => (
                <option key={basis} value={basis}>{BASIS_LABELS[basis]}</option>
              ))}
            </select>
          </label>
          {number("price", "ราคาที่ซื้อ (บาท)", "0", "0.01")}
          {number("pack_qty", fields.pack, "0.001", "0.001")}
          {number("qty_used", fields.used, "0.001", "0.001")}
          <label className="text-sm font-medium text-slate-700 sm:col-span-2">
            หมายเหตุ
            <input className={input} value={draft.note} maxLength={500} placeholder="ซื้อที่ไหน คิดมาอย่างไร"
              onChange={(e) => setDraft({ ...draft, note: e.target.value })} />
          </label>
        </div>
        <div className="flex flex-wrap gap-x-5 gap-y-2 text-sm text-slate-700">
          {tick("skip_if_packaged", "เป็นกล่องหรือช้อนส้อม (ไม่คิดซ้ำกับเมนูที่ใส่ไว้ในสูตรแล้ว)")}
          {tick("is_estimate", "เป็นค่าประมาณ")}
        </div>
        {invalid && <p role="alert" className="text-sm text-red-700">กรุณากรอกชื่อ ราคา และจำนวน โดยจำนวนต้องมากกว่า 0</p>}
        <div className="flex flex-wrap items-center gap-2">
          <button type="submit" disabled={saving} className={primary}>
            {saving ? "กำลังบันทึก…" : editing ? "บันทึกการแก้ไข" : "เพิ่มรายการ"}
          </button>
          {editing && (
            <button type="button" onClick={clear}
              className="rounded-lg border border-slate-300 bg-white px-5 py-2.5 text-sm font-medium text-slate-700 hover:bg-slate-50">
              ยกเลิก
            </button>
          )}
          {numbersOk && (
            <p className="text-sm text-slate-700">
              เท่ากับ {baht.format(spend(numbers))} {fields.per}
              {(draft.basis === "month" || draft.basis === "order") && ` เฉลี่ย ${baht.format(costPerBox(numbers, volume))} ต่อกล่อง`}
            </p>
          )}
        </div>
      </form>

      {items.length === 0 ? (
        <div className="space-y-3 rounded-xl bg-[#f7f8f0] p-4 text-sm text-slate-700">
          <p>
            ยังไม่มีรายการ เริ่มจากรายการตั้งต้น {STARTER_COST_ITEMS.length} อย่างที่หาราคาไว้ให้ได้เลย
            เช่น ถุงหิ้ว ตรายาง หมึก ค่าไฟ ค่าน้ำ ทิชชู่ แล้วค่อยแก้ตามจริง
          </p>
          <button type="button" onClick={addStarterItems} disabled={saving} className={primary}>ใส่รายการตั้งต้น</button>
        </div>
      ) : (
        <div className="relative overflow-x-auto">
          {/* On a phone the two middle columns move under the name, so the buttons stay on the screen. */}
          <table className="w-full text-sm sm:min-w-[760px] [&_td]:px-1.5 [&_th]:px-1.5 sm:[&_td]:px-3 sm:[&_th]:px-3">
            <thead className="bg-slate-50 text-slate-700">
              <tr>
                <th scope="col" className="py-2 text-left">รายการ</th>
                <th scope="col" className="hidden py-2 text-left sm:table-cell">ใช้บ่อยแค่ไหน</th>
                <th scope="col" className="hidden py-2 text-right sm:table-cell">จ่าย</th>
                <th scope="col" className="py-2 text-right">เฉลี่ยต่อกล่อง</th>
                <th scope="col" className="py-2"><span className="sr-only">จัดการ</span></th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {items.map((item) => (
                <tr key={item.id} className={editing?.id === item.id ? "bg-amber-50" : undefined}>
                  <th scope="row" className="py-2 text-left font-medium text-slate-900">
                    {item.description}
                    {item.is_estimate && <span className="ml-2 rounded-full bg-amber-100 px-2 py-0.5 text-xs font-normal text-amber-900">ค่าประมาณ</span>}
                    {!item.is_active && <span className="ml-2 rounded-full bg-slate-200 px-2 py-0.5 text-xs font-normal text-slate-700">ไม่คิด</span>}
                    <span className="mt-0.5 block text-xs font-normal text-slate-700 sm:hidden">
                      {baht.format(spend(item))} {BASIS_FIELDS[item.basis].per}
                    </span>
                    {item.note && <span className="mt-0.5 block text-xs font-normal text-slate-600">{item.note}</span>}
                  </th>
                  <td className="hidden py-2 sm:table-cell">{BASIS_LABELS[item.basis]}</td>
                  <td className="hidden whitespace-nowrap py-2 text-right tabular-nums sm:table-cell">
                    {baht.format(spend(item))}
                    <span className="block text-xs text-slate-600">{BASIS_FIELDS[item.basis].per}</span>
                  </td>
                  <td className="whitespace-nowrap py-2 text-right font-semibold tabular-nums">
                    {item.is_active ? baht.format(costPerBox(item, volume)) : "—"}
                  </td>
                  <td className="py-2 text-right sm:whitespace-nowrap">
                    <button type="button" disabled={saving}
                      onClick={() => change(
                        table().update({ is_active: !item.is_active }).eq("id", item.id).eq("organization_id", organizationId),
                        item.is_active ? `ไม่คิด "${item.description}" แล้ว` : `นำ "${item.description}" กลับมาคิดแล้ว`)}
                      aria-label={`${item.is_active ? "ไม่คิด" : "นำกลับมาคิด"} ${item.description}`}
                      className="whitespace-nowrap rounded-lg border border-slate-300 bg-white px-2 py-1.5 text-xs text-slate-700 hover:bg-slate-50 disabled:opacity-50">
                      {item.is_active ? "ไม่คิด" : "คิดด้วย"}
                    </button>
                    <button type="button" onClick={() => startEdit(item)} aria-label={`แก้ไข ${item.description}`}
                      className="rounded p-2 text-slate-500 hover:bg-emerald-50 hover:text-emerald-800">
                      <Pencil className="h-4 w-4" />
                    </button>
                    <button type="button" disabled={saving} onClick={() => remove(item)} aria-label={`ลบ ${item.description}`}
                      className="rounded p-2 text-slate-500 hover:bg-red-50 hover:text-red-700">
                      <Trash2 className="h-4 w-4" />
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </>
  );
}
