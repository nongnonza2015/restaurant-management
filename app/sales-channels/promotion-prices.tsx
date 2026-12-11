import { useEffect, useState } from "react";
import type { FormEvent } from "react";
import { ThaiDateInput } from "@/components/thai-date-input";
import { CHANNEL_LABELS, SALES_CHANNELS, isMissingFeature, type SalesChannel } from "@/lib/finance";
import { baht, formatThaiDate } from "@/lib/format";
import { readAll } from "@/lib/read-all";
import type { createClient } from "@/lib/supabase/client";
import { useBangkokToday } from "@/lib/use-today";

type Promotion = {
  id: string;
  recipe_id: string;
  channel: SalesChannel;
  start_date: string;
  end_date: string;
  price: number;
  recipe: { name: string } | null;
};
type Draft = {
  id: string | null;
  recipeId: string;
  channel: SalesChannel;
  start: string | null;
  end: string | null;
  price: string;
};

const tableName = "menu_price_promotions";
const columns = "id, recipe_id, channel, start_date, end_date, price, recipe:menu_recipes(name)";
const migrationHint = "กรุณารันไฟล์ 202612110001_menu_price_promotions.sql ใน Supabase (SQL Editor) เพื่อเปิดใช้ราคาโปรโมชัน";
const emptyDraft: Draft = { id: null, recipeId: "", channel: "lineman", start: null, end: null, price: "" };
const input = "min-h-11 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-base sm:text-sm";

function promotionError(error: { code?: string }) {
  if (isMissingFeature(error)) return migrationHint;
  if (error.code === "23P01") return "ช่วงวันที่ซ้อนกับราคาโปรของเมนูและช่องทางนี้ กรุณาเลือกวันใหม่หรือแก้รายการเดิม";
  if (error.code === "PGRST116") return "รายการนี้อาจถูกลบแล้ว กรุณาโหลดหน้าใหม่";
  return "บันทึกการเปลี่ยนแปลงราคาโปรไม่สำเร็จ กรุณาลองอีกครั้ง";
}

