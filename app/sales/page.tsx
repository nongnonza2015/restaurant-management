"use client";

import { useCallback, useEffect, useEffectEvent, useMemo, useRef, useState } from "react";
import type { FormEvent } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { Minus, Plus } from "lucide-react";
import { createClient } from "@/lib/supabase/client";
import { ThaiDateInput } from "@/components/thai-date-input";
import { matchPastedLines, parseOrderText } from "@/lib/line-order-text";
import { readActivePricePromotions } from "@/lib/menu-price-promotions";
import { NewDayNotice } from "@/components/new-day-notice";
import { useBangkokToday, useOpeningDay } from "@/lib/use-today";
import { focusOnMount } from "@/lib/focus";
import { dayDifferences, type SalesDay, type SalesLine } from "@/lib/sales-day";
import { hasUnsaved, mergeUnsaved } from "@/lib/unsaved";
import {
  CHANNEL_LABELS,
  FINANCE_MIGRATION_HINT,
  SALES_CHANNELS,
  isAppChannel,
  isMissingFeature,
  isMissingFinanceTable,
  type SalesChannel,
  WALK_IN_CHANNEL,
  WALK_IN_MIGRATION_HINT,
} from "@/lib/finance";
import { isLostReply } from "@/lib/purchase";
import { SavedElsewhere } from "./saved-elsewhere";

type Menu = { recipe_id: string; recipe_name: string; selling_price: number | null; cost_per_serving: number | null; has_estimated_cost?: boolean; archived?: boolean };
type SavedItem = Pick<Menu, "recipe_id" | "recipe_name" | "cost_per_serving"> & { quantity: number; unit_price: number; has_missing_cost: boolean };

type Summary = {
  id: string;
  channel: SalesChannel;
  sale_date: string;
  order_count: number;
  gross_amount: number;
  shop_discount: number;
  payout_amount: number | null;
  payout_batch_id?: string | null;
  net_received: number;
  food_cost: number;
  gp_percent: number | null; // null: the app's GP was not set when the day was saved
  note: string | null;
  updated_at: string; // the version of the day: saving is refused when it has changed since
};

/** A day as the database has it, and the form that shows it. `promoPrices`: of dishes that are not saved in it yet. */
type ReadDay = { summary: Summary | null; saved: Record<string, SavedItem>; promoPrices: Record<string, number>; day: SalesDay };

const SAVED_ELSEWHERE = "PT409"; // raised by save_daily_sales_if_unchanged

const promoLoadError = "โหลดราคาโปรโมชันไม่สำเร็จ กรุณาโหลดหน้าใหม่";
const shopLoadError = "โหลดข้อมูลร้านไม่สำเร็จ กรุณาตรวจอินเทอร์เน็ต แล้วเปิดหน้านี้อีกครั้ง";
const salesLoadError = "โหลดยอดขายไม่สำเร็จ กรุณาตรวจอินเทอร์เน็ต แล้วเปิดหน้านี้อีกครั้ง";

const baht = new Intl.NumberFormat("th-TH", { style: "currency", currency: "THB", maximumFractionDigits: 2 });
const thaiDate = new Intl.DateTimeFormat("th-TH", { weekday: "short", day: "numeric", month: "short", year: "2-digit", timeZone: "UTC" });
const summaryColumns = "id, channel, sale_date, order_count, gross_amount, shop_discount, payout_amount, net_received, food_cost, gp_percent, note, updated_at";

/** `channel`: only for an error from saving. */
function describeRpcError(error: { code?: string; message: string }, channel?: SalesChannel) {
  if (isMissingFinanceTable(error)) return FINANCE_MIGRATION_HINT;
  if (/accounting period is closed/i.test(error.message)) {
    return "วันที่นี้อยู่ในงวดบัญชีที่ปิดแล้ว แก้ไขไม่ได้ — เจ้าของร้านเปิดงวดได้ที่หน้าบัญชีและสถิติ";
  }
  // Before 202612090012 the database does not know the walk-in channel and calls it an invalid sale.
  if (channel === WALK_IN_CHANNEL && (/Invalid daily sales/i.test(error.message) || error.code === "23514")) {
    return WALK_IN_MIGRATION_HINT;
  }
  if (/confirmed payout/i.test(error.message)) {
    return "วันนี้ถูกจับคู่กับยอดโอนจากแอปแล้ว แก้ไขไม่ได้ — ลบการจับคู่ที่หน้ายอดโอนจากแอปก่อน";
  }
  if (error.code === "42703" && error.message.includes("has_missing_cost")) {
    return "กรุณาติดตั้ง migration 202612090006_sales_history.sql ก่อนแก้ไขยอดขายเดิม";
  }
  if (error.code === "42501") return "บันทึกยอดขายได้เฉพาะเจ้าของร้านและผู้จัดการ";
  if (/GP is not set/i.test(error.message)) {
    return "ยังไม่ได้ตั้ง GP ของแอปนี้ ตั้งที่หน้าตั้งค่า GP / ราคาในแอปก่อน หรือกรอก \"ยอดที่แอปโอนให้จริง\"";
  }
  if (/Menu is inactive|Menu not found/i.test(error.message)) {
    return "มีเมนูที่ปิดขายหรือลบไปแล้วอยู่ในรายการ ล้างจำนวนของเมนูที่มีคำว่า ปิดขายแล้ว แล้วบันทึกอีกครั้ง";
  }
  if (/failed to fetch|networkerror|load failed/i.test(error.message)) {
    return channel ? "เชื่อมต่อไม่ได้ จึงไม่รู้ว่าบันทึกแล้วหรือยัง ตัวเลขที่กรอกยังอยู่ ให้กดบันทึกอีกครั้งเมื่อต่ออินเทอร์เน็ตได้" : salesLoadError;
  }
  if (/Invalid daily sales/i.test(error.message)) return "ข้อมูลไม่ถูกต้อง (วันที่ต้องไม่อยู่ในอนาคต และตัวเลขต้องไม่ติดลบ)";
  if (/Invalid sales item/i.test(error.message)) return "จำนวนจานต้องเป็นจำนวนเต็มบวก และราคาต้องไม่ติดลบ";
  return error.message;
}

