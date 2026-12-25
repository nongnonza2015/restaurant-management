"use client";

import Image from "next/image";
import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import {
  ArrowDown, ArrowRight, Beef, Bike, Bookmark, Carrot, Check, CirclePlus, Clock, Copy, Drumstick, Dumbbell, Fish, Flame,
  HandHeart, Heart, LayoutGrid, MapPin, MessageCircle, Minus, Phone, Plus, Salad, Search, ShoppingBag, ShoppingBasket,
  Smartphone, Sparkles, Star, Tag, Trash2, Truck, UsersRound, X,
} from "lucide-react";
import { SHOP_NAME } from "@/lib/brand";
import type { LineShop } from "@/lib/line-oa";
import {
  addToCart, type Cart, changeQuantity, DELIVERY_FEE, DELIVERY_TERMS, dropLonelyExtras, FREE_DELIVERY_BOXES, formatOrder,
  deliverySelection, hasBox, lineOrderUrl, matchesDish, MAX_QUANTITY, ORDER_DAYS, parseCartParam, readCart,
  splitDelivery, summarize,
} from "@/lib/shop-cart";
import { useBangkokTime, useBangkokToday } from "@/lib/use-today";
import {
  boxes, categoryBySlug, deliverySlots, type Dish, EXTRAS, extras, logo, menu, menuConfirmed, zones,
} from "./catalog";
import { faq } from "./faq";
import { CONCEPT, findSet, type MealSet, OCCASIONS, SETS, setSummary } from "./sets";
import BudgetPlanner, { baht } from "./budget-planner";
import s from "./shop.module.css";

const ALL = "ทั้งหมด";
const categories = [
  [ALL, LayoutGrid], ["ไก่", Drumstick], ["หมู", Beef], ["ทะเล", Fish], ["สลัด", Salad], ["ผัก / ไข่", Carrot],
  [EXTRAS, CirclePlus],
] as const;
const occasionIcons = { self: Heart, team: UsersRound, elders: HandHeart } as const;
const noteIdeas = ["ไม่เผ็ด", "ขอรสไม่เผ็ด ลดเค็ม", "แยกน้ำจิ้ม", "ไม่รับช้อนส้อม"];
const quantityLimit = `เพิ่มไม่ได้เพราะเกิน ${MAX_QUANTITY} ต่อเมนู กรุณาลดจำนวนในตะกร้าก่อน`;
const questions = faq({ fee: DELIVERY_FEE, freeBoxes: FREE_DELIVERY_BOXES, zones, slots: deliverySlots, days: ORDER_DAYS });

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
    // Extras go into a box: removing the last box takes them out too.
    const kept = dropLonelyExtras(next, menu);
    try {
      // Store only menu IDs and quantities, never addresses or notes.
      localStorage.setItem(key, JSON.stringify(kept));
      setInMemory(null);
      window.dispatchEvent(new Event("lablarr-cart-change"));
    } catch {
      setInMemory(kept);
    }
  }
  return { cart, update, temporary: inMemory !== null };
}

// Links from the LINE OA open this page with ?category=, ?set= or ?cart=. The page is prerendered, so read the
// address after hydration (like useBangkokToday) instead of useSearchParams, which would need a Suspense boundary.
const URL_CHANGE = "lablarr-url-change";
function subscribeToUrl(refresh: () => void) {
  window.addEventListener("popstate", refresh);
  window.addEventListener(URL_CHANGE, refresh);
  return () => {
    window.removeEventListener("popstate", refresh);
    window.removeEventListener(URL_CHANGE, refresh);
  };
}
function useSearch() {
  return useSyncExternalStore(subscribeToUrl, () => window.location.search, () => "");
}
function forgetParam(name: string) {
  const url = new URL(window.location.href);
  url.searchParams.delete(name);
  window.history.replaceState(null, "", `${url.pathname}${url.search}${url.hash}`);
  window.dispatchEvent(new Event(URL_CHANGE));
}

const addFriendUrl = (lineId: string) => `https://line.me/R/ti/p/${encodeURIComponent(lineId)}`;
const picture = (item: { id: string }) => `/lablarr/shop/${item.id}.webp`;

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

function Quantity({ item, quantity, adjust, locked = false }: {
  item: Dish; quantity: number; adjust: (id: string, delta: number) => void; locked?: boolean;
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
      <button aria-label={`เพิ่ม ${item.name}`} disabled={quantity >= MAX_QUANTITY || locked}
        title={locked ? "เลือกข้าวกล่องก่อน แล้วค่อยเพิ่มของใส่ในกล่อง" : undefined}
        onClick={() => adjust(item.id, 1)}>
        <Plus size={21} />
      </button>
    </div>
  );
}