export function PromotionPrices({ organizationId, menus, supabase }: {
  organizationId: string;
  menus: { recipe_id: string; recipe_name: string }[];
  supabase: ReturnType<typeof createClient>;
}) {
  const today = useBangkokToday();
  const [promotions, setPromotions] = useState<Promotion[] | null>(null);
  const [loadError, setLoadError] = useState("");
  const [draft, setDraft] = useState(emptyDraft);
  const [busy, setBusy] = useState(false);
  const [feedback, setFeedback] = useState<{ text: string; error: boolean } | null>(null);
  const start = draft.start ?? today;
  const end = draft.end ?? today;
  const editing = promotions?.find((promotion) => promotion.id === draft.id);
  const editingClosedMenu = editing && !menus.some((menu) => menu.recipe_id === editing.recipe_id);

  useEffect(() => {
    let cancelled = false;
    async function load() {
      try {
        const rows = await readAll<Promotion>((from, to) => supabase.from(tableName).select(columns, { count: "exact" })
          .eq("organization_id", organizationId).order("start_date", { ascending: false }).order("id")
          .range(from, to).overrideTypes<Promotion[], { merge: false }>());
        if (!cancelled) setPromotions(rows);
      } catch (error) {
        if (cancelled) return;
        setLoadError(isMissingFeature(error as { code?: string }) ? migrationHint : "โหลดราคาโปรโมชันไม่สำเร็จ กรุณาโหลดหน้าใหม่");
      }
    }

    load();
    return () => { cancelled = true; };
  }, [organizationId, supabase]);

  async function handleSave(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!promotions || busy) return;
    const price = Number(draft.price);
    if (!draft.recipeId || !start || !end) {
      setFeedback({ text: "กรุณาเลือกเมนูและระบุวันเริ่มกับวันสิ้นสุด", error: true });
      return;
    }
    if (end < start) {
      setFeedback({ text: "วันสิ้นสุดต้องตรงกับหรืออยู่หลังวันเริ่ม", error: true });
      return;
    }
    if (draft.price === "" || !(price >= 0 && price <= 999999)) {
      setFeedback({ text: "กรุณากรอกราคาตั้งแต่ 0 ถึง 999,999 บาท", error: true });
      return;
    }

    setBusy(true);
    setFeedback(null);
    const values = { recipe_id: draft.recipeId, channel: draft.channel, start_date: start, end_date: end, price };
    const mutation = draft.id
      ? supabase.from(tableName).update(values).eq("organization_id", organizationId).eq("id", draft.id)
      : supabase.from(tableName).insert({ ...values, organization_id: organizationId });
    const { data, error } = await mutation.select(columns).single().overrideTypes<Promotion, { merge: false }>();
    setBusy(false);
    if (error) {
      setFeedback({ text: promotionError(error), error: true });
      return;
    }

    setPromotions((rows) => [data, ...(rows ?? []).filter((row) => row.id !== data.id)]
      .sort((a, b) => b.start_date.localeCompare(a.start_date) || a.id.localeCompare(b.id)));
    setDraft(emptyDraft);
    setFeedback({ text: "บันทึกราคาโปรโมชันแล้ว", error: false });
  }

  function beginEdit(row: Promotion) {
    setDraft({ id: row.id, recipeId: row.recipe_id, channel: row.channel, start: row.start_date, end: row.end_date, price: String(row.price) });
    setFeedback(null);
    document.getElementById("promotion-menu")?.focus();
  }

  async function handleDelete(row: Promotion) {
    const name = row.recipe?.name ?? "เมนูนี้";
    if (busy || !window.confirm("ลบราคาโปรของ " + name + " ใน " + CHANNEL_LABELS[row.channel] + "?")) return;
    setBusy(true);
    setFeedback(null);
    const { error } = await supabase.from(tableName).delete()
      .eq("organization_id", organizationId).eq("id", row.id).select("id").single();
    setBusy(false);
    if (error) {
      setFeedback({ text: promotionError(error), error: true });
      return;
    }

    setPromotions((rows) => (rows ?? []).filter((promotion) => promotion.id !== row.id));
    if (draft.id === row.id) setDraft(emptyDraft);
    setFeedback({ text: "ลบราคาโปรโมชันแล้ว", error: false });
  }

  return (
    <section id="promotion-prices" className="lablarr-panel scroll-mt-4 space-y-4 rounded-2xl p-5" aria-labelledby="promotion-prices-heading">
      <div>
        <h2 id="promotion-prices-heading" className="text-lg font-semibold text-slate-900">ราคาโปรโมชันตามช่วงวันที่</h2>
        <p className="mt-1 text-sm text-slate-600">
          ระบบเติมราคาโปรให้รายการใหม่ในหน้าบันทึกยอดขาย ตั้งแต่วันเริ่มถึงวันสิ้นสุด และใช้ราคาปกติเมื่อพ้นช่วง
          ราคาที่ตั้งมีผลในระบบร้านนี้
        </p>
      </div>
      {loadError ? (
        <p role="alert" className="rounded-lg bg-amber-50 p-3 text-sm text-amber-900">{loadError}</p>
      ) : promotions === null ? (
        <p role="status" className="text-sm text-slate-600">กำลังโหลดราคาโปรโมชัน…</p>
      ) : (
        <>
          {feedback && (
            <p role={feedback.error ? "alert" : "status"} className={feedback.error
              ? "rounded-lg bg-red-50 p-3 text-sm text-red-700"
              : "rounded-lg bg-emerald-50 p-3 text-sm text-emerald-800"}>
              {feedback.text}
            </p>
          )}
          {(menus.length > 0 || editing) ? (
            <form onSubmit={handleSave} className="grid gap-3 rounded-xl border border-slate-200 p-4 md:grid-cols-2 xl:grid-cols-3">
              <label className="space-y-1 text-sm font-medium text-slate-700">
                <span>เมนู</span>
                <select id="promotion-menu" value={draft.recipeId}
                  onChange={(event) => setDraft({ ...draft, recipeId: event.target.value })}
                  className={input} required disabled={busy}>
                  <option value="">เลือกเมนู</option>
                  {editingClosedMenu && <option value={editing.recipe_id}>{editing.recipe?.name ?? "เมนูที่ปิดขาย"}</option>}
                  {menus.map((menu) => <option key={menu.recipe_id} value={menu.recipe_id}>{menu.recipe_name}</option>)}
                </select>
              </label>
              <label className="space-y-1 text-sm font-medium text-slate-700">
                <span>ช่องทางขาย</span>
                <select value={draft.channel}
                  onChange={(event) => setDraft({ ...draft, channel: event.target.value as SalesChannel })}
                  className={input} disabled={busy}>
                  {SALES_CHANNELS.map((channel) => <option key={channel} value={channel}>{CHANNEL_LABELS[channel]}</option>)}
                </select>
              </label>
              <label className="space-y-1 text-sm font-medium text-slate-700">
                <span>ราคาโปรต่อจาน (บาท)</span>
                <input value={draft.price} onChange={(event) => setDraft({ ...draft, price: event.target.value })}
                  type="number" inputMode="decimal" min="0" max="999999" step="0.01" required className={input} disabled={busy} />
              </label>
              <div className="space-y-1">
                <span className="text-sm font-medium text-slate-700">วันเริ่มโปร</span>
                <ThaiDateInput label="วันเริ่มโปร" value={start} onChange={(date) => setDraft({ ...draft, start: date })}
                  required showToday disabled={busy} />
              </div>
              <div className="space-y-1">
                <span className="text-sm font-medium text-slate-700">วันสิ้นสุดโปร</span>
                <ThaiDateInput label="วันสิ้นสุดโปร" value={end} onChange={(date) => setDraft({ ...draft, end: date })}
                  required showToday disabled={busy} />
              </div>
              <div className="flex flex-wrap items-start gap-2 self-start md:col-span-2 xl:col-span-1 xl:self-center">
                <button type="submit" disabled={busy}
                  className="min-h-11 rounded-lg bg-emerald-700 px-4 py-2 text-sm font-semibold text-white hover:bg-emerald-800 disabled:opacity-50">
                  {draft.id ? "บันทึกการแก้ไขราคาโปร" : "บันทึกราคาโปร"}
                </button>
                {draft.id && (
                  <button type="button" disabled={busy} onClick={() => { setDraft(emptyDraft); setFeedback(null); }}
                    className="min-h-11 rounded-lg px-3 py-2 text-sm font-medium text-slate-700 hover:bg-slate-100 disabled:opacity-50">
                    ยกเลิก
                  </button>
                )}
              </div>
            </form>
          ) : (
            <p className="text-sm text-slate-600">เพิ่มเมนูที่เปิดขายจากหน้าสูตรอาหารก่อนตั้งราคาโปร</p>
          )}
          {promotions.length === 0 ? (
            <p className="text-sm text-slate-600">ยังไม่มีราคาโปรโมชัน</p>
          ) : (
            <ul className="divide-y divide-slate-200" aria-label="รายการราคาโปรโมชัน">
              {promotions.map((row) => {
                const name = row.recipe?.name ?? menus.find((menu) => menu.recipe_id === row.recipe_id)?.recipe_name ?? "เมนูที่ปิดขาย";
                const status = !today ? null : today < row.start_date ? "รอเริ่ม" : today <= row.end_date ? "กำลังใช้" : "สิ้นสุดแล้ว";
                return (
                  <li key={row.id} className="flex flex-wrap items-center justify-between gap-2 py-3 text-sm">
                    <div>
                      <p className="font-medium text-slate-900">{name} · {CHANNEL_LABELS[row.channel]} · {baht.format(row.price)}</p>
                      <p className="mt-1 text-slate-600">
                        {formatThaiDate(row.start_date)} – {formatThaiDate(row.end_date)}{status && <> · {status}</>}
                      </p>
                    </div>
                    <div className="flex gap-1">
                      <button type="button" disabled={busy} onClick={() => beginEdit(row)} aria-label={"แก้ราคาโปร " + name}
                        className="min-h-11 rounded-lg px-3 text-emerald-800 hover:bg-emerald-50 disabled:opacity-50">แก้ไข</button>
                      <button type="button" disabled={busy} onClick={() => handleDelete(row)} aria-label={"ลบราคาโปร " + name}
                        className="min-h-11 rounded-lg px-3 text-red-700 hover:bg-red-50 disabled:opacity-50">ลบ</button>
                    </div>
                  </li>
                );
              })}
            </ul>
          )}
        </>
      )}
    </section>
  );
}