/** A day saved as "open, but nobody ordered": stored with 0 baht received, because a day without any figure is a cleared day. */
function isEmptyDay(day: Summary) {
  return day.payout_amount !== null && Number(day.payout_amount) === 0 && Number(day.gross_amount) === 0 && Number(day.order_count) === 0;
}

export default function SalesPage() {
  const router = useRouter();
  const supabase = useMemo(() => createClient(), []);

  const [organizationId, setOrganizationId] = useState("");
  const [allowed, setAllowed] = useState(true);
  const [menus, setMenus] = useState<Menu[]>([]);
  const [gpByChannel, setGpByChannel] = useState<Record<string, number>>({});
  const [channelPrices, setChannelPrices] = useState<Record<string, number>>({});
  const [recent, setRecent] = useState<Summary[]>([]);

  const today = useBangkokToday();
  const [pickedDate, setSaleDate] = useState("");
  const openedOn = useOpeningDay();
  const saleDate = pickedDate || openedOn;
  const [channel, setChannel] = useState<SalesChannel>("lineman");
  const [lines, setLines] = useState<Record<string, SalesLine>>({});
  const [orderCount, setOrderCount] = useState("");
  const [shopDiscount, setShopDiscount] = useState("");
  const [payout, setPayout] = useState("");
  const [note, setNote] = useState("");
  const [existing, setExisting] = useState<Summary | null>(null);
  const emptyDay = existing !== null && isEmptyDay(existing);
  // No GP to work with: neither in the settings nor kept with the day that is being changed.
  const gpMissing = isAppChannel(channel) && gpByChannel[channel] === undefined && (existing?.gp_percent ?? null) === null;
  const [savedItems, setSavedItems] = useState<Record<string, SavedItem>>({});
  const [loadedDay, setLoadedDay] = useState("");
  const [promoPrices, setPromoPrices] = useState<Record<string, number>>({});
  const [loadedForm, setLoadedForm] = useState<SalesDay | null>(null); // the day as last read from the database
  const [savedElsewhere, setSavedElsewhere] = useState<{ dayKey: string; at: string | null; same: string[] } | null>(null);
  /** Figures that were sent, but the answer never came: the database may hold them. */
  const unanswered = useRef<{ dayKey: string; day: SalesDay }[]>([]);
  const [saveVersion, setSaveVersion] = useState(0);
  // Order messages pasted from LINE for the walk-in channel (lib/line-order-text.ts).
  const [pasteText, setPasteText] = useState("");
  const [pastedKeys, setPastedKeys] = useState<string[]>([]);
  const [pasteReport, setPasteReport] = useState<{ added: boolean; lines: string[] } | null>(null);

  const [loading, setLoading] = useState(true);
  const [setupReady, setSetupReady] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const [message, setMessage] = useState("");
  const dayKey = `${organizationId}:${channel}:${saleDate}:${saveVersion}`;
  const dayReady = setupReady && loadedDay === dayKey;
  const form: SalesDay = { lines, orderCount, shopDiscount, payout, note };
  const unsaved = dayReady && loadedForm !== null && hasUnsaved(form, loadedForm);
  const confirmedDay = dayReady && existing?.payout_batch_id ? existing : null;
  const dayMenus = useMemo<Menu[]>(() => {
    // Dishes that were closed since: saved with this day, or typed before they were closed.
    const typed = Object.entries(lines).filter(([id, line]) => Number(line.quantity) > 0 && !savedItems[id])
      .map(([recipe_id, line]) => ({ recipe_id, recipe_name: line.name, cost_per_serving: null }));
    return [
      ...menus,
      ...[...Object.values(savedItems), ...typed].filter((item) => !menus.some((menu) => menu.recipe_id === item.recipe_id))
        .map((item) => ({ ...item, selling_price: null, archived: true })),
    ];
  }, [menus, savedItems, lines]);

  const defaultPrice = useCallback((ch: SalesChannel, menu: Menu) => {
    const own = channelPrices[`${ch}:${menu.recipe_id}`];
    if (own !== undefined) return own;
    return menu.selling_price === null ? null : Number(menu.selling_price);
  }, [channelPrices]);

  const loadRecent = useCallback(async (orgId: string) => {
    const { data, error: e } = await supabase.from("daily_sales_summaries")
      .select("id, channel, sale_date, order_count, gross_amount, shop_discount, payout_amount, net_received, food_cost, note")
      .eq("organization_id", orgId).order("sale_date", { ascending: false }).order("channel").limit(30);
    if (e) { setError(describeRpcError(e)); return; }
    setRecent((data ?? []) as Summary[]);
  }, [supabase]);

  // ---------- initial load ----------
  useEffect(() => {
    let cancelled = false;
    async function initialize() {
      const { data: { user } } = await supabase.auth.getUser();
      if (cancelled) return;
      if (!user) { router.replace("/auth/login"); return; }
      const { data: member, error: memberError } = await supabase
        .from("organization_members").select("organization_id, role").eq("user_id", user.id).limit(1).maybeSingle();
      if (cancelled) return;
      // Not the same as having no access: figures typed before the connection dropped must stay on the screen.
      if (memberError) { setError(shopLoadError); setLoading(false); return; }
      setError((current) => current === shopLoadError ? "" : current);
      if (!member || (member.role !== "owner" && member.role !== "manager")) {
        setAllowed(false); setLoading(false); return;
      }
      const orgId = member.organization_id as string;
      setOrganizationId(orgId);

      const [menuResult, settingsResult, priceResult] = await Promise.all([
        supabase.rpc("get_recipe_profit_report", { p_organization_id: orgId, p_service_mode: "takeaway" }),
        supabase.from("sales_channel_settings").select("channel, gp_percent").eq("organization_id", orgId),
        supabase.from("channel_menu_prices").select("channel, recipe_id, price").eq("organization_id", orgId),
      ]);
      if (cancelled) return;
      if (isMissingFinanceTable(settingsResult.error) || isMissingFinanceTable(priceResult.error)) {
        setError(FINANCE_MIGRATION_HINT);
      } else if (menuResult.error || settingsResult.error || priceResult.error) {
        setError("โหลดเมนู ราคา หรือ GP ไม่สำเร็จ กรุณาโหลดหน้าใหม่");
      } else {
        setSetupReady(true);
      }
      // A list that could not be read again keeps what it had: without its dish a typed amount would not be saved.
      if (!menuResult.error) setMenus((menuResult.data ?? []) as Menu[]);
      if (!settingsResult.error) setGpByChannel(Object.fromEntries(
        ((settingsResult.data ?? []) as { channel: string; gp_percent: number }[]).map((r) => [r.channel, Number(r.gp_percent)])
      ));
      if (!priceResult.error) setChannelPrices(Object.fromEntries(
        ((priceResult.data ?? []) as { channel: string; recipe_id: string; price: number }[])
          .map((r) => [`${r.channel}:${r.recipe_id}`, Number(r.price)])
      ));
      await loadRecent(orgId);
      if (!cancelled) setLoading(false);
    }

    initialize();
    return () => { cancelled = true; };
  }, [supabase, router, loadRecent]);

  // ---------- load the chosen day/app ----------
  /** The chosen day as it is in the database now. Throws what the user should read. */
  const readDay = useCallback(async (): Promise<ReadDay> => {
    const readSummary = (columns: string) => supabase.from("daily_sales_summaries")
      .select(columns).eq("organization_id", organizationId).eq("channel", channel).eq("sale_date", saleDate)
      .maybeSingle().overrideTypes<Summary, { merge: false }>();
    let { data: summary, error: e } = await readSummary(`${summaryColumns}, payout_batch_id`);
    // Sales still work on databases that have not installed payout reconciliation yet.
    if (e && (e.code === "42703" || e.code === "PGRST204") && e.message.includes("payout_batch_id")) {
      ({ data: summary, error: e } = await readSummary(summaryColumns));
    }
    if (e) throw new Error(describeRpcError(e));

    const saved: Record<string, SavedItem> = {};
    if (summary) {
      const { data: items, error: itemError } = await supabase.from("daily_sales_items")
        .select("recipe_id, recipe_name, quantity, unit_price, cost_per_serving, has_missing_cost")
        .eq("organization_id", organizationId).eq("summary_id", summary.id);
      if (itemError) throw new Error(describeRpcError(itemError));
      for (const item of (items ?? []) as SavedItem[]) saved[item.recipe_id] = item;
    }

    const promoPrices: Record<string, number> = {};
    if (!summary?.payout_batch_id && menus.some((menu) => !saved[menu.recipe_id])) {
      try {
        for (const row of await readActivePricePromotions(supabase, organizationId, saleDate, channel)) {
          if (!saved[row.recipe_id]) promoPrices[row.recipe_id] = row.price;
        }
      } catch {
        throw new Error(promoLoadError);
      }
    }

    const dayLines: Record<string, SalesLine> = {};
    for (const menu of menus) {
      const price = promoPrices[menu.recipe_id] ?? defaultPrice(channel, menu);
      dayLines[menu.recipe_id] = { name: menu.recipe_name, quantity: "", price: price === null ? "" : String(price) };
    }
    for (const item of Object.values(saved)) {
      dayLines[item.recipe_id] = { name: item.recipe_name, quantity: String(item.quantity), price: String(Number(item.unit_price)) };
    }
    return {
      summary, saved, promoPrices,
      day: {
        lines: dayLines,
        orderCount: summary ? String(summary.order_count) : "",
        shopDiscount: summary && Number(summary.shop_discount) > 0 ? String(Number(summary.shop_discount)) : "",
        // The 0 of an empty day is not a transfer: left in the box it would turn dishes added later into 0 baht.
        payout: summary && summary.payout_amount !== null && !isEmptyDay(summary) ? String(Number(summary.payout_amount)) : "",
        note: summary?.note ?? "",
      },
    };
  }, [supabase, organizationId, channel, saleDate, menus, defaultPrice]);

  function fillForm(day: SalesDay) {
    setLines(day.lines); setOrderCount(day.orderCount); setShopDiscount(day.shopDiscount); setPayout(day.payout); setNote(day.note);
  }

  /** Shows a day that was read. Figures typed here and not saved yet stay; all others become the ones just read. */
  function showDay({ summary, saved, promoPrices: promos, day }: ReadDay) {
    const confirmed = Boolean(summary?.payout_batch_id); // cannot be changed, so there is nothing to keep
    const next = unsaved && loadedForm && !confirmed ? mergeUnsaved(form, loadedForm, day) : day;
    // Typed here and saved there with the same result, like one more box on each phone: only people know whether that
    // is one order or two.
    const there = loadedForm ? dayDifferences(loadedForm, day) : [];
    const same = next === day || !loadedForm ? [] : dayDifferences(loadedForm, form)
      .filter((row) => there.some((other) => other.label === row.label && other.typed === row.typed)).map((row) => `${row.label} ${row.typed}`);
    const asks = dayDifferences(day, next).length > 0 || same.length > 0;
    if (!asks) setSavedElsewhere(null);
    else if (summary?.updated_at !== existing?.updated_at) setSavedElsewhere({ dayKey, at: summary?.updated_at ?? null, same });
    if (unsaved && confirmed) setError("ยอดขายของวันที่เลือกจับคู่เงินโอนไปแล้ว ตัวเลขที่กรอกค้างไว้จึงไม่ได้บันทึก");
    else setError((current) => [promoLoadError, salesLoadError].includes(current) ? "" : current);
    setSavedItems(saved);
    setExisting(summary);
    setPromoPrices(promos);
    fillForm(next);
    setLoadedForm(day);
    setLoadedDay(dayKey);
    return asks;
  }

  // The day is read again whenever the page is shown again, and after saving (dayKey).
  const showRead = useEffectEvent((read: ReadDay) => { showDay(read); });
  useEffect(() => {
    if (!organizationId || !saleDate || loading || !setupReady) return;
    let cancelled = false;
    readDay().then(
      (read) => { if (!cancelled) showRead(read); },
      (problem: Error) => { if (!cancelled) setError(problem.message); },
    );
    return () => { cancelled = true; };
  }, [organizationId, saleDate, loading, setupReady, readDay, dayKey]);

  // ---------- live totals ----------
  const totals = useMemo(() => {
    let gross = 0, food = 0, plates = 0, missing = false;
    for (const menu of dayMenus) {
      const line = lines[menu.recipe_id];
      const qty = Number(line?.quantity) || 0;
      if (qty <= 0) continue;
      plates += qty;
      gross += qty * (Number(line.price) || 0);
      const saved = savedItems[menu.recipe_id];
      const cost = saved ? saved.cost_per_serving : menu.cost_per_serving;
      if (cost === null || (saved ? saved.has_missing_cost : menu.has_estimated_cost)) missing = true;
      food += qty * (Number(cost) || 0);
    }
    if (confirmedDay) {
      gross = Number(confirmedDay.gross_amount);
      food = Number(confirmedDay.food_cost);
    }
    const gpRate = (existing?.gp_percent ?? gpByChannel[channel] ?? 0) / 100;
    const discount = Number(confirmedDay?.shop_discount ?? shopDiscount) || 0;
    const net = confirmedDay ? Number(confirmedDay.net_received)
      : payout !== "" ? Number(payout) || 0 : gross - discount - gross * gpRate;
    const fees = gross - discount - net;
    return { gross, food, plates, missing, discount, net, fees, profit: net - food };
  }, [dayMenus, savedItems, lines, confirmedDay, existing, gpByChannel, channel, shopDiscount, payout]);

  /** Shows another day or app. Asks first when figures typed for this one would be lost. */
  function openDay(date: string, nextChannel: SalesChannel) {
    const leaves = nextChannel !== channel || (date || openedOn) !== saleDate;
    if (leaves && unsaved && !window.confirm(
      `ยอดขาย ${CHANNEL_LABELS[channel]} วันที่ ${thaiDate.format(new Date(`${saleDate}T00:00:00Z`))} ยังไม่ได้บันทึก ถ้าไปต่อ ตัวเลขที่กรอกไว้จะหาย ต้องการไปต่อหรือไม่?`,
    )) return false;
    setSaleDate(date); setChannel(nextChannel); setPasteReport(null);
    return true;
  }

  function setLine(menu: Menu, change: Partial<SalesLine>) {
    setLines((current) => ({
      ...current, [menu.recipe_id]: { ...(current[menu.recipe_id] ?? { name: menu.recipe_name, quantity: "", price: "" }), ...change },
    }));
  }

  function bump(menu: Menu, delta: number) {
    const current = Number(lines[menu.recipe_id]?.quantity) || 0;
    setLine(menu, { quantity: String(Math.max(0, current + delta) || "") });
  }

  // Adds the boxes in order messages pasted from the LINE chat (website orders, chat orders, set orders).
  function addFromLineText() {
    const text = pasteText.trim();
    if (!text) return;
    const parsed = parseOrderText(text, dayMenus.map((menu) => menu.recipe_name));
    const { matched, unknown } = matchPastedLines(parsed.lines, dayMenus);
    if (!matched.length && !unknown.length) {
      setPasteReport({ added: false, lines: ["ไม่พบรายการอาหารในข้อความ ให้วางข้อความสั่งซื้อที่ลูกค้าส่งมา (บรรทัดที่ขึ้นต้นด้วย • หรือ ขอสั่ง … กล่อง)",
        ...parsed.unread.map((line) => `ยังไม่ได้นับ: ${line}`)] });
      return;
    }
    // The same text twice for the same day and channel is most likely a mistake, even after saving.
    const key = `${organizationId}:${channel}:${saleDate}|${text.replace(/\s+/g, " ")}`;
    if (pastedKeys.includes(key) && !window.confirm("ข้อความนี้เพิ่มไปแล้วสำหรับวันและช่องทางนี้ ต้องการเพิ่มซ้ำอีกครั้งหรือไม่?")) return;

    const report: string[] = [];
    const next = { ...lines };
    for (const { menu, quantity, unitPrice } of matched) {
      const line = next[menu.recipe_id] ?? { name: menu.recipe_name, quantity: "", price: "" };
      const keepPrice = line.price !== "";
      if (keepPrice && unitPrice !== null && Number(line.price) !== unitPrice) {
        report.push(`${menu.recipe_name}: ราคาในข้อความ ${unitPrice} บาท ไม่ตรงกับราคาที่ตั้งไว้ ${line.price} บาท ระบบยังใช้ราคาเดิม แก้ได้ในช่องราคา`);
      }
      next[menu.recipe_id] = {
        ...line,
        quantity: String((Number(line.quantity) || 0) + quantity),
        price: keepPrice || unitPrice === null ? line.price : String(unitPrice),
      };
    }
    setLines(next);
    if (parsed.orders) setOrderCount(String((Number(orderCount) || 0) + parsed.orders));
    setPastedKeys((keys) => [...keys, key]);
    setPasteText("");
    const added = matched.reduce((sum, line) => sum + line.quantity, 0);
    report.unshift(`เพิ่มแล้ว ${parsed.orders} ออเดอร์ · ${added} รายการ จาก ${matched.length} เมนู ตรวจตัวเลขด้านล่างแล้วกดบันทึก`);
    if (unknown.length) {
      report.push(`ไม่พบในเมนูของระบบ: ${unknown.map(({ name, quantity }) => `${name} × ${quantity}`).join(", ")} ให้กรอกเองหรือเพิ่มสูตรที่หน้าชุดเมนูก่อน`);
    }
    if (parsed.samples) report.push(`มี ${parsed.samples} ข้อความจากเมนูและราคาตัวอย่าง ตรวจว่าเป็นการขายจริงก่อนบันทึก`);
    if (parsed.deliveryFees) report.push(`ค่าส่งที่ลูกค้าจ่ายรวม ${parsed.deliveryFees} บาท ไม่นับรวมในยอดขายอาหาร`);
    if (parsed.replaced.length) {
      report.push(`นับครั้งเดียว: ${parsed.replaced.map((line) => `${line.name} × ${line.quantity}`).join(", ")} เพราะลูกค้าสั่งในแชทแล้วไปสั่งจบบนเว็บ ถ้าเป็นคนละออเดอร์ให้บวกเพิ่มเอง`);
    }
    if (parsed.unread.length) report.push(`ยังไม่ได้นับบรรทัดนี้ ให้ดูแล้วกรอกเอง: ${parsed.unread.join(" / ")}`);
    setPasteReport({ added: true, lines: report });
  }

  /** Saves the day, unless it is not at `version` any more: it was saved somewhere else in between (SAVED_ELSEWHERE). */
  async function saveDay(figures: { orderCount: number; shopDiscount: number; payout: number | null; items: object[] }, version = existing?.updated_at ?? null) {
    const args = {
      p_organization_id: organizationId, p_channel: channel, p_sale_date: saleDate, p_order_count: figures.orderCount,
      p_shop_discount: figures.shopDiscount, p_payout_amount: figures.payout, p_note: note.trim() || null, p_items: figures.items,
    };
    const result = await supabase.rpc("save_daily_sales_if_unchanged", { ...args, p_loaded_version: version });
    // A database without 202612250002 saves as it always did: the last one wins.
    return isMissingFeature(result.error) ? supabase.rpc("save_daily_sales", args) : result;
  }

  /** The day as it was saved somewhere else, or null with a message when it cannot be read. */
  async function readNewest() {
    try {
      return await readDay();
    } catch {
      setError("ยังไม่ได้บันทึก เพราะมีการบันทึกวันนี้จากหน้าต่างหรือเครื่องอื่นก่อน และโหลดตัวเลขนั้นไม่สำเร็จ กดบันทึกอีกครั้งเมื่อต่ออินเทอร์เน็ตได้");
      return null;
    }
  }

  async function afterSaving(done: string) {
    setSaveVersion((version) => version + 1); // first, so the saved figures do not count as unsaved
    setMessage(done);
    await loadRecent(organizationId);
  }

  /** Records that the shop was open but sold nothing, so averages per day count this day too. */
  async function saveEmptyDay() {
    if (!dayReady || saving || existing) return;
    setError(""); setMessage(""); setSaving(true);
    const { error: e } = await saveDay({ orderCount: 0, shopDiscount: 0, payout: 0, items: [] });
    const newest = e?.code === SAVED_ELSEWHERE ? await readNewest() : null;
    setSaving(false);
    if (newest && !(newest.summary && isEmptyDay(newest.summary))) {
      showDay(newest);
      setError("ไม่ได้บันทึกว่าไม่มีออเดอร์ เพราะมีการบันทึกยอดขายของวันนี้จากหน้าต่างหรือเครื่องอื่นแล้ว ตัวเลขล่าสุดอยู่ในหน้านี้");
      return loadRecent(organizationId);
    }
    if (e && !newest) { if (e.code !== SAVED_ELSEWHERE) setError(describeRpcError(e, channel)); return; }
    await afterSaving(`บันทึกแล้วว่า ${CHANNEL_LABELS[channel]} วันที่ ${thaiDate.format(new Date(`${saleDate}T00:00:00Z`))} เปิดร้านแต่ไม่มีออเดอร์`);
  }

  async function handleSave(event: FormEvent) {
    event.preventDefault();
    if (!dayReady || saving || confirmedDay) return;
    setError(""); setMessage("");

    const items = [];
    for (const menu of dayMenus) {
      const line = lines[menu.recipe_id];
      const qty = Number(line?.quantity) || 0;
      if (qty <= 0) continue;
      if (!Number.isInteger(qty)) { setError(`จำนวนของ ${menu.recipe_name} ต้องเป็นจำนวนเต็ม`); return; }
      const price = Number(line.price);
      if (line.price === "" || !(price >= 0)) { setError(`กรุณาใส่ราคาของ ${menu.recipe_name}`); return; }
      items.push({ recipe_id: menu.recipe_id, quantity: qty, unit_price: price });
    }
    if (gpMissing && payout === "" && items.length > 0) {
      setError(`ยังไม่ได้ตั้ง GP ของ ${CHANNEL_LABELS[channel]} ระบบจะคิดเป็น 0% ซึ่งทำให้กำไรสูงเกินจริง — ตั้ง GP ที่หน้าตั้งค่าแอปขายก่อน (ถ้าแอปนี้ไม่หัก GP จริง ให้กรอก 0) หรือกรอก "ยอดที่แอปโอนให้จริง"`);
      return;
    }
    if (existing && items.length === 0 && !Number(orderCount) && !Number(shopDiscount) && payout === ""
      && !window.confirm("ลบยอดขายที่บันทึกไว้สำหรับวันและช่องทางนี้หรือไม่?")) return;

    setSaving(true);
    const figures = {
      orderCount: Math.max(0, Math.round(Number(orderCount) || 0)), shopDiscount: Number(shopDiscount) || 0,
      payout: payout === "" ? null : Number(payout), items,
    };
    let { data, error: e } = await saveDay(figures);
    let newest = e?.code === SAVED_ELSEWHERE ? await readNewest() : null;
    let already = false;
    // An earlier press went through and only its answer got lost: the day is what this page sent, so go on from there.
    if (newest && unanswered.current.some((sent) => sent.dayKey === dayKey && dayDifferences(newest!.day, sent.day).length === 0)) {
      already = dayDifferences(newest.day, form).length === 0;
      if (!already) {
        ({ data, error: e } = await saveDay(figures, newest.summary?.updated_at ?? null));
        newest = e?.code === SAVED_ELSEWHERE ? await readNewest() : null;
      }
    }
    setSaving(false);
    if (newest && !already) {
      if (!showDay(newest)) setMessage("ยอดขายของวันนี้ถูกบันทึกจากหน้าต่างหรือเครื่องอื่นก่อน แสดงตัวเลขล่าสุดให้แล้ว ไม่มีอะไรต้องบันทึกเพิ่ม");
      return loadRecent(organizationId);
    }
    if (e && !already) {
      if (isLostReply(e)) unanswered.current.push({ dayKey, day: form });
      if (e.code !== SAVED_ELSEWHERE) setError(describeRpcError(e, channel));
      return;
    }

    unanswered.current = [];
    const cleared = already ? !newest?.summary : (data as { cleared?: boolean } | null)?.cleared;
    await afterSaving(cleared
      ? "ลบยอดขายของวันนี้ออกแล้ว"
      : `บันทึกยอดขาย ${CHANNEL_LABELS[channel]} วันที่ ${thaiDate.format(new Date(`${saleDate}T00:00:00Z`))} แล้ว`);
  }

  const input = "w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm tabular-nums";
  // Not `input`: its w-full would stretch the stepper and push the price field off a phone screen.
  const quantityInput = "w-16 rounded-lg border border-slate-300 bg-white px-2 py-2 text-center text-base tabular-nums sm:w-20";
  const isWalkIn = channel === WALK_IN_CHANNEL;

  return (
    <main className="lablarr-workspace min-h-screen p-4 md:p-8">
      <div className="mx-auto max-w-6xl space-y-6">
        <header className="lablarr-hero rounded-3xl p-6 md:p-8">
          <h1 className="text-3xl font-bold">บันทึกยอดขายรายวัน</h1>
          <p className="mt-2 text-sm leading-relaxed text-emerald-50">
            ปิดร้านแล้วเปิดสรุปยอดในแอป LINE MAN / Grab / ShopeeFood (หรือสมุดขายหน้าร้าน) แล้วกรอกจำนวนจานที่ขายได้ของแต่ละเมนู ·
            หน้านี้ไม่ได้ตัดสต็อก (ตัดสต็อกที่หน้าบันทึกการผลิต)
          </p>
        </header>

        {!allowed ? (
          <p className="rounded-lg bg-amber-50 p-4 text-sm text-amber-800">หน้านี้เปิดให้เจ้าของร้านและผู้จัดการ</p>
        ) : loading ? (
          <p role="status" className="text-sm text-slate-600">กำลังโหลด…</p>
        ) : (
          <>
            {error && <p ref={focusOnMount} tabIndex={-1} role="alert" className="rounded-lg bg-red-50 p-3 text-sm text-red-700 outline-none">{error}</p>}
            {message && <p ref={focusOnMount} tabIndex={-1} role="status" className="rounded-lg bg-emerald-50 p-3 text-sm text-emerald-800 outline-none">{message}</p>}

            {!pickedDate && openedOn && openedOn !== today && (
              <NewDayNotice date={thaiDate.format(new Date(`${openedOn}T00:00:00Z`))} today={today} onChange={(day) => openDay(day, channel)} />
            )}
            <form onSubmit={handleSave} className="space-y-6">
              <section className="lablarr-panel flex flex-wrap items-end gap-4 rounded-2xl p-4 md:p-5">
                <fieldset>
                  <legend className="mb-1.5 text-sm font-medium text-slate-700">วันที่ขาย</legend>
                  <ThaiDateInput label="วันที่ขาย" value={saleDate} onChange={(value) => openDay(value, channel)} required yearsForward={0} max={today} showToday disabled={saving} />
                </fieldset>
                <div role="group" aria-label="เลือกช่องทางขาย" className="grid w-full grid-cols-2 gap-1 rounded-xl bg-[#eef3e9] p-1 sm:flex sm:w-auto">
                  {SALES_CHANNELS.map((ch) => (
                    <button
                      key={ch}
                      type="button"
                      disabled={saving}
                      onClick={() => openDay(pickedDate, ch)}
                      aria-pressed={ch === channel}
                      className={`min-h-11 rounded-lg px-4 py-2.5 text-sm font-semibold transition-colors sm:flex-1 ${ch === channel
                        ? "bg-emerald-800 text-white shadow-sm"
                        : "text-emerald-950 hover:bg-white"}`}
                    >
                      {CHANNEL_LABELS[ch]}
                    </button>
                  ))}
                </div>
                {dayReady && existing && <span className="rounded-full bg-emerald-50 px-3 py-1 text-xs font-medium text-emerald-900">{emptyDay ? "บันทึกไว้ว่าไม่มีออเดอร์" : "มีข้อมูลของวันที่เลือกแล้ว"}</span>}
                {!dayReady && saleDate && !error && <span role="status" className="text-sm text-slate-600">กำลังโหลดยอดขายของวันที่เลือก…</span>}
              </section>

              {confirmedDay && (
                <p role="status" className="rounded-lg bg-emerald-50 p-3 text-sm text-emerald-900">
                  ยอดขายวันที่เลือกจับคู่เงินโอนแล้ว หากต้องการแก้ไข ให้ยกเลิกการจับคู่ที่หน้า{" "}
                  <Link href="/payouts" className="font-semibold underline">ยอดโอนจากแอป</Link>
                </p>
              )}
              <fieldset disabled={!dayReady || saving || Boolean(confirmedDay)} className={`min-w-0 space-y-6 ${confirmedDay ? "" : "disabled:opacity-60"}`}>
              {isWalkIn && !existing && (
                <p className="rounded-lg bg-emerald-50 p-3 text-sm text-emerald-900">
                  ขายหน้าร้านไม่มี GP แอป — ยอดรับ = ยอดขาย − ส่วนลด{gpByChannel[WALK_IN_CHANNEL] ? ` − ค่าธรรมเนียมรับชำระ ${gpByChannel[WALK_IN_CHANNEL]}%` : ""}.{" "}
                  ถ้ามีค่าธรรมเนียมบัตร/QR ตั้งได้ที่ <Link href="/sales-channels" className="font-semibold underline">ตั้งค่า GP / ราคาในแอป</Link>
                </p>
              )}
              {gpMissing && !confirmedDay && (
                <p className="rounded-lg bg-amber-50 p-3 text-sm text-amber-800">
                  ยังไม่ได้ตั้ง GP ของ {CHANNEL_LABELS[channel]} — <Link href="/sales-channels" className="font-semibold underline">ตั้งค่าที่นี่</Link>{" "}
                  (กรอก 0 ถ้าแอปนี้ไม่หัก GP หรือกรอก &quot;ยอดที่แอปโอนให้จริง&quot; ด้านล่าง)
                </p>
              )}

              {isWalkIn && (
                <details className="lablarr-panel rounded-2xl p-4 md:p-5" open={Boolean(pasteReport) || undefined}>
                  <summary className="cursor-pointer text-lg font-semibold text-slate-900">วางข้อความสั่งซื้อจาก LINE</summary>
                  <div className="mt-3 space-y-3">
                    <p className="text-sm text-slate-600">
                      คัดลอกข้อความที่ลูกค้าส่งมาใน LINE (จากหน้าเว็บ ขอสั่งในแชท หรือเซตที่สั่งในแชท) วางได้หลายออเดอร์พร้อมกัน
                      ระบบจะบวกจำนวนให้แต่ละเมนูและนับจำนวนออเดอร์ ไม่บันทึกจนกว่าจะกดบันทึก
                    </p>
                    <label className="block text-sm font-medium text-slate-700">
                      ข้อความสั่งซื้อ
                      <textarea className={`${input} mt-1 min-h-32`} value={pasteText} onChange={(e) => setPasteText(e.target.value)}
                        placeholder={"สวัสดี สนใจสั่งอาหารจากร้านลับแล\n• ข้าวกะเพราไก่สับ ไข่ดาว × 2 กล่อง รวม 170 บาท\n…"} />
                    </label>
                    <button type="button" onClick={addFromLineText} disabled={!pasteText.trim()}
                      className="min-h-11 rounded-lg bg-emerald-800 px-4 py-2 text-sm font-semibold text-white hover:bg-emerald-900 disabled:opacity-50">
                      เพิ่มจำนวนจากข้อความ
                    </button>
                    {pasteReport && (
                      <ul role="status" className={`space-y-1 rounded-lg p-3 text-sm ${pasteReport.added ? "bg-emerald-50 text-emerald-900" : "bg-amber-50 text-amber-800"}`}>
                        {pasteReport.lines.map((line) => <li key={line}>{line}</li>)}
                      </ul>
                    )}
                  </div>
                </details>
              )}

              <section className="lablarr-panel space-y-3 rounded-2xl p-4 md:p-5">
                <h2 className="text-lg font-semibold text-slate-900">จำนวนที่ขายได้</h2>
                {dayMenus.length === 0 ? (
                  <p className="text-sm text-slate-600">ยังไม่มีเมนูที่เปิดขาย (เพิ่มได้ที่หน้าสูตรอาหาร)</p>
                ) : (
                  <ul className="divide-y divide-slate-100">
                    {dayMenus.map((menu) => {
                      const line = lines[menu.recipe_id] ?? { quantity: "", price: "" };
                      const qty = Number(line.quantity) || 0;
                      return (
                        <li key={menu.recipe_id} className="grid grid-cols-[auto_minmax(0,1fr)] items-center gap-3 py-3 lg:grid-cols-[minmax(0,1fr)_auto_140px_120px]">
                          <span className="col-span-full font-medium text-slate-900 lg:col-span-1">
                            {menu.recipe_name}
                            {menu.archived && <span className="ml-2 text-xs font-normal text-slate-500">ปิดขายแล้ว</span>}
                            {dayReady && line.price !== "" && Number(line.price) === promoPrices[menu.recipe_id] && <span className="ml-2 text-xs font-medium text-emerald-800">ใช้ราคาโปรโมชัน</span>}
                          </span>
                          <div className="flex items-center gap-1">
                            <button type="button" onClick={() => bump(menu, -1)} aria-label={`ลด ${menu.recipe_name}`}
                              className="rounded-md border border-slate-300 p-2 hover:bg-slate-50"><Minus className="h-4 w-4" /></button>
                            <input
                              className={quantityInput}
                              type="number" inputMode="numeric" min="0" step="1"
                              aria-label={`จำนวน ${menu.recipe_name}`}
                              value={line.quantity}
                              onChange={(e) => setLine(menu, { quantity: e.target.value })}
                              placeholder="0"
                            />
                            <button type="button" onClick={() => bump(menu, 1)} aria-label={`เพิ่ม ${menu.recipe_name}`}
                              className="rounded-md border border-slate-300 p-2 hover:bg-slate-50"><Plus className="h-4 w-4" /></button>
                          </div>
                          <label className="flex items-center gap-1 text-sm text-slate-600">
                            ราคา
                            <input
                              className={input}
                              type="number" inputMode="decimal" min="0" step="0.01"
                              aria-label={`ราคา ${menu.recipe_name}`}
                              value={line.price}
                              onChange={(e) => setLine(menu, { price: e.target.value })}
                            />
                          </label>
                          <span className="col-span-full text-right text-sm tabular-nums text-slate-700 lg:col-span-1">
                            {qty > 0 ? baht.format(qty * (Number(line.price) || 0)) : "—"}
                          </span>
                        </li>
                      );
                    })}
                  </ul>
                )}
              </section>

              <section className="grid gap-4 rounded-xl border border-slate-200 bg-white p-5 shadow-sm md:grid-cols-4">
                <label className="text-sm font-medium text-slate-700">
                  จำนวนออเดอร์
                  <input className={`${input} mt-1`} type="number" inputMode="numeric" min="0" step="1"
                    value={orderCount} onChange={(e) => setOrderCount(e.target.value)} placeholder="0" />
                </label>
                <label className="text-sm font-medium text-slate-700">
                  ส่วนลดที่ร้านออกเอง (บาท)
                  <input className={`${input} mt-1`} type="number" inputMode="decimal" min="0" step="0.01"
                    value={shopDiscount} onChange={(e) => setShopDiscount(e.target.value)} placeholder="0" />
                </label>
                <label className="text-sm font-medium text-slate-700">
                  {confirmedDay ? "ยอดรับจริงจากการจับคู่" : isWalkIn ? "ยอดเงินที่ได้รับจริง (ถ้ารู้)" : "ยอดที่แอปโอนให้จริง (ถ้ารู้)"}
                  <input className={`${input} mt-1`} type="number" inputMode="decimal" min="0" step="0.01"
                    value={confirmedDay ? String(confirmedDay.net_received) : payout} onChange={(e) => setPayout(e.target.value)}
                    placeholder={isWalkIn ? "เว้นว่าง = ยอดขาย − ส่วนลด" : "เว้นว่าง = คำนวณจาก GP"} />
                </label>
                <label className="text-sm font-medium text-slate-700">
                  หมายเหตุ
                  <input className={`${input} mt-1`} value={note} onChange={(e) => setNote(e.target.value)} maxLength={500}
                    placeholder="เช่น ฝนตก, มีโปรลด 20%" />
                </label>
              </section>

              {/* Live summary */}
              <section className="grid grid-cols-2 gap-4 rounded-2xl border border-emerald-200 bg-emerald-50 p-4 sm:grid-cols-3 xl:grid-cols-6">
                {[
                  { label: "ยอดขาย", value: baht.format(totals.gross), sub: `${totals.plates} จาน` },
                  { label: "ส่วนลดร้าน", value: totals.discount ? `−${baht.format(totals.discount)}` : "—" },
                  isWalkIn
                    ? { label: totals.fees < 0 ? "ยอดปรับเพิ่ม" : payout !== "" ? "ค่าธรรมเนียม/ส่วนต่าง" : `ค่าธรรมเนียมรับชำระ ${existing?.gp_percent ?? gpByChannel[channel] ?? 0}%`, value: baht.format(-totals.fees) }
                    : { label: totals.fees < 0 ? "ยอดปรับเพิ่มจากแอป" : confirmedDay ? "ค่าธรรมเนียม/ส่วนต่าง" : payout !== "" ? "ค่าธรรมเนียมแอป" : `GP ${existing?.gp_percent ?? gpByChannel[channel] ?? 0}%`, value: baht.format(-totals.fees) },
                  { label: confirmedDay ? "ยอดรับจริง (จับคู่แล้ว)" : payout === "" ? (isWalkIn ? "ยอดรับ" : "ยอดรับประมาณการ") : (isWalkIn ? "ยอดเงินที่ได้รับ" : "ยอดที่แอปโอน"), value: baht.format(totals.net), strong: true },
                  { label: "ต้นทุนอาหาร", value: `−${baht.format(totals.food)}`, sub: totals.missing ? "บางเมนูไม่มีราคาหรือใช้ราคาประเมิน" : undefined },
                  { label: "กำไรขั้นต้น", value: baht.format(totals.profit), strong: true, bad: totals.profit < 0 },
                ].map((t) => (
                  <div key={t.label}>
                    <p className="text-xs text-emerald-900">{t.label}</p>
                    <p className={`tabular-nums ${t.strong ? "text-xl font-bold" : "text-lg font-semibold"} ${t.bad ? "text-red-700" : "text-slate-900"}`}>{t.value}</p>
                    {t.sub && <p className="text-xs text-slate-600">{t.sub}</p>}
                  </div>
                ))}
              </section>

              {dayReady && loadedForm && savedElsewhere?.dayKey === dayKey && (
                <SavedElsewhere key={savedElsewhere.at} at={savedElsewhere.at} same={savedElsewhere.same} rows={dayDifferences(loadedForm, form)}
                  onUseSaved={() => { fillForm(loadedForm); setSavedElsewhere(null); }} />
              )}

              {!confirmedDay && (
                <button type="submit" disabled={!dayReady || saving || !saleDate || (Boolean(today) && saleDate > today)}
                  className="w-full rounded-lg bg-emerald-700 px-5 py-3 text-base font-semibold text-white hover:bg-emerald-800 disabled:opacity-50 sm:w-auto">
                  {saving ? "กำลังบันทึก…" : `บันทึกยอดขาย ${CHANNEL_LABELS[channel]}`}
                </button>
              )}
              {dayReady && !existing && !gpMissing && totals.plates === 0 && !Number(orderCount) && !Number(shopDiscount) && payout === "" && (
                <button type="button" onClick={saveEmptyDay} disabled={saving || !saleDate || (Boolean(today) && saleDate > today)}
                  className="w-full rounded-lg border border-slate-300 bg-white px-5 py-3 text-base font-semibold text-slate-800 hover:bg-slate-50 disabled:opacity-50 sm:ml-3 sm:w-auto">
                  เปิดร้านแต่ไม่มีออเดอร์
                </button>
              )}
              </fieldset>
            </form>

            <section className="space-y-3 rounded-xl border border-slate-200 bg-white p-5 shadow-sm">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h2 className="text-lg font-semibold text-slate-900">ยอดขายล่าสุด</h2>
                <Link href="/finance" className="text-sm font-medium text-emerald-700 underline">ดูบัญชีและกราฟทั้งหมด →</Link>
              </div>
              {recent.length === 0 ? (
                <p className="text-sm text-slate-600">ยังไม่มียอดขายที่บันทึก</p>
              ) : (
                <div className="overflow-x-auto">
                  <table className="w-full min-w-[640px] text-sm">
                    <thead className="bg-slate-50 text-slate-700">
                      <tr>
                        <th scope="col" className="px-3 py-2 text-left">วันที่</th>
                        <th scope="col" className="px-3 py-2 text-left">แอป</th>
                        <th scope="col" className="px-3 py-2 text-right">ออเดอร์</th>
                        <th scope="col" className="px-3 py-2 text-right">ยอดขาย</th>
                        <th scope="col" className="px-3 py-2 text-right">ยอดรับ</th>
                        <th scope="col" className="px-3 py-2 text-right">กำไรขั้นต้น</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100 tabular-nums">
                      {recent.map((r) => {
                        const profit = Number(r.net_received) - Number(r.food_cost);
                        return (
                          <tr key={r.id} className="hover:bg-slate-50">
                            <td className="px-3 py-2">
                              <button type="button" disabled={saving} className="rounded-sm font-medium text-emerald-800 underline decoration-emerald-300 underline-offset-4 disabled:opacity-50"
                                onClick={() => { if (openDay(r.sale_date, r.channel)) window.scrollTo({ top: 0 }); }}>
                                {thaiDate.format(new Date(`${r.sale_date}T00:00:00Z`))}
                              </button>
                            </td>
                            <td className="px-3 py-2">{CHANNEL_LABELS[r.channel]}</td>
                            <td className="px-3 py-2 text-right">{r.order_count}</td>
                            <td className="px-3 py-2 text-right">{baht.format(Number(r.gross_amount))}</td>
                            <td className="px-3 py-2 text-right">{baht.format(Number(r.net_received))}</td>
                            <td className={`px-3 py-2 text-right font-semibold ${profit < 0 ? "text-red-700" : "text-emerald-700"}`}>{baht.format(profit)}</td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                  <p className="mt-2 text-xs text-slate-500">เลือกวันที่เพื่อเปิดดูยอดขาย</p>
                </div>
              )}
            </section>
          </>
        )}
      </div>
    </main>
  );
}
