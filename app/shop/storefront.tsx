"use client";

import Image from "next/image";
import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import {
  ArrowDown, ArrowRight, Beef, Bike, Bookmark, Check, Copy, Drumstick, Fish,
  Leaf, LayoutGrid, MapPin, MessageCircle, Minus, Plus, Salad, Search,
  ShoppingBag, ShoppingBasket, Sparkles, Star, Trash2, UsersRound, X,
} from "lucide-react";
import { SHOP_NAME } from "@/lib/brand";
import {
  type Cart, changeQuantity, DELIVERY_FEE, formatOrder, lineOrderUrl, matchesDish, MAX_QUANTITY, readCart, splitDelivery, summarize,
} from "@/lib/shop-cart";
import { type Dish, logo, menu, menuConfirmed, zones } from "./catalog";
import BudgetPlanner, { baht } from "./budget-planner";
import s from "./shop.module.css";

const categories = [
  ["ทั้งหมด", LayoutGrid], ["ไก่", Drumstick], ["หมู", Beef],
  ["ทะเล", Fish], ["สลัด", Salad],
] as const;

const storageKey = menuConfirmed ? "lablarr-cart" : "lablarr-preview-cart";
function subscribeToCart(refresh: () => void) {
  window.addEventListener("storage", refresh);
  window.addEventListener("lablarr-cart-change", refresh);
  return () => {
    window.removeEventListener("storage", refresh);
    window.removeEventListener("lablarr-cart-change", refresh);
  };
}

function storedCart(key: string) {
  try {
    return localStorage.getItem(key);
  } catch {
    return null;
  }
}

function useStoredBoxes(key: string) {
  const saved = useSyncExternalStore(subscribeToCart, () => storedCart(key), () => null);
  const [inMemory, setInMemory] = useState<Cart | null>(null);
  const cart = inMemory ?? readCart(saved, menu);

  function update(next: Cart) {
    try {
      // Store only menu IDs and quantities, never addresses or notes.
      localStorage.setItem(key, JSON.stringify(next));
      setInMemory(null);
      window.dispatchEvent(new Event("lablarr-cart-change"));
    } catch {
      setInMemory(next);
    }
  }
  return { cart, update, temporary: inMemory !== null };
}

function Brand() {
  return (
    <a href="#home" className={s.brand}>
      <span className={s.logo} aria-hidden="true">
        {logo && <Image src={logo} alt="" width={46} height={46} />}
      </span>
      {SHOP_NAME}
    </a>
  );
}

function Quantity({ item, quantity, adjust }: {
  item: Dish; quantity: number; adjust: (id: string, delta: number) => void;
}) {
  return (
    <div className={s.quantity}>
      {quantity > 0 && (
        <>
          <button aria-label={`ลด ${item.name}`} onClick={() => adjust(item.id, -1)}>
            {quantity === 1 ? <Trash2 size={17} /> : <Minus size={18} />}
          </button>
          <span>{quantity}</span>
        </>
      )}
      <button aria-label={`เพิ่ม ${item.name}`} disabled={quantity >= MAX_QUANTITY}
        onClick={() => adjust(item.id, 1)}>
        <Plus size={21} />
      </button>
    </div>
  );
}

type CopyStatus = { message: string; manual: boolean } | null;
type CopyProps = { status: CopyStatus; onCopy: (status: CopyStatus) => void };

function CopyMessage({ message, label, success, status, onCopy }: CopyProps & {
  message: string; label: string; success: string;
}) {
  const current = status?.message === message;

  async function copy() {
    try {
      await navigator.clipboard.writeText(message);
      onCopy({ message, manual: false });
    } catch {
      onCopy({ message, manual: true });
    }
  }

  return (
    <>
      <button className={s.secondary} onClick={copy} aria-live="polite">
        {current && !status.manual
          ? <><Check size={18} /> {success}</>
          : <><Copy size={18} /> {label}</>}
      </button>
      {current && status.manual && (
        <label>เลือกข้อความด้านล่างแล้วคัดลอก
          <textarea className={s.field} rows={5} readOnly value={message} onFocus={e => e.target.select()} />
        </label>
      )}
    </>
  );
}

