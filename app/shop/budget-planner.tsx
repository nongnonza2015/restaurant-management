import Image from "next/image";
import { useEffect, useRef, useState } from "react";
import { Minus, Plus, ShoppingBag, X } from "lucide-react";
import { type Cart, FREE_DELIVERY_BOXES, MAX_QUANTITY, parsePlannerInput, planBoxes, summarize } from "@/lib/shop-cart";
import { boxes, menu, menuConfirmed } from "./catalog";
import s from "./shop.module.css";

export function baht(amount: number) {
  return `฿${amount.toLocaleString("th-TH", { maximumFractionDigits: 2 })}`;
}

export default function BudgetPlanner({ cart, onApply, onClose }: {
  cart: Cart; onApply: (next: Cart) => void; onClose: () => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const current = summarize(menu, cart);
  const [target, setTarget] = useState(String(Math.max(3, current.count + 1)));
  const [budget, setBudget] = useState(String(Math.max(300, current.grandTotal + 100)));
  const [excluded, setExcluded] = useState<string[]>([]);
  const count = parsePlannerInput(target, "boxes");
  const limit = parsePlannerInput(budget, "budget");
  const invalid = !Number.isSafeInteger(count) || count <= current.count
    ? `กรอกจำนวนเต็มอย่างน้อย ${current.count + 1} กล่อง`
    : !Number.isFinite(limit) || limit <= 0 ? "กรอกงบมากกว่า 0 บาท ทศนิยมได้ไม่เกิน 2 ตำแหน่ง" : "";
  const result = invalid ? null : planBoxes(menu, cart, count, limit, excluded);
  const proposed = result?.kind === "ready" ? summarize(menu, result.cart) : null;

  useEffect(() => {
    dialog.current?.showModal();
  }, []);

  return (
    <dialog ref={dialog} className={s.planner} onClose={onClose} aria-labelledby="planner-title"
      onClick={e => { if (e.target === e.currentTarget) dialog.current?.close(); }}>
      <div>
        <div className={s.drawerHeader}>
          <h2 id="planner-title">จัดชุดตามงบ</h2>
          <button aria-label="ปิดตัวช่วยจัดชุด" onClick={() => dialog.current?.close()}><X /></button>
        </div>
        <div className="grid gap-4 px-5 py-4">
          <p className={s.muted}>
            {current.count
              ? `มีอยู่แล้ว ${current.count} กล่อง เราจะเก็บเมนูเดิมไว้แล้วเติมให้ครบตามงบรวมทั้งตะกร้า`
              : `บอกจำนวนกล่องกับงบของทีม เราจะเลือกเมนูให้หลากหลายในงบ รวมค่าส่งแล้ว ครบ ${FREE_DELIVERY_BOXES} กล่องส่งฟรี`}
          </p>
          <div className="grid grid-cols-2 items-end gap-3">
            <div>
              <label htmlFor="target-count">จำนวนกล่องรวม</label>
              <div className={s.stepper}>
                <button aria-label="ลดจำนวนกล่อง" disabled={!Number.isFinite(count) || count <= current.count + 1}
                  onClick={() => setTarget(String(count - 1))}><Minus size={18} /></button>
                <input id="target-count" inputMode="numeric" value={target}
                  onChange={e => setTarget(e.target.value)} />
                <button aria-label="เพิ่มจำนวนกล่อง" disabled={count >= MAX_QUANTITY * boxes.length}
                  onClick={() => setTarget(String(Math.max(current.count, count || 0) + 1))}>
                  <Plus size={18} />
                </button>
              </div>
            </div>
            <label>งบรวมส่ง (บาท)
              <input className={s.field} inputMode="decimal" value={budget}
                onChange={e => setBudget(e.target.value)} />
            </label>
          </div>
          {excluded.length > 0 && (
            <div className={s.excluded}>
              <span>แตะเพื่อนำกลับ</span>
              {menu.filter(item => excluded.includes(item.id)).map(item => (
                <button key={item.id} onClick={() => setExcluded(excluded.filter(id => id !== item.id))}>
                  <Plus size={14} /> {item.name}
                </button>
              ))}
            </div>
          )}
          <div aria-live="polite" className="grid gap-3">
            {invalid && <p className={s.notice}>{invalid}</p>}
            {result?.kind === "unavailable" && (
              <p className={s.notice}>จำนวนกล่องเกินที่เมนูที่เลือกไว้จะจัดได้ ลองลดจำนวนหรือเพิ่มเมนูกลับ</p>
            )}
            {result?.kind === "over-budget" && (
              <>
                <p>งบขาดอีก <strong>{baht(result.minimum - limit)}</strong> สำหรับ {count} กล่องรวมค่าส่ง</p>
                <button className={s.secondary} onClick={() => setBudget(String(result.minimum))}>
                  ใช้งบขั้นต่ำ {baht(result.minimum)}
                </button>
              </>
            )}
            {proposed && <>
              {proposed.lines.map(({ item, quantity, subtotal }) => (
                <div key={item.id} className={s.planLine}>
                  <Image src={`/lablarr/shop/${item.id}.webp`} alt="" width={52} height={52} />
                  <div className="flex-1">
                    <strong>{item.name}</strong>
                    <p className={s.muted}>{quantity} {item.extra ? "ที่" : "กล่อง"}
                      {cart[item.id] > 0 && ` (เดิม ${cart[item.id]})`}
                    </p>
                  </div>
                  <span>{baht(subtotal)}</span>
                  {quantity > (cart[item.id] ?? 0) && (
                    <button aria-label={`ไม่เพิ่ม ${item.name}`} title="ไม่เพิ่มเมนูนี้ ลองจัดชุดใหม่"
                      onClick={() => setExcluded([...excluded, item.id])}><X size={17} /></button>
                  )}
                </div>
              ))}
              <p className={s.muted}>กด × ที่เมนูที่ไม่อยากกิน เราจะจัดชุดให้ใหม่</p>
              <div className={s.breakdown}>
                <span>ค่าอาหาร {baht(proposed.total)} + {proposed.deliveryFee ? `ค่าส่ง ${baht(proposed.deliveryFee)}` : "ส่งฟรี"}</span>
                <strong>รวม {baht(proposed.grandTotal)}</strong>
                <span>เฉลี่ย {baht(proposed.grandTotal / proposed.count)} ต่อกล่อง</span>
                <span>เหลือ {baht(limit - proposed.grandTotal)}</span>
              </div>
              {proposed.count > 1 && (proposed.deliveryFee
                ? <p className={s.muted}>ส่งที่เดียวกัน ค่าส่งเฉลี่ย {baht(proposed.deliveryFee / proposed.count)} ต่อกล่อง เพิ่มอีก {proposed.toFreeDelivery} กล่องจะส่งฟรี เปิดตะกร้าแล้วกด “แยกยอดให้เพื่อน” เพื่อดูยอดของแต่ละคน</p>
                : <p className={s.muted}>ครบ {FREE_DELIVERY_BOXES} กล่องส่งฟรี เปิดตะกร้าแล้วกด “แยกยอดให้เพื่อน” เพื่อดูยอดของแต่ละคน</p>)}
            </>}
            {!menuConfirmed && <p className={s.notice}>คำนวณจากเมนูและราคาตัวอย่าง</p>}
          </div>
        </div>
        {result?.kind === "ready" && (
          <div className={s.planAction}>
            <button className={s.primary} onClick={() => {
              dialog.current?.close();
              onApply(result.cart);
            }}>
              <ShoppingBag size={19} /> เพิ่ม {count - current.count} กล่องลงตะกร้า
            </button>
          </div>
        )}
      </div>
    </dialog>
  );
}
