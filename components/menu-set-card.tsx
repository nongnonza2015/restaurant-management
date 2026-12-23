"use client";

import { createContext, useContext, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { Soup } from "lucide-react";
import { addWholeMenuSet } from "@/app/menu-set/actions";
import type { ImportResult } from "@/app/menu-set/import-result";

export type MenuSetOffer = { menus: number; extras: number; prepared: number; ingredients: number };

/** Set by a page that loads its own list in the browser, so that new menus appear in it right away. */
export const MenusChangedContext = createContext<(() => void) | null>(null);

/**
 * One press puts the shop's designed menus into the system. `offer` is null once the shop has any of them; the card
 * then stays only to say what was just added.
 */
export function MenuSetCard({ offer }: { offer: MenuSetOffer | null }) {
  const router = useRouter();
  const menusChanged = useContext(MenusChangedContext);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const [result, setResult] = useState<ImportResult | null>(null);

  async function add() {
    if (saving) return;
    setSaving(true); setError("");
    try {
      const reply = await addWholeMenuSet();
      if ("error" in reply) { setError(reply.error); return; }
      setResult(reply.result);
      menusChanged?.();
      router.refresh();
    } catch {
      setError("ติดต่อเซิร์ฟเวอร์ไม่ได้ กรุณาเปิดหน้านี้ใหม่เพื่อดูว่าสูตรเข้าระบบแล้วหรือยัง");
    } finally {
      setSaving(false);
    }
  }

  if (result) {
    return (
      <section role="status" className="space-y-2 rounded-2xl border border-emerald-300 bg-emerald-50 p-5 text-sm text-emerald-950">
        <p className="text-base font-bold">
          ใส่แล้ว {result.recipes_added} สูตร และวัตถุดิบใหม่ {result.ingredients_added} รายการ
        </p>
        <p>
          ทำต่อ: ดู <Link href="/recipes" className="font-semibold underline">สูตรอาหาร</Link> ·
          ตั้ง GP และราคาแต่ละแอปที่ <Link href="/sales-channels" className="font-semibold underline">ตั้งค่า GP / ราคาในแอป</Link> ·
          ใส่ค่าถุง ค่าไฟ ที่ <Link href="/true-cost" className="font-semibold underline">ต้นทุนแท้จริงต่อกล่อง</Link>
        </p>
      </section>
    );
  }
  if (!offer) return null;

  return (
    <section aria-labelledby="menu-set-card" className="lablarr-panel space-y-4 rounded-2xl border-emerald-600 p-4 sm:p-5">
      <div className="flex items-start gap-3">
        <span className="grid size-10 shrink-0 place-items-center rounded-xl bg-[#e8f2e6] text-emerald-800">
          <Soup className="size-5" aria-hidden="true" />
        </span>
        <div>
          <h2 id="menu-set-card" className="text-lg font-bold text-emerald-950 sm:text-xl">สูตรของร้านพร้อมใส่เข้าระบบแล้ว</h2>
          <p className="mt-0.5 text-sm text-slate-700">
            {offer.menus} เมนู ของเพิ่ม {offer.extras} อย่าง และของเตรียมล่วงหน้า {offer.prepared} อย่าง พร้อมวัตถุดิบ {offer.ingredients} รายการ
            วิธีทำ ต้นทุน โภชนาการ ราคาขาย และราคาในแอป ของที่ร้านมีอยู่แล้วจะไม่ถูกแก้
          </p>
          <p className="mt-1 text-sm text-slate-600">ราคาวัตถุดิบเป็นราคาประเมิน พอรับของเข้าคลัง ระบบจะใช้ราคาที่ซื้อจริงแทนเอง</p>
        </div>
      </div>
      {error && <p role="alert" className="rounded-lg bg-red-50 p-3 text-sm text-red-700">{error}</p>}
      <div className="flex flex-wrap items-center gap-x-5 gap-y-2">
        <button type="button" onClick={add} disabled={saving}
          className="min-h-12 rounded-xl bg-emerald-800 px-6 text-base font-semibold text-white hover:bg-emerald-900 disabled:cursor-not-allowed disabled:opacity-50">
          {saving ? "กำลังใส่…" : "ใส่สูตรทั้งหมดเข้าระบบ"}
        </button>
        <Link href="/menu-set" className="inline-flex min-h-10 items-center text-sm font-semibold text-emerald-800 underline">ดูสูตรหรือเลือกทีละเมนู</Link>
      </div>
    </section>
  );
}