type OrderProps = { summary: ReturnType<typeof summarize>; shopUrl: string | null };

// Keep the address and note only for the lifetime of a non-empty cart. Removing
// the last box (also from another tab) unmounts this form and clears both.
function Checkout({ summary, lineId, shopUrl }: OrderProps & { lineId: string | null }) {
  const [area, setArea] = useState("");
  const [note, setNote] = useState("");
  const [status, onCopy] = useState<CopyStatus>(null);
  const order = formatOrder(summary, area, note);
  const message = menuConfirmed ? order : `[สอบถามจากเมนูและราคาตัวอย่าง]\n${order}`;
  useEffect(() => {
    if (!status || status.manual) return;
    const timer = window.setTimeout(() => onCopy(null), 3000);
    return () => window.clearTimeout(timer);
  }, [status]);

  return (
    <>
      <label>ชื่ออาคารและจุดรับอาหาร
        <input className={s.field} value={area} maxLength={100} autoComplete="off"
          onChange={e => setArea(e.target.value)} placeholder="เช่น อาคาร A ประตูหน้าล็อบบี้ ฝั่งพหลโยธิน" />
        <span className={s.muted}>ส่งโซน{zones.join(" • ")}</span>
      </label>
      <label>ฝากบอกครัว (ถ้ามี)
        <input className={s.field} value={note} maxLength={150} autoComplete="off"
          onChange={e => setNote(e.target.value)} placeholder="เช่น แยกน้ำจิ้ม" />
      </label>
      <div aria-live="polite" className="grid gap-2">
        <div className="flex justify-between"><span>ค่าอาหาร {summary.count} กล่อง</span> {baht(summary.total)}</div>
        <div className="flex justify-between"><span>ค่าจัดส่ง</span> {baht(summary.deliveryFee)}</div>
        <div className="flex items-center justify-between text-lg font-bold">
          <span>{menuConfirmed ? "ยอดรวม" : "ยอดรวมโดยประมาณ"}</span> {baht(summary.grandTotal)}
        </div>
        {summary.count > 1 && <p className={s.muted}>เฉลี่ย {baht(summary.grandTotal / summary.count)} ต่อกล่อง รวมค่าส่งแล้ว</p>}
        {!menuConfirmed && <p className={s.notice}>เมนูและราคาตัวอย่าง โปรดรอร้านแจ้งราคาจริง</p>}
      </div>
      <p className={s.muted}>{lineId
        ? `กดส่งข้อความถึง ${lineId} ใน LINE แล้วรอร้านยืนยันเมนู ราคา และจุดจัดส่ง`
        : "LINE จะเปิดให้เลือกผู้รับเอง กรุณาเลือกแชตร้านลับแลแล้วกดส่ง ร้านจะยืนยันเมนู ราคา และจุดจัดส่งอีกครั้ง"}</p>
      <a className={s.primary} href={lineOrderUrl(lineId, message)}
        target="_blank" rel="noreferrer">
        <MessageCircle size={20} /> {lineId ? "สั่งผ่าน LINE ร้าน" : "แชร์รายการผ่าน LINE"}
      </a>
      <CopyMessage message={message} label="คัดลอกรายการ" success="คัดลอกรายการแล้ว" status={status} onCopy={onCopy} />
      {summary.count > 1 && <GroupBill summary={summary} shopUrl={shopUrl} status={status} onCopy={onCopy} />}
    </>
  );
}

function GroupBill({ summary, shopUrl, status, onCopy }: OrderProps & CopyProps) {
  const lines = splitDelivery(summary).map(({ name, quantity, satang }) =>
    `${name} × ${quantity} กล่อง · กล่องละ ${baht(satang / 100)}`
  );
  const message = [
    `${SHOP_NAME} · ${menuConfirmed ? "" : "ราคาตัวอย่าง · "}หารค่าส่ง ${baht(summary.deliveryFee)} ตามจำนวนกล่องแล้ว`,
    ...lines,
    `รวม ${summary.count} กล่อง ${baht(summary.grandTotal)}`,
    ...(shopUrl && menuConfirmed ? [`ดูเมนู ${shopUrl}#menu`] : []),
  ].join("\n");
  return (
    <details className={s.bill}>
      <summary>หารค่าส่งกับเพื่อน</summary>
      <div className="grid gap-2 pt-2">
        <p className={s.muted}>ราคาต่อกล่องรวมส่วนแบ่งค่าส่งแล้ว เศษสตางค์จะบวกให้กล่องแรก ๆ กล่องละ 1 สตางค์</p>
        {lines.map(line => <p key={line}>{line}</p>)}
        <CopyMessage message={message} label="คัดลอกยอดให้เพื่อน" success="คัดลอกยอดให้เพื่อนแล้ว" status={status} onCopy={onCopy} />
      </div>
    </details>
  );
}