function Facts({ kcal, protein, prefix = "" }: { kcal: number; protein: number; prefix?: string }) {
  return (
    <p className={s.facts}>
      {prefix && <span>{prefix}</span>}
      <span><Flame size={14} aria-hidden="true" /> ~{kcal} kcal</span>
      <span><Dumbbell size={14} aria-hidden="true" /> โปรตีน ~{protein} ก.</span>
    </p>
  );
}

function FreeDelivery({ summary }: { summary: ReturnType<typeof summarize> }) {
  if (!summary.count) return null;
  const done = !summary.toFreeDelivery;
  return (
    <div className="grid gap-2" aria-live="polite">
      <p className={s.freeHint} data-done={done || undefined}>
        <Truck size={18} aria-hidden="true" />
        {done
          ? `ครบ ${FREE_DELIVERY_BOXES} กล่องแล้ว ส่งฟรี`
          : `สั่งอีก ${summary.toFreeDelivery} กล่อง ส่งฟรี (ประหยัด ${baht(DELIVERY_FEE)})`}
      </p>
      <span className={s.freeBar} data-done={done || undefined}>
        <i style={{ width: `${Math.min(100, (summary.count / FREE_DELIVERY_BOXES) * 100)}%` }} />
      </span>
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

/** The shop's details, the same ones the LINE OA answers with (lib/line-shop-info.ts). What is not known yet is left out. */
type ShopContact = Omit<LineShop, "name">;
const telephone = (phone: string) => `tel:${phone.replace(/[^\d+]/g, "")}`;

function Contact({ contact: { phone, mapUrl, address, hours, apps }, lineId }: { contact: ShopContact; lineId: string | null }) {
  const onApps = apps.filter(app => app.url);
  return (
    <section id="contact" className={s.contact} aria-labelledby="contact-title">
      <h3 id="contact-title">ติดต่อร้าน</h3>
      {hours && <p><Clock size={20} aria-hidden="true" /> {hours}</p>}
      {phone && <p><Phone size={20} aria-hidden="true" /> <a href={telephone(phone)}>{phone}</a></p>}
      {address && <p><MapPin size={20} aria-hidden="true" /> <span>{address}</span></p>}
      {onApps.length > 0 && (
        <p><Smartphone size={20} aria-hidden="true" /> <span>สั่งในแอป {onApps.map(({ name, url }) =>
          <a key={name} href={url!} target="_blank" rel="noreferrer">{name}</a>)}</span></p>
      )}
      <div>
        {phone && <a className={s.secondary} href={telephone(phone)}><Phone size={18} aria-hidden="true" /> โทรหาร้าน</a>}
        {mapUrl && <a className={s.secondary} href={mapUrl} target="_blank" rel="noreferrer"><MapPin size={18} aria-hidden="true" /> เปิดแผนที่</a>}
        {lineId && (
          <a className={`${s.primary} ${s.lineButton}`} href={addFriendUrl(lineId)} target="_blank" rel="noreferrer">
            <MessageCircle size={20} aria-hidden="true" /> เพิ่มเพื่อน LINE ร้าน {lineId}
          </a>
        )}
      </div>
    </section>
  );
}

type OrderProps = { summary: ReturnType<typeof summarize>; shopUrl: string | null };

// Keep the address, time and note only for the lifetime of a non-empty cart. Removing
// the last box (also from another tab) unmounts this form and clears them.
function Checkout({ summary, lineId, shopUrl, set }: OrderProps & { lineId: string | null; set: MealSet | null }) {
  const today = useBangkokToday();
  const now = useBangkokTime();
  const [area, setArea] = useState("");
  const [note, setNote] = useState("");
  const [day, setDay] = useState("");
  const [slot, setSlot] = useState("");
  const [status, onCopy] = useState<CopyStatus>(null);
  const { days, available, expiredDay, when } = deliverySelection(deliverySlots, day, slot, today, now);
  const order = when === null ? "" : formatOrder(summary, area, note, when);
  const message = menuConfirmed ? order : `[สอบถามจากเมนูและราคาตัวอย่าง]\n${order}`;
  const picked = note.split(" · ").map(part => part.trim()).filter(Boolean);
  // A set may come with a message for the kitchen (the elders' set: not spicy, less salt). It is filled in once, and
  // the customer can change or remove it.
  const [notedSet, setNotedSet] = useState<MealSet | null>(null);
  if (set !== notedSet) {
    setNotedSet(set);
    if (set?.note && !picked.includes(set.note)) addNote(set.note);
  }
  useEffect(() => {
    if (!status || status.manual) return;
    const timer = window.setTimeout(() => onCopy(null), 3000);
    return () => window.clearTimeout(timer);
  }, [status]);

  function addNote(idea: string) {
    const text = [...picked, idea].join(" · ");
    if (text.length <= 150) setNote(text);
  }
  function toggleIdea(idea: string) {
    if (picked.includes(idea)) setNote(picked.filter(part => part !== idea).join(" · "));
    else addNote(idea);
  }

  return (
    <>
      <label>ชื่ออาคารและจุดรับอาหาร
        <input className={s.field} value={area} maxLength={100} autoComplete="off"
          onChange={e => setArea(e.target.value)} placeholder="เช่น อาคาร A ประตูหน้าล็อบบี้ ฝั่งพหลโยธิน" />
        <span className={s.muted}>ส่งโซน{zones.join(" • ")}</span>
      </label>
      <div className={s.when}>
        <label>วันที่อยากรับ
          <select className={s.field} value={day} onChange={e => {
            setDay(e.target.value);
            if (expiredDay && !e.target.value) setSlot("");
          }} disabled={!days.length}>
            <option value="">ยังไม่ระบุ</option>
            {expiredDay && <option value={day} disabled>เลยเวลารับแล้ว</option>}
            {days.map(option => <option key={option.value} value={option.value}>{option.label}</option>)}
          </select>
        </label>
        <label>ช่วงเวลา
          <select className={s.field} value={slot} onChange={e => setSlot(e.target.value)} disabled={expiredDay}>
            <option value="">ยังไม่ระบุ</option>
            {slot && !available.includes(slot) && <option value={slot} disabled>{slot} (ผ่านแล้ว)</option>}
            {available.map(option => <option key={option} value={option}>{option}</option>)}
          </select>
        </label>
      </div>
      <label>ฝากบอกครัว (ถ้ามี)
        <input className={s.field} value={note} maxLength={150} autoComplete="off"
          onChange={e => setNote(e.target.value)} placeholder="เช่น แยกน้ำจิ้ม" />
      </label>
      <div className={s.noteIdeas} role="group" aria-label="ข้อความที่ใช้บ่อย">
        {noteIdeas.map(idea => (
          <button key={idea} type="button" aria-pressed={picked.includes(idea)} onClick={() => toggleIdea(idea)}>{idea}</button>
        ))}
      </div>
      <div aria-live="polite" className="grid gap-2">
        <div className="flex justify-between gap-3">
          <span>ค่าอาหาร {summary.count} กล่อง{summary.extraCount ? ` + ของเพิ่ม ${summary.extraCount} ที่` : ""}</span>
          {baht(summary.total)}
        </div>
        <div className="flex justify-between">
          <span>ค่าจัดส่ง</span>
          {summary.deliveryFee ? baht(summary.deliveryFee) : <strong className={s.free}>ส่งฟรี</strong>}
        </div>
        <div className="flex items-center justify-between text-lg font-bold">
          <span>{menuConfirmed ? "ยอดรวม" : "ยอดรวมโดยประมาณ"}</span> {baht(summary.grandTotal)}
        </div>
        {summary.count > 1 && <p className={s.muted}>เฉลี่ย {baht(summary.grandTotal / summary.count)} ต่อกล่อง รวมค่าส่งแล้ว</p>}
        {!menuConfirmed && <p className={s.notice}>เมนูและราคาตัวอย่าง โปรดรอร้านแจ้งราคาจริง</p>}
      </div>
      {when === null ? (
        <div role="alert" className="grid gap-2">
          <p className={s.notice}>เลยเวลารับที่เลือกไว้แล้ว กรุณาเลือกวันหรือช่วงเวลาใหม่ก่อนส่งรายการ</p>
          <button className={s.secondary} onClick={() => { setDay(""); setSlot(""); }}>ยังไม่ระบุวันและเวลา</button>
        </div>
      ) : (
        <>
          <p className={s.muted}>{lineId
            ? `กดส่งข้อความถึง ${lineId} ใน LINE แล้วรอร้านยืนยันเมนู ราคา เวลา และจุดจัดส่ง`
            : "LINE จะเปิดให้เลือกผู้รับเอง กรุณาเลือกแชตร้านลับแลแล้วกดส่ง ร้านจะยืนยันเมนู ราคา เวลา และจุดจัดส่งอีกครั้ง"}</p>
          <a className={s.primary} href={lineOrderUrl(lineId, message)}
            target="_blank" rel="noreferrer">
            <MessageCircle size={20} /> {lineId ? "สั่งผ่าน LINE ร้าน" : "แชร์รายการผ่าน LINE"}
          </a>
          <CopyMessage message={message} label="คัดลอกรายการ" success="คัดลอกรายการแล้ว" status={status} onCopy={onCopy} />
        </>
      )}
      {summary.count > 1 && <GroupBill summary={summary} shopUrl={shopUrl} status={status} onCopy={onCopy} />}
    </>
  );
}

function GroupBill({ summary, shopUrl, status, onCopy }: OrderProps & CopyProps) {
  const shared = summary.deliveryFee > 0;
  const lines = splitDelivery(summary).map(({ name, quantity, satang, extra }) => {
    const unit = extra ? "ที่" : "กล่อง";
    return `${name} × ${quantity} ${unit} · ${unit}ละ ${baht(satang / 100)}`;
  });
  const message = [
    `${SHOP_NAME} · ${menuConfirmed ? "" : "ราคาตัวอย่าง · "}${shared
      ? `หารค่าส่ง ${baht(summary.deliveryFee)} ตามจำนวนกล่องแล้ว`
      : `ส่งฟรี (ครบ ${FREE_DELIVERY_BOXES} กล่อง) ราคาตามเมนู`}`,
    ...lines,
    `รวม ${summary.count} กล่อง${summary.extraCount ? ` และของเพิ่ม ${summary.extraCount} ที่` : ""} ${baht(summary.grandTotal)}`,
    ...(shopUrl && menuConfirmed ? [`ดูเมนู ${shopUrl}#menu`] : []),
  ].join("\n");
  return (
    <details className={s.bill}>
      <summary>แยกยอดให้เพื่อน</summary>
      <div className="grid gap-2 pt-2">
        <p className={s.muted}>{shared
          ? "ราคาต่อกล่องรวมส่วนแบ่งค่าส่งแล้ว เศษสตางค์จะบวกให้กล่องแรก ๆ กล่องละ 1 สตางค์ ของเพิ่มคิดราคาเต็มให้คนที่สั่ง"
          : "ส่งฟรีแล้ว แต่ละคนจ่ายตามราคาเมนู ของเพิ่มคิดให้คนที่สั่ง"}</p>
        {lines.map(line => <p key={line}>{line}</p>)}
        <CopyMessage message={message} label="คัดลอกยอดให้เพื่อน" success="คัดลอกยอดให้เพื่อนแล้ว" status={status} onCopy={onCopy} />
      </div>
    </details>
  );
}

function SetCard({ set, highlighted, children }: { set: MealSet; highlighted: boolean; children: React.ReactNode }) {
  const summary = setSummary(set, menu);
  return (
    <article id={`set-${set.id}`} className={s.setCard} aria-current={highlighted || undefined}>
      <span className={s.goal}>{set.goal}</span>
      <h3>{set.name}</h3>
      <p>{set.pitch}</p>
      <ul className={s.setDishes} aria-label={`เมนูใน${set.name}`}>
        {summary.lines.map(({ dish, quantity }) => (
          <li key={dish.id}>
            <Image src={picture(dish)} alt="" width={40} height={40} />
            {dish.name}{quantity > 1 && ` × ${quantity}`}
          </li>
        ))}
      </ul>
      <dl className={s.benefits}>
        {set.ingredients.map(ingredient => (
          <div key={ingredient.name}>
            <dt>{ingredient.name} <span>({ingredient.found})</span></dt>
            <dd>{ingredient.why}</dd>
          </div>
        ))}
      </dl>
      <p className={s.disclaimer}>({set.disclaimer})</p>
      <Facts kcal={summary.kcal} protein={summary.protein} prefix="เฉลี่ยกล่องละ" />
      <div className={s.setFoot}>
        <div>
          <strong>{baht(summary.total)}</strong>{" "}
          <span>{summary.boxes} กล่อง · {summary.boxes >= FREE_DELIVERY_BOXES ? "ส่งฟรี" : `+ ค่าส่ง ${DELIVERY_FEE} บาท`}</span>
        </div>
        {children}
      </div>
    </article>
  );
}

export default function Storefront({ lineId, shopUrl, contact }: {
  lineId: string | null; shopUrl: string | null; contact: ShopContact;
}) {
  const params = new URLSearchParams(useSearch());
  const [picked, setPicked] = useState<string | null>(null);
  const linkCategory = categoryBySlug(params.get("category"));
  const category = picked ?? linkCategory ?? ALL;
  const highlighted = findSet(params.get("set"))?.id ?? null;
  const cartLink = params.get("cart");
  const [query, setQuery] = useState("");
  const { cart, update, temporary } = useStoredBoxes(storageKey);
  const saved = useStoredBoxes(`${storageKey}-favorite`);
  const [planning, setPlanning] = useState(false);
  const [lastSet, setLastSet] = useState<MealSet | null>(null);
  // LINE's "จัดชุดให้ทีม" opens /shop?plan=team#for with the planner already open.
  const planFromLink = params.get("plan") === "team";
  const dialog = useRef<HTMLDialogElement>(null);

  // On Back/Forward between sections the page stays mounted.
  // Close overlays so they don't cover the section the browser navigated to.
  useEffect(() => {
    function closePanels() {
      dialog.current?.close();
      setPlanning(false);
    }
    window.addEventListener("popstate", closePanels);
    return () => window.removeEventListener("popstate", closePanels);
  }, []);

  // Also show the linked order when a chat app has dropped the #menu fragment.
  useEffect(() => {
    if (cartLink && !window.location.hash) document.getElementById("menu")?.scrollIntoView();
    else if (highlighted) document.getElementById(`set-${highlighted}`)?.scrollIntoView({ block: "center" });
  }, [cartLink, highlighted]);

  const summary = summarize(menu, cart);
  const favorite = summarize(menu, saved.cart);
  const isFavorite = favorite.count > 0 && menu.every(({ id }) => cart[id] === saved.cart[id]);
  const repeated = addToCart(cart, Object.entries(saved.cart));
  const boxInCart = hasBox(cart, menu);
  const linkedCart = parseCartParam(cartLink, menu);
  const fromLine = summarize(menu, linkedCart);
  const combined = addToCart(cart, Object.entries(linkedCart));
  const sameOrder = fromLine.count > 0 && menu.every(({ id }) => cart[id] === linkedCart[id]);
  // The set the customer added last, for as long as all of it is in the cart. Once a box is taken out it is forgotten,
  // so a note the customer has removed does not come back with that box.
  const setInCart = lastSet?.dishes.every(([id, quantity]) => (cart[id] ?? 0) >= quantity) ? lastSet : null;
  if (lastSet && !setInCart) setLastSet(null);

  function adjust(id: string, delta: number) {
    update(changeQuantity(cart, id, delta));
  }
  function openCart() {
    dialog.current?.showModal();
    dialog.current?.scrollTo(0, 0);
  }
  function repeatFavorite() {
    if (!repeated) return;
    update(repeated);
    openCart();
  }
  function setButton(set: MealSet | undefined, label?: string) {
    if (!set) return null;
    const next = addToCart(cart, set.dishes);
    return (
      <>
        <button className={label ? s.secondary : s.primary} disabled={!next} onClick={() => {
          if (!next) return;
          update(next);
          setLastSet(set);
          openCart();
        }}>
          {label ?? <><ShoppingBag size={18} /> ใส่ตะกร้าทั้งเซต</>}
        </button>
        {!next && <p className={s.notice}>{quantityLimit}</p>}
      </>
    );
  }
  function takeLineCart(next?: Cart) {
    if (next) update(next);
    forgetParam("cart");
    openCart();
  }
  function chooseCategory(name: string) {
    setPicked(name);
    if (linkCategory) forgetParam("category");
  }

  const visible = boxes.filter(item =>
    (category === ALL || item.category === category) && matchesDish(item, query));
  const visibleExtras = extras.filter(item =>
    (category === ALL || category === EXTRAS) && matchesDish(item, query));

  return (
    <div id="home" className={s.shop}>
      <header className={s.header}>
        <div className={s.wrap}>
          <Brand />
          <nav aria-label="หน้าร้าน">
            <a href="#home">หน้าแรก</a>
            <a href="#sets">เซตใส่ใจ</a>
            <a href="#menu">เมนูอาหาร</a>
            <a href="#how">วิธีสั่งซื้อ</a>
            <a href="#contact">ติดต่อร้าน</a>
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
        {contact.promotion && (
          <p className={s.promotion}><Tag size={18} aria-hidden="true" /> {contact.promotion}</p>
        )}

        <section className={s.hero}>
          <Image src="/lablarr/shop/hero.webp" alt="" fill preload sizes="(max-width: 600px) 137vw, 100vw" />
          <div className={s.wrap}>
            <div className={s.eyebrow}><Heart size={19} /> {CONCEPT.name}</div>
            <h1>คิดเรื่องกินมันเหนื่อย<br /><span>ให้เราเต็มใจคิดแทนคุณ</span></h1>
            <p>ข้าวกล่องรสไทยที่อยากกินทุกวัน ไม่ต้องคลีนจัด<br />บอกแคลอรีและโปรตีนทุกเมนู สั่งได้ตั้งแต่ 1 กล่อง</p>
            <span className={s.freePill}><Truck size={18} aria-hidden="true" /> สั่งครบ {FREE_DELIVERY_BOXES} กล่อง ส่งฟรี</span>
            <div className={s.actions}>
              <a href="#menu" className={s.primary}>เลือกมื้อนี้ <ArrowDown size={20} /></a>
              <a href="#sets" className={s.team}><Sparkles size={20} /> ให้เราคิดแทน</a>
              <button className={s.team} aria-haspopup="dialog" onClick={() => setPlanning(true)}>
                <UsersRound size={20} /> สั่งให้ทีม
              </button>
            </div>
            <a className={s.zoneLink} href="#how"><MapPin size={16} /> {zones.join(" • ")}</a>
          </div>
        </section>

        <section id="for" className={s.occasions} aria-labelledby="for-title">
          <div className={s.wrap}>
            <h2 id="for-title">วันนี้สั่งให้ใคร</h2>
            <div className={s.occasionGrid}>
              {OCCASIONS.map(occasion => {
                const Icon = occasionIcons[occasion.id];
                const { action } = occasion;
                return (
                  <article key={occasion.id}>
                    <Icon aria-hidden="true" />
                    <h3>{occasion.who}</h3>
                    <span className={s.care}>{occasion.care}</span>
                    <p>{occasion.text}</p>
                    {action.kind === "sets"
                      ? <a className={s.secondary} href="#sets">{occasion.button} <ArrowRight size={17} /></a>
                      : action.kind === "planner"
                        ? <button className={s.secondary} aria-haspopup="dialog" onClick={() => setPlanning(true)}>{occasion.button}</button>
                        : setButton(findSet(action.id), occasion.button)}
                  </article>
                );
              })}
            </div>
          </div>
        </section>

        <section id="sets" className={`${s.wrap} ${s.sets}`} aria-labelledby="sets-title">
          <h2 id="sets-title">เซตใส่ใจ ให้เราคิดแทน</h2>
          <p className={s.setsIntro}>
            เลือกตามที่อยากดูแล แล้วกดใส่ตะกร้าทีเดียวทั้งเซต แต่ละเซตบอกว่ามีส่วนผสมอะไรและช่วยเรื่องอะไรโดยทั่วไป
            ราคาเท่ากับรวมราคาแต่ละกล่อง เซต {FREE_DELIVERY_BOXES} กล่องส่งฟรี
          </p>
          <div className={s.setGrid}>
            {SETS.map(set => <SetCard key={set.id} set={set} highlighted={set.id === highlighted}>{setButton(set)}</SetCard>)}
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
          {cartLink && (
            <div className={s.linkCart} role="status">
              <MessageCircle size={22} aria-hidden="true" />
              <div className="min-w-0 flex-1">
                {fromLine.count ? (
                  <>
                    <strong>รายการจาก LINE · {fromLine.count} กล่อง{fromLine.extraCount ? ` + ของเพิ่ม ${fromLine.extraCount} ที่` : ""}</strong>
                    <p className={s.muted}>{fromLine.lines.map(({ item, quantity }) => `${item.name} × ${quantity}`).join(" · ")}</p>
                    {sameOrder && <p>มีรายการเดียวกันในตะกร้าแล้ว</p>}
                    {!combined && <p>{quantityLimit}</p>}
                  </>
                ) : <p>เปิดรายการจาก LINE ไม่ได้ กรุณาเลือกเมนูอีกครั้ง</p>}
              </div>
              {sameOrder && <button className={s.primary} onClick={() => takeLineCart()}>ดูตะกร้าเดิม</button>}
              {fromLine.count > 0 && combined && (
                <button className={sameOrder ? s.secondary : s.primary} onClick={() => takeLineCart(combined)}>
                  <ShoppingBag size={18} /> {summary.count ? `เพิ่มเป็น ${summary.count + fromLine.count} กล่อง` : "ใส่ตะกร้า"}
                </button>
              )}
              {!combined && !sameOrder && <button className={s.primary} onClick={openCart}>แก้ไขตะกร้า</button>}
              <button className="p-2" aria-label="ไม่ใช้รายการจาก LINE" onClick={() => forgetParam("cart")}><X size={18} /></button>
            </div>
          )}
          {favorite.count > 0 && (
            <div className={s.favorite}>
              <div className="flex-1">
                <strong className="flex items-center gap-2">
                  <Bookmark fill="currentColor" size={17} /> ชุดประจำ · {favorite.count} กล่อง
                </strong>
                <p className={s.muted}>{favorite.lines.map(({ item, quantity }) =>
                  `${item.name} × ${quantity}`).join(" · ")}</p>
                {!repeated && <p>{quantityLimit}</p>}
                {saved.temporary && <p>เบราว์เซอร์ปิดการบันทึก ชุดนี้จะอยู่จนถึงตอนรีเฟรช</p>}
              </div>
              <div className="flex flex-wrap items-center gap-3">
                <button className={s.secondary} disabled={!repeated} onClick={repeatFavorite}>
                  <Plus size={17} /> {summary.count ? "เพิ่มอีกชุด" : "ใส่ตะกร้า"} {baht(favorite.total)}
                </button>
                <button className="p-2" aria-label="ลบชุดประจำ" onClick={() => saved.update({})}><Trash2 size={18} /></button>
              </div>
            </div>
          )}
          <div role="group" aria-label="หมวดอาหาร" className={s.filters}>
            {categories.map(([name, Icon]) => (
              <button key={name} aria-pressed={category === name} onClick={() => chooseCategory(name)}>
                <Icon size={18} /> {name}
              </button>
            ))}
          </div>
          {visible.length > 0 && (
            <div className={s.grid}>
              {visible.map(item => (
                <article key={item.id} className={s.card}>
                  <div className={s.photo}>
                    <Image src={picture(item)} alt={item.illustration ? `ภาพวาด ${item.name}` : item.name} fill
                      sizes="(max-width: 600px) 90vw, (max-width: 900px) 45vw, 380px" />
                    {item.featured && <span><Star size={14} fill="currentColor" /> แนะนำ</span>}
                    {item.illustration && <em>ภาพประกอบ</em>}
                  </div>
                  <div className={s.cardBody}>
                    <h3>{item.name}</h3>
                    <p className={s.muted}>{item.description}</p>
                    <Facts kcal={item.kcal} protein={item.protein} />
                    <div className="mt-auto flex items-center justify-between pt-4">
                      <span><strong>฿{item.price}</strong> / กล่อง</span>
                      <Quantity item={item} quantity={cart[item.id] ?? 0} adjust={adjust} />
                    </div>
                  </div>
                </article>
              ))}
            </div>
          )}
          {visibleExtras.length > 0 && (
            <div className={s.extras} aria-labelledby="extras-title">
              <h3 id="extras-title">ของเพิ่มใส่ในกล่อง</h3>
              <p className={s.muted}>{boxInCart
                ? "ใส่ในกล่องเดียวกับข้าวที่สั่งไว้ ไม่นับเป็นกล่องและไม่เพิ่มค่าส่ง"
                : "เลือกข้าวกล่องก่อน แล้วค่อยเพิ่มไข่ ข้าว หรืออกไก่ใส่ในกล่องเดียวกัน"}</p>
              <ul>
                {visibleExtras.map(item => (
                  <li key={item.id} className={s.extraRow}>
                    <Image src={picture(item)} alt="" width={56} height={56} />
                    <div>
                      <strong>{item.name}</strong>
                      <span className={s.muted}>฿{item.price} / ที่ · ~{item.kcal} kcal · โปรตีน ~{item.protein} ก.</span>
                    </div>
                    <Quantity item={item} quantity={cart[item.id] ?? 0} adjust={adjust} locked={!boxInCart} />
                  </li>
                ))}
              </ul>
            </div>
          )}
          {!visible.length && !visibleExtras.length ? (
            <div className={s.empty} role="status">
              <Search size={32} /> ไม่พบเมนูที่ตรงกัน
              <button className={s.secondary} onClick={() => { setQuery(""); chooseCategory(ALL); }}>
                ดูเมนูทั้งหมด
              </button>
            </div>
          ) : (
            <p className={s.nutritionNote}>
              แคลอรีและโปรตีนเป็นค่าประมาณที่คำนวณจากสูตรของร้าน ไม่ใช่ผลวิเคราะห์จากห้องแล็บ
              ภาพที่มีป้าย “ภาพประกอบ” เป็นภาพวาดจากส่วนผสมในสูตร ยังไม่ใช่รูปถ่ายอาหารจริง
            </p>
          )}
        </section>

        <section id="how" className={s.how}>
          <div className={s.wrap}>
            <h2>สั่งมื้ออร่อยไปออฟฟิศ</h2>
            <div className={s.grid}>
              <div><ShoppingBasket /><h3>1. เลือกมื้อหรือเซต</h3><p>กด + เพื่อใส่ตะกร้า หรือเลือกเซตที่เราจัดไว้ให้ ถ้ามีเมนูโปรด กดบันทึกเป็นชุดประจำไว้สั่งซ้ำได้เลย</p></div>
              <div><MapPin /><h3>2. บอกจุดรับและเวลา</h3><p>ระบุชื่ออาคาร จุดรับ วันและช่วงเวลาที่อยากรับ เราส่งย่าน{zones.join(" • ")}</p></div>
              <div><Bike /><h3>3. ยืนยันกับร้านทาง LINE</h3><p>สั่งตรงไม่บวกค่า GP {DELIVERY_TERMS} ส่งรายการแล้วรอร้านยืนยันราคาและเวลาส่งก่อนชำระเงิน</p></div>
            </div>
            <div className={s.help}>
              <Contact contact={contact} lineId={lineId} />
              <div id="faq" className={s.faq}>
                <h3>คำถามที่พบบ่อย</h3>
                {questions.map(({ question, answer }) => (
                  <details key={question}>
                    <summary>{question}</summary>
                    <p>{answer}</p>
                  </details>
                ))}
              </div>
            </div>
          </div>
        </section>
      </main>
      <footer className={s.wrap}>
        <div>
          <strong>{SHOP_NAME}</strong>
          <p className={s.muted}>{CONCEPT.name} · {CONCEPT.promise}</p>
          {(contact.phone || contact.hours) && (
            <p className={s.muted}>
              {contact.hours}{contact.phone && <> · โทร <a href={telephone(contact.phone)}>{contact.phone}</a></>}
            </p>
          )}
        </div>
        <a href="#home" className="flex items-center gap-2">กลับด้านบน <ArrowDown size={16} className="rotate-180" /></a>
      </footer>

      <div className={s.quickCart} role="group" aria-label="สั่งอาหารและติดต่อร้าน">
        {contact.phone && (
          <a href={telephone(contact.phone)} aria-label="โทรหาร้าน"><Phone size={20} aria-hidden="true" />โทร</a>
        )}
        {lineId && (
          <a href={addFriendUrl(lineId)} aria-label={`เพิ่มเพื่อน LINE ร้าน ${lineId}`} target="_blank" rel="noreferrer">
            <MessageCircle size={21} aria-hidden="true" />LINE
          </a>
        )}
        {summary.count ? (
          <button className={s.primary} onClick={openCart} aria-haspopup="dialog">
            <ShoppingBag size={21} aria-hidden="true" />
            <span>ดูตะกร้า · {summary.count} กล่อง
              <small>{summary.toFreeDelivery ? `อีก ${summary.toFreeDelivery} กล่องส่งฟรี` : "ส่งฟรี"}</small>
            </span>
            <strong>{baht(summary.grandTotal)}</strong>
          </button>
        ) : (
          <a className={s.primary} href="#menu"><ShoppingBag size={20} aria-hidden="true" />เลือกเมนูอาหาร</a>
        )}
      </div>

      {(planning || planFromLink) && (
        <BudgetPlanner cart={cart} onClose={() => { setPlanning(false); if (planFromLink) forgetParam("plan"); }}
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
              <a href="#sets" className={s.secondary} onClick={() => dialog.current?.close()}><Sparkles size={18} /> ดูเซตใส่ใจ</a>
              <a href="#menu" className={s.primary} onClick={() => dialog.current?.close()}>เลือกเมนู <ArrowRight size={18} /></a>
            </div>
          ) : (
            <div className="grid gap-5 px-5 pb-8 pt-3">
              <FreeDelivery summary={summary} />
              {summary.lines.map(({ item, quantity, subtotal }) => (
                <div className={s.line} key={item.id}>
                  <Image src={picture(item)} width={72} height={72} alt="" />
                  <div className="min-w-0 flex-1">
                    <strong>{item.name}</strong>
                    {item.extra && <p className={s.muted}>ใส่ในกล่องเดียวกับข้าว</p>}
                    <div className="mt-2 flex items-center justify-between">
                      <Quantity item={item} quantity={quantity} adjust={adjust} />
                      ฿{subtotal}
                    </div>
                  </div>
                </div>
              ))}
              {extras.some(item => !cart[item.id]) && (
                <div className="grid gap-2">
                  <strong>เพิ่มในกล่อง</strong>
                  <div className={s.addExtras}>
                    {extras.filter(item => !cart[item.id]).map(item => (
                      <button key={item.id} onClick={() => adjust(item.id, 1)}>
                        <Plus size={15} /> {item.name} ฿{item.price}
                      </button>
                    ))}
                  </div>
                </div>
              )}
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
              <Checkout summary={summary} lineId={lineId} shopUrl={shopUrl} set={setInCart} />
            </div>
          )}
        </div>
      </dialog>
    </div>
  );
}