export default function Storefront({ lineId, shopUrl }: { lineId: string | null; shopUrl: string | null }) {
  const [category, setCategory] = useState("ทั้งหมด");
  const [query, setQuery] = useState("");
  const { cart, update, temporary } = useStoredBoxes(storageKey);
  const saved = useStoredBoxes(`${storageKey}-favorite`);
  const [planning, setPlanning] = useState(false);
  const dialog = useRef<HTMLDialogElement>(null);

  // On Back/Forward between #menu and #how the page stays mounted.
  // Close overlays so they don't cover the section the browser navigated to.
  useEffect(() => {
    function closePanels() {
      dialog.current?.close();
      setPlanning(false);
    }
    window.addEventListener("popstate", closePanels);
    return () => window.removeEventListener("popstate", closePanels);
  }, []);

  const summary = summarize(menu, cart);
  const favorite = summarize(menu, saved.cart);
  const isFavorite = favorite.count > 0 && menu.every(({ id }) => cart[id] === saved.cart[id]);
  const canRepeat = favorite.lines.every(({ item, quantity }) => (cart[item.id] ?? 0) + quantity <= MAX_QUANTITY);
  function adjust(id: string, delta: number) {
    update(changeQuantity(cart, id, delta));
  }
  function openCart() {
    dialog.current?.showModal();
    dialog.current?.scrollTo(0, 0);
  }
  function repeatFavorite() {
    if (!canRepeat) return;
    const next = { ...cart };
    for (const { item, quantity } of favorite.lines) {
      next[item.id] = (cart[item.id] ?? 0) + quantity;
    }
    update(next);
    openCart();
  }
  const visible = menu.filter(item =>
    (category === "ทั้งหมด" || item.category === category) &&
    matchesDish(item, query),
  );

  return (
    <div id="home" className={s.shop}>
      <header className={s.header}>
        <div className={s.wrap}>
          <Brand />
          <nav aria-label="หน้าร้าน">
            <a href="#home">หน้าแรก</a>
            <a href="#menu">เมนูอาหาร</a>
            <a href="#how">วิธีสั่งซื้อ</a>
          </nav>
          <a href="#how" className={s.location}><MapPin size={18} /> โซนเกษตร</a>
          <button className={s.cartButton} onClick={openCart}
            aria-haspopup="dialog">
            <ShoppingBag size={19} /> ตะกร้า <span aria-live="polite">{summary.count}</span>
            {summary.count > 0 && <b title="รวมค่าส่งแล้ว">{baht(summary.grandTotal)}</b>}
          </button>
        </div>
      </header>

      <main>
        <section className={s.hero}>
          <Image src="/lablarr/shop/hero.webp" alt="" fill preload sizes="(max-width: 600px) 137vw, 100vw" />
          <div className={s.wrap}>
            <div className={s.eyebrow}><Leaf size={19} /> อาหารคลีนส่งถึงออฟฟิศ</div>
            <h1>กินดี กินอร่อย<br /><span>ไม่ต้องเข้าครัว</span></h1>
            <p>งานแน่นแค่ไหน มื้อนี้ลับแลทำให้<br />สั่งได้ตั้งแต่ 1 กล่อง ค่าส่ง {DELIVERY_FEE} บาทต่อออเดอร์</p>
            <div className={s.actions}>
              <a href="#menu" className={s.primary}>เลือกมื้อนี้ <ArrowDown size={20} /></a>
              <button className={s.team} aria-haspopup="dialog" onClick={() => setPlanning(true)}>
                <UsersRound size={20} /> สั่งกับเพื่อน
              </button>
            </div>
            <a className={s.zoneLink} href="#how"><MapPin size={16} /> {zones.join(" • ")}</a>
          </div>
        </section>

        <section className={s.wrap} id="menu" aria-labelledby="menu-title">
          <div className={s.menuHeader}>
            <h2 id="menu-title">มื้อนี้กินอะไรดี</h2>
            {!menuConfirmed && <span className={s.notice}>เมนูและราคาตัวอย่าง</span>}
            <div className={s.tools}>
              <label className={s.search}>
                <Search size={20} />
                <input type="search" aria-label="ค้นหาเมนู" placeholder="เมนูหรือรสชาติ"
                  value={query} onChange={e => setQuery(e.target.value)} />
              </label>
              <button className={s.planButton} aria-haspopup="dialog" onClick={() => setPlanning(true)}>
                <Sparkles size={18} /> จัดชุดตามงบ
              </button>
            </div>
          </div>
          {favorite.count > 0 && (
            <div className={s.favorite}>
              <div className="flex-1">
                <strong className="flex items-center gap-2">
                  <Bookmark fill="currentColor" size={17} /> ชุดประจำ · {favorite.count} กล่อง
                </strong>
                <p className={s.muted}>{favorite.lines.map(({ item, quantity }) =>
                  `${item.name} × ${quantity}`).join(" · ")}</p>
                {!canRepeat && <p>ใส่ได้ไม่เกิน {MAX_QUANTITY} กล่องต่อเมนู</p>}
                {saved.temporary && <p>เบราว์เซอร์ปิดการบันทึก ชุดนี้จะอยู่จนถึงตอนรีเฟรช</p>}
              </div>
              <div className="flex flex-wrap items-center gap-3">
                <button className={s.secondary} disabled={!canRepeat} onClick={repeatFavorite}>
                  <Plus size={17} /> {summary.count ? "เพิ่มอีกชุด" : "ใส่ตะกร้า"} {baht(favorite.total)}
                </button>
                <button className="p-2" aria-label="ลบชุดประจำ" onClick={() => saved.update({})}><Trash2 size={18} /></button>
              </div>
            </div>
          )}
          <div role="group" aria-label="หมวดอาหาร" className={s.filters}>
            {categories.map(([name, Icon]) => (
              <button key={name} aria-pressed={category === name} onClick={() => setCategory(name)}>
                <Icon size={18} /> {name}
              </button>
            ))}
          </div>
          <div className={s.grid}>
            {visible.map(item => (
              <article key={item.id} className={s.card}>
                <div className={s.photo}>
                  <Image src={`/lablarr/shop/${item.id}.webp`} alt={item.name} fill
                    sizes="(max-width: 600px) 90vw, (max-width: 900px) 45vw, 380px" />
                  {item.featured && <span><Star size={14} fill="currentColor" /> แนะนำ</span>}
                </div>
                <div className={s.cardBody}>
                  <h3>{item.name}</h3>
                  <p className={s.muted}>{item.description}</p>
                  <div className="mt-auto flex items-center justify-between pt-4">
                    <span><strong>฿{item.price}</strong> / กล่อง</span>
                    <Quantity item={item} quantity={cart[item.id] ?? 0} adjust={adjust} />
                  </div>
                </div>
              </article>
            ))}
          </div>
          {!visible.length && (
            <div className={s.empty} role="status">
              <Search size={32} /> ไม่พบเมนูที่ตรงกัน
              <button className={s.secondary} onClick={() => { setQuery(""); setCategory("ทั้งหมด"); }}>
                ดูเมนูทั้งหมด
              </button>
            </div>
          )}
        </section>

        <section id="how" className={s.how}>
          <div className={s.wrap}>
            <h2>สั่งมื้ออร่อยไปออฟฟิศ</h2>
            <div className={s.grid}>
              <div><ShoppingBasket /><h3>1. เลือกมื้อที่ชอบ</h3><p>กด + เพื่อใส่ตะกร้า ถ้ามีเมนูโปรด กดบันทึกเป็นชุดประจำไว้สั่งซ้ำในวันงานยุ่งได้เลย</p></div>
              <div><MapPin /><h3>2. นัดรับที่อาคาร</h3><p>ระบุชื่ออาคารและจุดรับ เช่น ล็อบบี้ชั้น 1 เราส่งย่าน{zones.join(" • ")}</p></div>
              <div><Bike /><h3>3. ยืนยันกับร้านทาง LINE</h3><p>สั่งตรงไม่บวกค่า GP ค่าส่ง {DELIVERY_FEE} บาทต่อออเดอร์ ส่งรายการแล้วรอร้านยืนยันราคาและเวลาส่งก่อนชำระเงิน</p></div>
            </div>
          </div>
        </section>
      </main>
      <footer className={s.wrap}>
        <strong>{SHOP_NAME}</strong>
        <a href="#home" className="flex items-center gap-2">กลับด้านบน <ArrowDown size={16} className="rotate-180" /></a>
      </footer>

      {summary.count > 0 && (
        <div className={s.quickCart}>
          <button onClick={openCart} aria-haspopup="dialog">
            <ShoppingBag size={21} />
            <strong>ดูตะกร้า · {summary.count} กล่อง</strong>
            <span>รวมส่ง {baht(summary.grandTotal)}</span>
          </button>
        </div>
      )}

      {planning && (
        <BudgetPlanner cart={cart} onClose={() => setPlanning(false)}
          onApply={next => { update(next); openCart(); }} />
      )}

      <dialog ref={dialog} className={s.drawer} aria-labelledby="cart-title"
        onClick={e => { if (e.target === e.currentTarget) dialog.current?.close(); }}>
        <div className="min-h-full">
          <div className={s.drawerHeader}>
            <h2 id="cart-title">ตะกร้าของคุณ ({summary.count})</h2>
            <button aria-label="ปิดตะกร้า" onClick={() => dialog.current?.close()}><X /></button>
          </div>
          {!summary.count ? (
            <div className={s.empty}>
              <ShoppingBag size={42} strokeWidth={1.4} /> ยังไม่มีอาหารในตะกร้า
              {favorite.count > 0 && (
                <button className={s.secondary} onClick={repeatFavorite}>
                  <Bookmark size={18} /> ใช้ชุดประจำ {favorite.count} กล่อง
                </button>
              )}
              <a href="#menu" className={s.primary} onClick={() => dialog.current?.close()}>เลือกเมนู <ArrowRight size={18} /></a>
            </div>
          ) : (
            <div className="grid gap-5 px-5 pb-8 pt-3">
              {summary.lines.map(({ item, quantity, subtotal }) => (
                <div className={s.line} key={item.id}>
                  <Image src={`/lablarr/shop/${item.id}.webp`} width={72} height={72} alt="" />
                  <div className="min-w-0 flex-1">
                    <strong>{item.name}</strong>
                    <div className="mt-2 flex items-center justify-between">
                      <Quantity item={item} quantity={quantity} adjust={adjust} />
                      ฿{subtotal}
                    </div>
                  </div>
                </div>
              ))}
              <div className="flex flex-wrap items-center justify-between gap-2">
                <button className={s.save} onClick={() => saved.update(isFavorite ? {} : cart)}
                  aria-pressed={isFavorite}>
                  <Bookmark size={17} fill={isFavorite ? "currentColor" : "none"} />
                  {isFavorite ? "บันทึกชุดประจำแล้ว" : favorite.count ? "บันทึกแทนชุดเดิม" : "บันทึกเป็นชุดประจำ"}
                </button>
                <button className="px-2 py-2 text-sm underline" onClick={() => update({})}>ล้างตะกร้า</button>
                {temporary && <p className={s.notice}>บันทึกตะกร้าในเครื่องไม่ได้ รายการจะหายเมื่อรีเฟรช</p>}
                {saved.temporary && <p className={s.notice}>เบราว์เซอร์ปิดการบันทึก ชุดนี้จะอยู่จนถึงตอนรีเฟรช</p>}
              </div>
              <Checkout summary={summary} lineId={lineId} shopUrl={shopUrl} />
            </div>
          )}
        </div>
      </dialog>
    </div>
  );
}
