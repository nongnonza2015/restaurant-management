"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import type { FormEvent } from "react";
import { useRouter } from "next/navigation";
import { ArrowDown, ExternalLink, FolderOpen, FolderPlus, PackageCheck, Plus, Search, Trash2, TrendingDown, Trophy } from "lucide-react";
import { createClient } from "@/lib/supabase/client";
import { readAll } from "@/lib/read-all";
import {
  currentTiers, netPrice, nextCheaperTier, PER_UNIT, priceForQuantity, promoStatus, promoWindow, quoteMinQty, quotePerUnit,
  roundQty, sourceKey, type PromoWindow,
} from "@/lib/bulk-price";
import { readPriceQuotes } from "@/lib/price-quotes";
import { SHOP_NAME_EN } from "@/lib/brand";
import { useBangkokToday } from "@/lib/use-today";
import type { SheetSpec } from "@/lib/xlsx";
import { ExcelDownloadButton } from "@/components/excel-download-button";
import { FlexibleChart } from "@/components/charts/flexible-chart";
import { ThaiDateInput } from "@/components/thai-date-input";

// ==========================================
// TYPES & CONSTANTS
// ==========================================

type Role = "owner" | "manager" | "purchasing" | "kitchen";

type Folder = {
  id: string;
  name: string;
  description: string | null;
  ingredient_id: string | null;
  created_at: string;
};

type Quote = {
  id: string;
  folder_id: string;
  source_type: SourceType;
  source_name: string;
  product_name: string | null;
  price: number;
  pack_qty: number;
  unit_code: string;
  observed_on: string;
  url: string | null;
  note: string | null;
  created_at: string;
  // Added by 202612090009_price_quote_net_cost.sql; missing before it is run.
  discount_amount?: number;
  shipping_amount?: number;
  // Added by 202612110002_price_quote_bulk_tiers.sql: the price holds from this amount (in unit_code). Null = no minimum.
  min_order_qty?: number | null;
  // Added by 202612190004_price_quote_promotions.sql: a supplier promotion's first and last day. Null = normal price.
  promo_starts_on?: string | null;
  promo_ends_on?: string | null;
};

const NET_COST_HINT = "รันไฟล์ 202612090009_price_quote_net_cost.sql ใน Supabase เพื่อใช้ช่องส่วนลดและค่าส่ง";
/** The one file the owner pastes into the Supabase SQL Editor to bring the database up to date. */
const RUN_ALL_FILE = "supabase/pending/RUN-ALL-2026-12-19.sql";
const STALE_DAYS = 60;
/** A promotion longer than this is refused (price_quotes_promo_dates_check). */
const MAX_PROMO_DAYS = 366;

type PriceKind = "normal" | "bulk" | "promo";
const PRICE_KINDS: { value: PriceKind; label: string; example: string }[] = [
  { value: "normal", label: "ราคาปกติ", example: "ราคาป้ายทั่วไป ซื้อเท่าไรก็ราคานี้" },
  { value: "bulk", label: "ราคาซื้อล็อตใหญ่", example: "ราคาส่งเมื่อซื้อถึงจำนวนขั้นต่ำ เช่น ปกติ 89 บาท/กก. ซื้อตั้งแต่ 5 กก. ได้ 79 บาท/กก." },
  { value: "promo", label: "ราคาโปรโมชัน", example: "ลดราคาช่วงหนึ่ง เช่น 69 บาท/กก. ถึง 31 ธ.ค. หมดโปรแล้วระบบกลับไปใช้ราคาปกติเอง" },
];

function daysBetween(fromIso: string, toIso: string) {
  return Math.round((Date.parse(`${toIso}T00:00:00Z`) - Date.parse(`${fromIso}T00:00:00Z`)) / 86_400_000);
}

type Unit = { code: string; name_th: string | null; symbol: string | null; dimension: string; factor_to_base: number };
type Ingredient = { id: string; name: string; base_unit_code: string };

type SourceType = "wholesale" | "supermarket" | "market" | "online" | "supplier" | "other";

const SOURCE_TYPES: { value: SourceType; label: string; examples: string }[] = [
  { value: "wholesale", label: "ห้างค้าส่ง", examples: "Makro, Big C Extra" },
  { value: "supermarket", label: "ซูเปอร์มาร์เก็ต", examples: "Lotus's, Tops, Big C" },
  { value: "market", label: "ตลาดสด", examples: "ตลาดไท, ตลาดสี่มุมเมือง" },
  { value: "online", label: "ออนไลน์", examples: "Shopee, Lazada, LINE MAN Mart" },
  { value: "supplier", label: "ผู้จำหน่ายประจำ", examples: "เจ้าที่ส่งของให้ร้าน" },
  { value: "other", label: "อื่น ๆ", examples: "" },
];
const SOURCE_LABEL = Object.fromEntries(SOURCE_TYPES.map((s) => [s.value, s.label])) as Record<SourceType, string>;

const MIGRATION_HINT =
  "ยังไม่พบตารางแฟ้มเปรียบเทียบราคา กรุณารันไฟล์ 202612090001_cost_analysis_and_price_compare.sql ใน Supabase (SQL Editor)";

const baht = new Intl.NumberFormat("th-TH", { style: "currency", currency: "THB", maximumFractionDigits: 2 });
const number = new Intl.NumberFormat("th-TH", { maximumFractionDigits: 3 });
const thaiDate = new Intl.DateTimeFormat("th-TH", { dateStyle: "medium", timeZone: "UTC" });

function describeError(error: { code?: string; message: string }) {
  if (error.code === "42P01" || error.code === "PGRST205") return MIGRATION_HINT;
  if (error.code === "42501") return "บัญชีนี้ไม่มีสิทธิ์แก้ไขหรือลบ (เฉพาะเจ้าของร้าน ผู้จัดการ และฝ่ายจัดซื้อ)";
  return error.message;
}

// ==========================================
// PAGE
// ==========================================

export default function PriceComparePage() {
  const router = useRouter();
  const supabase = useMemo(() => createClient(), []);

  const [organizationId, setOrganizationId] = useState("");
  const [role, setRole] = useState<Role | null>(null);

  const [folders, setFolders] = useState<Folder[]>([]);
  const [quotes, setQuotes] = useState<Quote[]>([]);
  const [units, setUnits] = useState<Unit[]>([]);
  const [ingredients, setIngredients] = useState<Ingredient[]>([]);
  const [latestCost, setLatestCost] = useState<Record<string, number>>({});
  const [supplierNames, setSupplierNames] = useState<string[]>([]);

  const [selectedId, setSelectedId] = useState("");
  const [comparison, setComparison] = useState<{ folderId: string; dimension: string } | null>(null);
  const [search, setSearch] = useState("");
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const [message, setMessage] = useState("");

  // New folder form
  const [showFolderForm, setShowFolderForm] = useState(false);
  const [folderName, setFolderName] = useState("");
  const [folderDescription, setFolderDescription] = useState("");
  const [folderIngredient, setFolderIngredient] = useState("");

  // New quote form
  const [sourceType, setSourceType] = useState<SourceType>("wholesale");
  const [sourceName, setSourceName] = useState("");
  const [productName, setProductName] = useState("");
  const [price, setPrice] = useState("");
  const [packQty, setPackQty] = useState("");
  const [unitCode, setUnitCode] = useState("kg");
  const today = useBangkokToday();
  const [pickedDay, setPickedDay] = useState("");
  const observedOn = pickedDay || today;
  const [url, setUrl] = useState("");
  const [note, setNote] = useState("");
  const [discount, setDiscount] = useState("");
  const [shipping, setShipping] = useState("");
  const [minOrderQty, setMinOrderQty] = useState("");
  const [priceKind, setPriceKind] = useState<PriceKind>("normal");
  const [promoStartsOn, setPromoStartsOn] = useState("");
  const [promoEndsOn, setPromoEndsOn] = useState("");
  const [netCostReady, setNetCostReady] = useState(true);
  const [bulkReady, setBulkReady] = useState(true);
  const [promoReady, setPromoReady] = useState(true);
  // How much the shop plans to buy, per folder, in the comparison unit (kg / litre / piece).
  const [plan, setPlan] = useState<{ folderId: string; value: string } | null>(null);

  const canManage = role === "owner" || role === "manager" || role === "purchasing";

  // ----------------------------------------
  // LOAD
  // ----------------------------------------

  const readQuotes = useCallback(async (orgId: string) => {
    // Falls back to older columns until 202612090009 / 202612110002 / 202612190004 are run, and says which are there.
    const { rows, netCost, bulk, promo } = await readPriceQuotes<Quote>(supabase, orgId);
    setNetCostReady(netCost);
    setBulkReady(bulk);
    setPromoReady(promo);
    return rows;
  }, [supabase]);

  const loadData = useCallback(async (orgId: string) => {
    try {
      const [loaded, quotes] = await Promise.all([
        readAll<Folder>((from, to) => supabase.from("price_compare_folders")
          .select("id, name, description, ingredient_id, created_at")
          .eq("organization_id", orgId).order("name").order("id").range(from, to)),
        readQuotes(orgId),
      ]);
      setFolders(loaded);
      setQuotes(quotes);
      setSelectedId((current) => current || (loaded[0]?.id ?? ""));
    } catch (error) {
      setError(error instanceof Error ? describeError(error) : "โหลดแฟ้มเปรียบเทียบราคาไม่สำเร็จ");
    }
  }, [supabase, readQuotes]);

  useEffect(() => {
    let cancelled = false;

    async function initialize() {
      setLoading(true);
      const { data: { user }, error: authError } = await supabase.auth.getUser();
      if (cancelled) return;
      if (authError || !user) { router.replace("/auth/login"); return; }

      const { data: member, error: memberError } = await supabase
        .from("organization_members").select("organization_id, role").eq("user_id", user.id).limit(1).maybeSingle();
      if (cancelled) return;
      if (memberError || !member) {
        setError(memberError?.message ?? "ไม่พบร้านของบัญชีนี้");
        setLoading(false);
        return;
      }
      const orgId = member.organization_id as string;
      setOrganizationId(orgId);
      setRole(member.role as Role);

      const [unitResult, ingredientResult, costResult, supplierResult] = await Promise.all([
        supabase.from("units").select("code, name_th, symbol, dimension, factor_to_base").order("code"),
        supabase.from("ingredients").select("id, name, base_unit_code").eq("organization_id", orgId).eq("is_active", true).order("name"),
        supabase.from("ingredient_latest_unit_cost").select("ingredient_id, unit_cost_base").eq("organization_id", orgId),
        supabase.from("suppliers").select("name").eq("organization_id", orgId).eq("is_active", true).order("name"),
      ]);
      if (cancelled) return;
      setUnits((unitResult.data ?? []) as Unit[]);
      setIngredients((ingredientResult.data ?? []) as Ingredient[]);
      setLatestCost(Object.fromEntries(
        ((costResult.data ?? []) as { ingredient_id: string; unit_cost_base: number }[])
          .map((c) => [c.ingredient_id, Number(c.unit_cost_base)])
      ));
      setSupplierNames(((supplierResult.data ?? []) as { name: string }[]).map((s) => s.name));

      await loadData(orgId);
      if (!cancelled) setLoading(false);
    }

    initialize();
    return () => { cancelled = true; };
  }, [supabase, router, loadData]);

  // ----------------------------------------
  // DERIVED
  // ----------------------------------------

  const unitByCode = useMemo(() => Object.fromEntries(units.map((u) => [u.code, u])), [units]);
  const ingredientById = useMemo(() => Object.fromEntries(ingredients.map((i) => [i.id, i])), [ingredients]);
  const selected = folders.find((f) => f.id === selectedId) ?? null;

  /** Price per kg / litre / piece, or null if the unit is unknown. */
  const perUnit = useCallback(
    (q: Pick<Quote, "price" | "pack_qty" | "unit_code" | "discount_amount" | "shipping_amount">) => quotePerUnit(q, unitByCode[q.unit_code]),
    [unitByCode]
  );

  const folderQuotes = useMemo(() => quotes.filter((q) => q.folder_id === selectedId), [quotes, selectedId]);

  const dimensions = useMemo(() => {
    const counts = new Map<string, number>();
    for (const q of folderQuotes) {
      const p = perUnit(q);
      if (p) counts.set(p.dimension, (counts.get(p.dimension) ?? 0) + 1);
    }
    return [...counts].sort((a, b) => b[1] - a[1]).map(([dimension]) => dimension);
  }, [folderQuotes, perUnit]);
  const linkedIngredient = selected?.ingredient_id ? ingredientById[selected.ingredient_id] : undefined;
  const linkedUnit = linkedIngredient ? unitByCode[linkedIngredient.base_unit_code] : undefined;
  const requestedDimension = comparison?.folderId === selectedId ? comparison.dimension : linkedUnit?.dimension;
  const mainDimension = requestedDimension && dimensions.includes(requestedDimension) ? requestedDimension : dimensions[0];

  /** The quote's minimum purchase in the comparison unit (kg / litre / piece); 0 = normal price. */
  const minQtyOf = useCallback(
    (q: Pick<Quote, "min_order_qty" | "unit_code">) => quoteMinQty(q, unitByCode[q.unit_code]),
    [unitByCode]
  );

  // Every source's prices today: the newest one per minimum (normal price, from 5 kg, from 20 kg...), or a cheaper
  // promotion running today. Ended and future promotions do not count.
  const sourceTiers = useMemo(() => currentTiers(folderQuotes.flatMap((q) => {
    const p = perUnit(q);
    if (!p || p.dimension !== mainDimension) return [];
    return [{
      quote: q, source: sourceKey(q.source_name), perUnit: p.value, minQty: minQtyOf(q), promo: promoWindow(q),
      day: q.observed_on, product: q.product_name,
    }];
  }), today), [folderQuotes, perUnit, mainDimension, minQtyOf, today]); // folderQuotes is already newest-first
  // Sources whose only prices are promotions that ended or have not started, or dated in the future by mistake:
  // nothing to compare until a normal price.
  const promoOnlySources = useMemo(() => {
    const counted = new Set(sourceTiers.map((tiers) => sourceKey(tiers[0].quote.source_name)));
    return [...new Map(folderQuotes
      .filter((q) => perUnit(q)?.dimension === mainDimension && !counted.has(sourceKey(q.source_name)))
      .map((q) => [sourceKey(q.source_name), q.source_name])).values()];
  }, [sourceTiers, folderQuotes, perUnit, mainDimension]);

  const planText = plan?.folderId === selectedId ? plan.value : "";
  const plannedQty = Number(planText) > 0 && Number.isFinite(Number(planText)) ? Number(planText) : 0;

  // The price each source charges for the planned amount (normal prices when none is entered), cheapest first.
  const latestBySource = useMemo(() => sourceTiers.flatMap((tiers) => {
    const best = priceForQuantity(tiers, plannedQty);
    return best ? [{ ...best, tiers, next: nextCheaperTier(tiers, plannedQty) }] : [];
  }).sort((a, b) => a.perUnit - b.perUnit), [sourceTiers, plannedQty]);
  // Sources that only sell from a bigger amount than planned: shown apart, never ranked against reachable prices.
  const minimumNotReached = useMemo(
    () => sourceTiers.filter((tiers) => !priceForQuantity(tiers, plannedQty)).map((tiers) => tiers[0]),
    [sourceTiers, plannedQty]
  );
  const hasBulkPrices = sourceTiers.some((tiers) => tiers.some((tier) => tier.minQty > 0));
  const hasRunningPromo = sourceTiers.some((tiers) => tiers.some((tier) => tier.promo));

  const perLabel = mainDimension ? PER_UNIT[mainDimension]?.label ?? "" : "";
  const cheapest = latestBySource[0];
  const priciest = latestBySource[latestBySource.length - 1];

  const actualPerUnit = linkedIngredient && linkedUnit && PER_UNIT[linkedUnit.dimension] && linkedUnit.dimension === mainDimension
    && latestCost[linkedIngredient.id] !== undefined
    ? latestCost[linkedIngredient.id] * PER_UNIT[linkedUnit.dimension].factor
    : null;

  // History line chart for one source.
  const [historySource, setHistorySource] = useState("");
  const sourceOptions = useMemo(
    () => [...new Map(folderQuotes
      .filter((q) => perUnit(q)?.dimension === mainDimension)
      .map((q) => [sourceKey(q.source_name), q.source_name])).values()],
    [folderQuotes, mainDimension, perUnit]
  );
  const activeHistorySource = sourceOptions.find((s) => sourceKey(s) === sourceKey(historySource)) ?? sourceOptions[0] ?? "";
  // One line per source: its lowest tier only (the normal price when there is one), so bulk prices do not zigzag it.
  // Promotions are left out for the same reason: the line shows how the normal price moves.
  const { historyData, historyMinQty } = useMemo(() => {
    const rows = folderQuotes.filter((q) => sourceKey(q.source_name) === sourceKey(activeHistorySource)
      && perUnit(q)?.dimension === mainDimension && !promoWindow(q));
    const lowestMin = rows.length ? Math.min(...rows.map(minQtyOf)) : 0;
    const byDay = new Map<string, number>();
    for (const q of [...rows].reverse()) {
      const p = perUnit(q);
      if (p && minQtyOf(q) === lowestMin) byDay.set(q.observed_on, p.value);
    }
    return {
      historyData: [...byDay].map(([label, value]) => ({ label, value })).sort((a, b) => a.label.localeCompare(b.label)),
      historyMinQty: lowestMin,
    };
  }, [folderQuotes, activeHistorySource, perUnit, mainDimension, minQtyOf]);

  const quoteCount = useMemo(() => {
    const counts: Record<string, number> = {};
    for (const q of quotes) counts[q.folder_id] = (counts[q.folder_id] ?? 0) + 1;
    return counts;
  }, [quotes]);

  const visibleFolders = folders.filter((f) => f.name.toLowerCase().includes(search.trim().toLowerCase()));
  const knownSources = useMemo(
    () => [...new Set([...quotes.map((q) => q.source_name), ...supplierNames])].sort((a, b) => a.localeCompare(b, "th")),
    [quotes, supplierNames]
  );

  const previewPerUnit = price && packQty ? perUnit({
    price: Number(price), pack_qty: Number(packQty), unit_code: unitCode,
    discount_amount: Number(discount) || 0, shipping_amount: Number(shipping) || 0,
  }) : null;
  // The name decides whose price it is: with a supplier's name it also fills in that supplier's orders and receipts.
  const matchingSupplier = supplierNames.find((name) => sourceKey(name) === sourceKey(sourceName));
  const isStale = (q: Quote) => Boolean(today) && daysBetween(q.observed_on, today) > STALE_DAYS;
  const formatDay = (iso: string) => thaiDate.format(new Date(`${iso}T00:00:00Z`));
  /** What a promotion's badge says today, and how to colour it. */
  const promoLabel = (window: PromoWindow) => {
    const status = promoStatus(window, today);
    if (status === "upcoming") return { status, text: `โปรเริ่ม ${formatDay(window.from)} ถึง ${formatDay(window.to)}` };
    if (status === "ended") return { status, text: `โปรหมดแล้ว (${formatDay(window.to)})` };
    const left = daysBetween(today, window.to);
    const soon = left === 0 ? " · วันนี้วันสุดท้าย" : left <= 7 ? ` · หมดในอีก ${left} วัน` : "";
    return { status, text: `ราคาโปรถึง ${formatDay(window.to)}${soon}` };
  };
  const promoBadge = (window: PromoWindow | null, extra = "") => {
    if (!window) return null;
    const { status, text } = promoLabel(window);
    const tone = status === "active" ? "bg-rose-100 text-rose-800" : "bg-slate-100 text-slate-600";
    return <span className={`inline-block rounded-lg px-1.5 py-0.5 text-xs font-medium ${tone} ${extra}`}>{text}</span>;
  };
  const priceKindOf = (q: Quote) => (promoWindow(q) ? "โปรโมชัน" : Number(q.min_order_qty ?? 0) > 0 ? "ซื้อล็อตใหญ่" : "ปกติ");
  const missingKinds = [!bulkReady && "ราคาซื้อล็อตใหญ่", !promoReady && "ราคาโปรโมชัน"].filter(Boolean) as string[];

  // Excel copy of the open folder: the comparison for the planned amount, then every recorded price.
  const excelSheets: SheetSpec[] = !selected ? [] : [
    ...(latestBySource.length || minimumNotReached.length ? [{
      name: "เทียบราคา",
      columns: [
        { header: "แหล่ง" },
        { header: `ราคาที่ได้ต่อ${perLabel}`, kind: "money" as const },
        { header: `ราคานี้เมื่อซื้อตั้งแต่ (${perLabel})`, kind: "number" as const },
        ...(plannedQty > 0 ? [{ header: `ยอดรวมเมื่อซื้อ ${number.format(plannedQty)} ${perLabel}`, kind: "money" as const }] : []),
        { header: "ขั้นถัดไป / เงื่อนไข" },
        { header: "จดเมื่อ", kind: "date" as const },
      ],
      rows: [
        ...latestBySource.map((row) => [
          row.quote.source_name, row.perUnit, row.minQty > 0 ? row.minQty : null,
          ...(plannedQty > 0 ? [row.perUnit * plannedQty] : []),
          [
            row.promo ? `ราคาโปรถึง ${formatDay(row.promo.to)}` : "",
            row.next ? `ตั้งแต่ ${number.format(row.next.minQty)} ${perLabel} ได้ ${baht.format(row.next.perUnit)}/${perLabel}` : "",
          ].filter(Boolean).join(" · "),
          row.quote.observed_on,
        ]),
        ...minimumNotReached.map((tier) => [
          tier.quote.source_name, tier.perUnit, tier.minQty,
          ...(plannedQty > 0 ? [null] : []),
          `ขายเฉพาะเมื่อซื้อตั้งแต่ ${number.format(tier.minQty)} ${perLabel}`,
          tier.quote.observed_on,
        ]),
      ],
    }] : []),
    {
      name: "ราคาทั้งหมด",
      columns: [
        { header: "วันที่เห็นราคา", kind: "date" }, { header: "แหล่ง" }, { header: "ประเภทแหล่ง" }, { header: "สินค้า / ยี่ห้อ" },
        { header: "ราคาป้าย", kind: "money" }, { header: "ส่วนลด", kind: "money" }, { header: "ค่าส่ง", kind: "money" },
        { header: "ราคาสุทธิ", kind: "money" }, { header: "ปริมาณ", kind: "number" }, { header: "หน่วย" },
        { header: "ราคานี้เมื่อซื้อตั้งแต่ (หน่วยเดียวกับปริมาณ)", kind: "number" },
        { header: "ประเภทราคา" }, { header: "โปรเริ่ม", kind: "date" }, { header: "โปรถึง", kind: "date" },
        { header: "ราคาต่อหน่วยเทียบ", kind: "money" }, { header: "หน่วยเทียบ" }, { header: "หมายเหตุ" }, { header: "ลิงก์" },
      ],
      rows: folderQuotes.map((q) => {
        const p = perUnit(q);
        const promo = promoWindow(q);
        return [
          q.observed_on, q.source_name, SOURCE_LABEL[q.source_type] ?? q.source_type, q.product_name,
          Number(q.price), Number(q.discount_amount ?? 0), Number(q.shipping_amount ?? 0), netPrice(q),
          Number(q.pack_qty), unitByCode[q.unit_code]?.symbol ?? q.unit_code,
          Number(q.min_order_qty ?? 0) > 0 ? Number(q.min_order_qty) : null,
          priceKindOf(q), promo?.from ?? null, promo?.to ?? null,
          p?.value ?? null, p?.label ?? "", q.note, q.url,
        ];
      }),
    },
  ];
  const excelName = `${SHOP_NAME_EN}-price-compare-${(selected?.name ?? "").replace(/[\\/:*?"<>|]+/g, " ").trim().slice(0, 60) || "folder"}-${today || "export"}.xlsx`;

  // ----------------------------------------
  // ACTIONS
  // ----------------------------------------

  /** Everything typed for one product. The shop and the day stay: one receipt often covers several folders. */
  function clearQuoteForm() {
    setPrice(""); setPackQty(""); setProductName(""); setUrl(""); setNote(""); setDiscount(""); setShipping(""); setMinOrderQty("");
    setPriceKind("normal"); setPromoStartsOn(""); setPromoEndsOn("");
  }

  // The open folder is gone, deleted on another device: no other folder may take its place with the price typed for it.
  if (selectedId && !loading && !selected) {
    setSelectedId("");
    clearQuoteForm();
    setError("ไม่พบแฟ้มที่เปิดไว้แล้ว อาจถูกลบจากเครื่องอื่น ถ้ากรอกราคาค้างไว้ ให้เลือกแฟ้มแล้วกรอกใหม่");
  }

  function openFolder(folder: Folder) {
    if (folder.id !== selectedId) {
      // What was typed for chicken must not be saved as the price of eggs.
      clearQuoteForm();
      const unit = unitByCode[ingredientById[folder.ingredient_id ?? ""]?.base_unit_code ?? ""];
      if (unit) setUnitCode({ mass: "kg", volume: "l" }[unit.dimension] ?? unit.code);
    }
    setSelectedId(folder.id); setHistorySource(""); setMessage(""); setError("");
  }

  async function handleLinkFolder(folder: Folder, ingredientId: string) {
    setSaving(true); setError(""); setMessage("");
    const { data, error: linkError } = await supabase.from("price_compare_folders")
      .update({ ingredient_id: ingredientId || null }).eq("id", folder.id).eq("organization_id", organizationId).select("id");
    setSaving(false);
    if (linkError || !data?.length) { setError(linkError ? describeError(linkError) : "ไม่พบแฟ้มนี้แล้ว กรุณาโหลดหน้าใหม่"); return; }
    await loadData(organizationId);
    setMessage(ingredientId
      ? `ผูกกับ "${ingredientById[ingredientId]?.name ?? ""}" แล้ว ราคาในแฟ้มนี้จะเติมให้ในใบสั่งซื้อและหน้ารับของ`
      : "เลิกผูกกับวัตถุดิบแล้ว ราคาในแฟ้มนี้จะไม่เติมในใบสั่งซื้อ");
  }

  async function handleCreateFolder(event: FormEvent) {
    event.preventDefault();
    if (!folderName.trim()) return;
    setSaving(true); setError(""); setMessage("");
    const { data, error: insertError } = await supabase.from("price_compare_folders").insert({
      organization_id: organizationId,
      name: folderName.trim(),
      description: folderDescription.trim() || null,
      ingredient_id: folderIngredient || null,
    }).select("id").single();
    setSaving(false);
    if (insertError) { setError(describeError(insertError)); return; }
    setFolderName(""); setFolderDescription(""); setFolderIngredient(""); setShowFolderForm(false);
    await loadData(organizationId);
    openFolder({ id: data.id as string, name: "", description: null, ingredient_id: folderIngredient || null, created_at: "" });
    setMessage("สร้างแฟ้มแล้ว เพิ่มราคาจากแหล่งต่าง ๆ ได้เลย");
  }

  async function handleDeleteFolder(folder: Folder) {
    if (!window.confirm(`ลบแฟ้ม "${folder.name}" และราคาทั้งหมดในแฟ้มนี้?`)) return;
    setSaving(true); setError(""); setMessage("");
    const { error: deleteError } = await supabase.from("price_compare_folders").delete().eq("id", folder.id);
    setSaving(false);
    if (deleteError) { setError(describeError(deleteError)); return; }
    clearQuoteForm();
    setSelectedId(""); // loadData opens the first folder that is left
    await loadData(organizationId);
    setMessage("ลบแฟ้มแล้ว");
  }

  async function handleAddQuote(event: FormEvent) {
    event.preventDefault();
    if (!selected) return;
    const priceValue = Number(price);
    const qtyValue = Number(packQty);
    if (!sourceName.trim() || !(priceValue > 0) || !(qtyValue > 0) || !observedOn) {
      setError("กรุณากรอก แหล่งที่ซื้อ ราคา ขนาด และวันที่ให้ครบ");
      return;
    }
    if (observedOn > today) {
      setError("วันที่เห็นราคาต้องไม่เกินวันนี้ ถ้าเป็นราคาโปรที่ยังไม่เริ่ม ให้เลือก \"ราคาโปรโมชัน\" แล้วใส่วันเริ่มโปร");
      return;
    }
    const discountValue = discount === "" ? 0 : Number(discount);
    const shippingValue = shipping === "" ? 0 : Number(shipping);
    if (!(discountValue >= 0) || !(shippingValue >= 0) || shippingValue > 999999) {
      setError("ส่วนลดและค่าส่งต้องเป็นตัวเลขตั้งแต่ 0 ขึ้นไป");
      return;
    }
    if (priceValue - discountValue + shippingValue <= 0) {
      setError("ส่วนลดมากกว่าราคา กรุณาตรวจตัวเลขอีกครั้ง");
      return;
    }
    const isBulk = priceKind === "bulk";
    const isPromo = priceKind === "promo";
    if ((isBulk && !bulkReady) || (isPromo && !promoReady)) {
      setError(`ยังจดราคาประเภทนี้ไม่ได้ ให้เจ้าของร้านรันไฟล์ ${RUN_ALL_FILE} ใน Supabase ก่อน`);
      return;
    }
    const minValue = priceKind === "normal" || minOrderQty.trim() === "" ? null : Number(minOrderQty);
    if (isBulk && minValue === null) {
      setError("ราคาซื้อล็อตใหญ่ต้องใส่จำนวนขั้นต่ำ เช่น ซื้อตั้งแต่ 5 กก.");
      return;
    }
    if (minValue !== null && !(minValue > 0 && minValue <= 999999)) {
      setError("จำนวนขั้นต่ำต้องมากกว่า 0");
      return;
    }
    const promoFrom = promoStartsOn || observedOn;
    if (isPromo) {
      if (!promoEndsOn) {
        setError("ราคาโปรโมชันต้องใส่วันสุดท้ายของโปร");
        return;
      }
      if (promoEndsOn < promoFrom) {
        setError("วันสุดท้ายของโปรต้องไม่ก่อนวันเริ่มโปร (ถ้าไม่ใส่วันเริ่ม ใช้วันที่เห็นราคา)");
        return;
      }
      if (daysBetween(promoFrom, promoEndsOn) > MAX_PROMO_DAYS) {
        setError("โปรโมชันยาวได้ไม่เกิน 1 ปี ถ้าเป็นราคาประจำให้เลือก \"ราคาปกติ\"");
        return;
      }
    }
    const cleanUrl = url.trim();
    if (cleanUrl && !/^https?:\/\//i.test(cleanUrl)) {
      setError("ลิงก์ต้องขึ้นต้นด้วย http:// หรือ https://");
      return;
    }
    setSaving(true); setError(""); setMessage("");
    const { error: insertError } = await supabase.from("price_quotes").insert({
      organization_id: organizationId,
      folder_id: selected.id,
      source_type: sourceType,
      source_name: sourceName.trim(),
      product_name: productName.trim() || null,
      price: priceValue,
      pack_qty: qtyValue,
      unit_code: unitCode,
      observed_on: observedOn,
      url: cleanUrl || null,
      note: note.trim() || null,
      ...(netCostReady ? { discount_amount: discountValue, shipping_amount: shippingValue } : {}),
      ...(bulkReady ? { min_order_qty: minValue } : {}),
      ...(promoReady
        ? { promo_starts_on: isPromo ? promoStartsOn || null : null, promo_ends_on: isPromo ? promoEndsOn : null }
        : {}),
    });
    setSaving(false);
    if (insertError) { setError(describeError(insertError)); return; }
    clearQuoteForm();
    await loadData(organizationId);
    setMessage("บันทึกราคาแล้ว");
  }

  async function handleDeleteQuote(quote: Quote) {
    if (!window.confirm(`ลบราคาจาก ${quote.source_name} วันที่ ${thaiDate.format(new Date(`${quote.observed_on}T00:00:00Z`))}?`)) return;
    setSaving(true); setError(""); setMessage("");
    const { error: deleteError } = await supabase.from("price_quotes").delete().eq("id", quote.id);
    setSaving(false);
    if (deleteError) { setError(describeError(deleteError)); return; }
    await loadData(organizationId);
  }

  // ----------------------------------------
  // RENDER
  // ----------------------------------------

  const input = "min-h-11 w-full rounded-xl border border-[#cbd8c7] bg-white px-3 py-2 text-sm";

  return (
    <main className="lablarr-workspace min-h-screen p-4 md:p-8">
      <div className="mx-auto max-w-7xl space-y-6">
        <header className="lablarr-hero rounded-3xl p-6 md:p-8">
          <div className="flex items-start gap-3 sm:gap-4">
            <span className="grid size-10 shrink-0 place-items-center rounded-xl border border-white/20 bg-white/10 sm:size-12">
              <FolderOpen className="size-5 sm:size-6" aria-hidden="true" />
            </span>
            <div>
              <h1 className="text-2xl font-bold tracking-tight sm:text-3xl">แฟ้มเปรียบเทียบราคา</h1>
              <p className="mt-2 max-w-lg text-sm leading-relaxed text-emerald-50">
                จดราคาจากหลายแหล่ง แล้วเทียบในหน่วยเดียวกันก่อนซื้อ
              </p>
            </div>
          </div>
        </header>

        {error && <p role="alert" className="rounded-lg bg-red-50 p-3 text-sm text-red-700">{error}</p>}
        {message && <p role="status" className="rounded-lg bg-emerald-50 p-3 text-sm text-emerald-800">{message}</p>}

        {!loading && missingKinds.length > 0 && (
          <section aria-labelledby="database-update-title" className="rounded-2xl border border-amber-300 bg-amber-50 p-4 text-sm text-amber-950 sm:p-5">
            <h2 id="database-update-title" className="font-semibold">
              ช่อง{missingKinds.join(" และ ")} ยังใช้ไม่ได้ เพราะฐานข้อมูลของร้านยังไม่ได้อัปเดต
            </h2>
            <p className="mt-1">ให้เจ้าของร้านทำครั้งเดียว ข้อมูลเดิมไม่หาย และรันซ้ำได้:</p>
            <ol className="mt-1 list-decimal space-y-0.5 pl-5">
              <li>เปิด Supabase Dashboard → SQL Editor → New query</li>
              <li>คัดลอกไฟล์ <code className="break-all rounded bg-white/70 px-1">{RUN_ALL_FILE}</code> ทั้งไฟล์ วาง แล้วกด Run</li>
              <li>กลับมารีเฟรชหน้านี้ ช่องจะเปิดให้ใช้</li>
            </ol>
          </section>
        )}

        {loading ? (
          <p role="status" className="text-sm text-slate-600">กำลังโหลด…</p>
        ) : (
          <div className="grid gap-5 xl:grid-cols-[minmax(0,245px)_minmax(0,1fr)]">
            {/* Folder list */}
            <aside aria-labelledby="folder-list-title" className="lablarr-panel min-w-0 self-start space-y-3 rounded-2xl p-3.5 xl:sticky xl:top-6">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h2 id="folder-list-title" className="pl-1 text-base font-bold text-emerald-950">แฟ้มสินค้า</h2>
                <button
                  type="button"
                  onClick={() => setShowFolderForm((v) => !v)}
                  aria-expanded={showFolderForm}
                  aria-controls="new-price-folder"
                  className="inline-flex min-h-10 items-center justify-center gap-1.5 rounded-xl border border-emerald-200 bg-[#e8f2e6] px-2.5 text-sm font-semibold text-emerald-900 hover:bg-[#dcebd8]"
                >
                  <FolderPlus className="size-4" aria-hidden="true" /> สร้างแฟ้มใหม่
                </button>
              </div>

              <div id="new-price-folder" hidden={!showFolderForm}>
                <form onSubmit={handleCreateFolder} className="space-y-3 rounded-xl border border-[#dce5d5] bg-[#f7f8f0] p-3">
                  <label className="block text-sm font-medium text-slate-700">
                    ชื่อแฟ้ม *
                    <input className={`${input} mt-1`} value={folderName} onChange={(e) => setFolderName(e.target.value)}
                      placeholder="เช่น อกไก่, บรอกโคลี, กล่องข้าว 2 ช่อง" maxLength={120} required />
                  </label>
                  <label className="block text-sm font-medium text-slate-700">
                    ผูกกับวัตถุดิบในคลัง (ถ้ามี)
                    <select className={`${input} mt-1`} value={folderIngredient} onChange={(e) => {
                      setFolderIngredient(e.target.value);
                      if (!folderName.trim()) setFolderName(ingredientById[e.target.value]?.name ?? "");
                    }}>
                      <option value="">— ไม่ผูก —</option>
                      {ingredients.map((i) => <option key={i.id} value={i.id}>{i.name}</option>)}
                    </select>
                    <span className="mt-1 block text-xs font-normal text-slate-500">ผูกแล้วจะเห็นราคาที่ร้านซื้อจริงล่าสุดมาเทียบด้วย</span>
                  </label>
                  <label className="block text-sm font-medium text-slate-700">
                    หมายเหตุ
                    <input className={`${input} mt-1`} value={folderDescription} onChange={(e) => setFolderDescription(e.target.value)} maxLength={500} />
                  </label>
                  <button type="submit" disabled={saving} className="min-h-11 w-full rounded-xl bg-emerald-800 px-4 text-sm font-semibold text-white hover:bg-emerald-900 disabled:opacity-50">
                    บันทึกแฟ้ม
                  </button>
                </form>
              </div>

              {folders.length > 0 && (
                <label className="relative block">
                  <Search className="pointer-events-none absolute left-3 top-3.5 size-4 text-slate-500" aria-hidden="true" />
                  <input className={`${input} pl-9`} type="search" value={search} onChange={(e) => setSearch(e.target.value)} placeholder="ค้นหาแฟ้ม…" aria-label="ค้นหาแฟ้ม" />
                </label>
              )}

              {folders.length === 0 ? (
                <p className="px-1 text-sm text-slate-600">ยังไม่มีแฟ้ม เริ่มจากสร้างแฟ้มสินค้า</p>
              ) : visibleFolders.length === 0 ? (
                <p role="status" className="px-1 text-sm text-slate-600">ไม่พบแฟ้มที่ตรงกับคำค้น</p>
              ) : (
                <ul className="flex gap-2 overflow-x-auto p-1 xl:max-h-[60vh] xl:flex-col xl:overflow-y-auto">
                  {visibleFolders.map((f) => (
                    <li key={f.id} className="max-w-[85%] shrink-0 xl:max-w-none">
                      <button
                        type="button"
                        onClick={() => openFolder(f)}
                        disabled={saving} // what is typed in another folder meanwhile would be cleared when the save ends
                        aria-current={f.id === selectedId ? "true" : undefined}
                        className={`flex min-h-11 w-full items-center gap-2 rounded-xl border px-3 py-2 text-left text-sm disabled:opacity-50 ${f.id === selectedId
                          ? "border-emerald-200 bg-[#e8f2e6] font-semibold text-emerald-950" : "border-[#edf1eb] text-slate-700 hover:border-emerald-200 hover:bg-white"}`}
                      >
                        <FolderOpen className="size-4 shrink-0" aria-hidden="true" />
                        <span className="min-w-0 flex-1 truncate">{f.name}</span>
                        <span aria-label={`${quoteCount[f.id] ?? 0} รายการราคา`} className="rounded-lg bg-white/80 px-1.5 py-0.5 text-xs text-slate-600">{quoteCount[f.id] ?? 0}</span>
                      </button>
                    </li>
                  ))}
                </ul>
              )}
            </aside>

            {/* Folder detail */}
            {!selected ? (
              <section className="rounded-xl border border-dashed border-slate-300 bg-white p-8 text-center text-sm text-slate-600">
                เลือกหรือสร้างแฟ้มสินค้าเพื่อเริ่มเปรียบเทียบราคา
              </section>
            ) : (
              <div className="min-w-0 space-y-5">
                <div className="lablarr-panel flex flex-wrap items-start justify-between gap-3 rounded-2xl p-4 sm:p-5">
                  <div className="min-w-0">
                    <h2 className="break-words text-xl font-bold text-emerald-950 sm:text-2xl">{selected.name}</h2>
                    {selected.description && <p className="text-sm text-slate-600">{selected.description}</p>}
                    {canManage ? (
                      <label className="mt-2 flex flex-wrap items-center gap-2 text-sm text-emerald-900">
                        วัตถุดิบในคลัง
                        <select className="min-h-10 max-w-full rounded-lg border border-[#cbd8c7] bg-white px-2 text-sm text-slate-900"
                          value={selected.ingredient_id ?? ""} disabled={saving}
                          onChange={(event) => handleLinkFolder(selected, event.target.value)}>
                          <option value="">— ยังไม่ผูก —</option>
                          {selected.ingredient_id && !linkedIngredient && <option value={selected.ingredient_id}>วัตถุดิบที่ปิดใช้งาน</option>}
                          {ingredients.map((i) => <option key={i.id} value={i.id}>{i.name}</option>)}
                        </select>
                      </label>
                    ) : linkedIngredient && <p className="mt-1 text-sm text-emerald-900">วัตถุดิบในคลัง · {linkedIngredient.name}</p>}
                    {canManage && !selected.ingredient_id && (
                      <p className="mt-1 text-xs text-slate-600">ผูกแล้ว ราคาในแฟ้มนี้จะเติมให้เองในใบสั่งซื้อและหน้ารับของ</p>
                    )}
                  </div>
                  <div className="flex flex-wrap items-center gap-2">
                    <a href="#new-price-quote"
                      className="inline-flex min-h-11 items-center gap-1.5 rounded-xl bg-emerald-800 px-3 text-sm font-semibold text-white hover:bg-emerald-900">
                      <Plus className="size-4" aria-hidden="true" /> จดราคา <ArrowDown className="size-3.5" aria-hidden="true" />
                    </a>
                    {folderQuotes.length > 0 && (
                      <ExcelDownloadButton filename={excelName} sheets={excelSheets} shareTitle={`แฟ้มราคา ${selected.name}`} />
                    )}
                    {canManage && (
                      <button type="button" onClick={() => handleDeleteFolder(selected)} disabled={saving}
                        className="inline-flex min-h-11 items-center gap-1.5 rounded-xl px-2.5 text-sm text-red-700 hover:bg-red-50 disabled:opacity-50">
                        <Trash2 className="size-4" aria-hidden="true" /> ลบแฟ้ม
                      </button>
                    )}
                  </div>
                </div>

                {dimensions.length > 1 && (
                  <label className="lablarr-panel flex flex-wrap items-center gap-3 rounded-xl p-3 text-sm font-medium text-emerald-950">
                    หน่วยเปรียบเทียบราคา
                    <select className="rounded-lg border border-emerald-200 bg-white px-3 py-2" value={mainDimension}
                      onChange={(event) => setComparison({ folderId: selectedId, dimension: event.target.value })}>
                      {dimensions.map((dimension) => <option key={dimension} value={dimension}>ต่อ{PER_UNIT[dimension].label}</option>)}
                    </select>
                  </label>
                )}

                {/* How much to buy: bulk prices */}
                {sourceTiers.length > 0 && (
                  <section className="lablarr-panel space-y-3 rounded-2xl p-4 sm:p-5" aria-labelledby="bulk-plan-heading">
                    <div className="flex flex-wrap items-end justify-between gap-3">
                      <div className="min-w-0 max-w-xl">
                        <h3 id="bulk-plan-heading" className="text-lg font-semibold text-emerald-950">ซื้อเท่าไร ได้ราคาเท่าไร</h3>
                        <p className="text-sm text-slate-600">
                          ใส่จำนวนที่จะซื้อ ระบบเลือกราคาที่ได้จริงวันนี้ของแต่ละแหล่ง ทั้งราคาซื้อล็อตใหญ่และราคาโปรที่ยังไม่หมด แล้วคิดยอดรวมให้
                          {!hasBulkPrices && " · จดราคาซื้อล็อตใหญ่ได้โดยเลือก \"ราคาซื้อล็อตใหญ่\" ในฟอร์มด้านล่าง"}
                        </p>
                      </div>
                      <label className="text-sm font-medium text-slate-700">
                        จะซื้อทั้งหมด ({perLabel})
                        <input className={`${input} mt-1 sm:w-40`} type="number" inputMode="decimal" min="0" step="any"
                          value={planText} onChange={(e) => setPlan({ folderId: selectedId, value: e.target.value })} placeholder="เช่น 5" />
                      </label>
                    </div>
                    {(hasBulkPrices || hasRunningPromo || plannedQty > 0) && (
                      <ul className="divide-y divide-[#e8eee4] text-sm" aria-label="ราคาที่ได้ตามจำนวนที่ซื้อ">
                        {latestBySource.map((row) => (
                          <li key={row.quote.id} className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1 py-2.5">
                            <div className="min-w-0">
                              <p className="break-words font-semibold text-emerald-950">
                                {row.quote.source_name}
                                {row.quote.id === cheapest?.quote.id && latestBySource.length > 1 && (
                                  <span className="ml-2 rounded-lg bg-emerald-800 px-1.5 py-0.5 text-xs font-medium text-white">ถูกสุด</span>
                                )}
                              </p>
                              {promoBadge(row.promo)}
                              {row.tiers.length > 1 && (
                                <p className="text-xs text-slate-600">
                                  {row.tiers.map((tier) => (
                                    <span key={tier.quote.id} className={`mr-2 inline-block ${tier.quote.id === row.quote.id ? "font-semibold text-emerald-900" : ""}`}>
                                      {tier.minQty > 0 ? `ตั้งแต่ ${number.format(tier.minQty)} ${perLabel}` : "ปกติ"}
                                      {tier.promo ? " (โปร)" : ""} {baht.format(tier.perUnit)}
                                    </span>
                                  ))}
                                </p>
                              )}
                              {row.next && (
                                <p className="text-xs font-medium text-amber-800">
                                  {plannedQty > 0
                                    ? `ซื้อเพิ่มอีก ${number.format(roundQty(row.next.minQty - plannedQty))} ${perLabel} (รวม ${number.format(row.next.minQty)} ${perLabel}) จะได้ ${baht.format(row.next.perUnit)}/${perLabel}`
                                    : `ถ้าซื้อตั้งแต่ ${number.format(row.next.minQty)} ${perLabel} จะได้ ${baht.format(row.next.perUnit)}/${perLabel}`}
                                </p>
                              )}
                            </div>
                            <p className="text-right tabular-nums">
                              <span className="font-bold text-emerald-950">{baht.format(row.perUnit)}/{perLabel}</span>
                              {row.minQty > 0 && <span className="block text-xs text-slate-600">ราคาซื้อตั้งแต่ {number.format(row.minQty)} {perLabel}</span>}
                              {plannedQty > 0 && <span className="block text-xs text-slate-700">รวม {baht.format(row.perUnit * plannedQty)}</span>}
                            </p>
                          </li>
                        ))}
                        {minimumNotReached.map((tier) => (
                          <li key={tier.quote.id} className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1 py-2.5 text-slate-600">
                            <p className="min-w-0 break-words">
                              <span className="font-semibold text-slate-800">{tier.quote.source_name}</span>
                              <span className="block text-xs text-amber-800">
                                ขายเฉพาะเมื่อซื้อตั้งแต่ {number.format(tier.minQty)} {perLabel}
                                {plannedQty > 0 ? ` (ขาดอีก ${number.format(roundQty(tier.minQty - plannedQty))} ${perLabel})` : ""}
                              </span>
                            </p>
                            <p className="tabular-nums">{baht.format(tier.perUnit)}/{perLabel}</p>
                          </li>
                        ))}
                      </ul>
                    )}
                    {promoOnlySources.length > 0 && (
                      <p className="text-xs text-slate-600">
                        ยังไม่นำมาเทียบ: {promoOnlySources.join(", ")} — มีแต่ราคาโปรที่หมดแล้วหรือยังไม่เริ่ม หรือราคาที่ลงวันที่ล่วงหน้า จดราคาปกติของแหล่งนี้เพิ่มเพื่อเทียบ
                      </p>
                    )}
                  </section>
                )}

                {/* Summary */}
                {cheapest && (
                  <div className="grid gap-3 sm:grid-cols-2 2xl:grid-cols-3">
                    <div className="min-w-0 rounded-2xl border border-[#194a36] bg-[#174531] p-4 text-emerald-50 sm:p-5 2xl:col-span-1">
                      <p className="flex items-center gap-2 text-sm font-semibold">
                        <Trophy className="size-4 text-[#f2d99c]" aria-hidden="true" />
                        {plannedQty > 0 ? `ราคาต่ำสุดเมื่อซื้อ ${number.format(plannedQty)} ${perLabel}` : "ราคาต่ำสุดที่จด"}
                      </p>
                      <p className="mt-2 break-words text-3xl font-bold tabular-nums">{baht.format(cheapest.perUnit)}<span className="text-sm font-medium">/{perLabel}</span></p>
                      <p className="mt-1 break-words text-sm">{cheapest.quote.source_name}</p>
                      {cheapest.minQty > 0 && <p className="text-xs text-emerald-100">ราคาเมื่อซื้อตั้งแต่ {number.format(cheapest.minQty)} {perLabel}</p>}
                      {cheapest.promo && <p className="mt-1 text-xs font-semibold text-[#f2d99c]">{promoLabel(cheapest.promo).text}</p>}
                      {plannedQty > 0 && <p className="mt-1 text-sm font-semibold tabular-nums">รวม {baht.format(cheapest.perUnit * plannedQty)}</p>}
                      <time dateTime={cheapest.quote.observed_on} className="mt-2 block text-xs text-emerald-100">จดเมื่อ {thaiDate.format(new Date(`${cheapest.quote.observed_on}T00:00:00Z`))}</time>
                      {isStale(cheapest.quote) && (
                        <p className="mt-1 text-xs font-semibold text-[#f2d99c]">ราคานี้จดไว้เกิน {STALE_DAYS} วัน ควรเช็กราคาใหม่</p>
                      )}
                    </div>
                    <div className="lablarr-panel min-w-0 rounded-2xl p-4 sm:p-5">
                      <p className="flex items-center gap-2 text-sm font-semibold text-emerald-950"><TrendingDown className="size-4 text-emerald-700" aria-hidden="true" /> ส่วนต่างราคาต่ำสุดกับสูงสุด</p>
                      <p className="mt-2 break-words text-2xl font-bold tabular-nums text-emerald-950">
                        {latestBySource.length > 1 ? baht.format(priciest.perUnit - cheapest.perUnit) : "—"}
                        {latestBySource.length > 1 && <span className="text-base font-medium">/{perLabel}</span>}
                      </p>
                      <p className="text-sm text-slate-600">
                        {latestBySource.length > 1
                          ? `ซื้อที่ ${cheapest.quote.source_name} ถูกกว่า ${priciest.quote.source_name} ${Math.round((1 - cheapest.perUnit / priciest.perUnit) * 100)}%`
                          : "เพิ่มราคาจากแหล่งอื่นเพื่อเปรียบเทียบ"}
                      </p>
                    </div>
                    <div className="lablarr-panel min-w-0 rounded-2xl p-4 sm:col-span-2 sm:p-5 2xl:col-span-1">
                      <p className="flex items-center gap-2 text-sm font-semibold text-emerald-950"><PackageCheck className="size-4 text-emerald-700" aria-hidden="true" /> ราคาที่ร้านซื้อจริงล่าสุด</p>
                      <p className="mt-2 break-words text-2xl font-bold tabular-nums text-emerald-950">
                        {actualPerUnit !== null ? <>{baht.format(actualPerUnit)}<span className="text-base font-medium">/{perLabel}</span></> : "—"}
                      </p>
                      <p className="text-sm text-slate-600">
                        {actualPerUnit === null
                          ? linkedUnit && linkedUnit.dimension !== mainDimension
                            ? "เลือกหน่วยเดียวกับวัตถุดิบในคลังเพื่อเทียบราคาที่ซื้อจริง"
                            : linkedIngredient ? "ยังไม่มีราคาซื้อจากคลัง" : "ผูกแฟ้มกับวัตถุดิบเพื่อดูค่านี้"
                          : actualPerUnit > cheapest.perUnit
                            ? `แพงกว่าแหล่งที่ถูกที่สุด ${baht.format(actualPerUnit - cheapest.perUnit)}/${perLabel}`
                            : "ร้านซื้อได้ราคาดีที่สุดแล้ว"}
                      </p>
                    </div>
                  </div>
                )}

                {latestBySource.length > 0 && (
                  <FlexibleChart
                    title={`ราคาต่อ${perLabel} แยกตามแหล่ง (${plannedQty > 0 ? `เมื่อซื้อ ${number.format(plannedQty)} ${perLabel}` : "ราคาล่าสุด"})`}
                    description="ราคาสุทธิ (หักส่วนลด รวมค่าส่ง) · แท่งสีเขียว = ถูกที่สุด"
                    data={latestBySource.map((r) => ({ label: r.quote.source_name, value: r.perUnit }))}
                    kinds={["bar"]}
                    measure="rate"
                    valueSuffix={`/${perLabel}`}
                    highlightFirst
                  />
                )}

                {sourceOptions.length > 0 && (
                  <div className="space-y-2">
                    <label className="flex flex-wrap items-center gap-2 text-sm font-medium text-slate-700">
                      ดูราคาย้อนหลังของ
                      <select className="rounded-lg border border-slate-300 bg-white px-3 py-1.5" value={activeHistorySource}
                        onChange={(e) => setHistorySource(e.target.value)}>
                        {sourceOptions.map((s) => <option key={s} value={s}>{s}</option>)}
                      </select>
                    </label>
                    <FlexibleChart
                      title={`ราคาย้อนหลัง · ${activeHistorySource}`}
                      description={[
                        historyMinQty > 0 ? `ราคาเมื่อซื้อตั้งแต่ ${number.format(historyMinQty)} ${perLabel}` : "",
                        historyData.length < 2 ? "จดราคาจากแหล่งนี้หลายวันเพื่อดูแนวโน้ม" : "",
                      ].filter(Boolean).join(" · ") || undefined}
                      data={historyData}
                      kinds={["line", "column"]}
                      labelType="day"
                      measure="rate"
                      valueSuffix={`/${perLabel}`}
                    />
                  </div>
                )}

                {/* Add quote */}
                <form id="new-price-quote" onSubmit={handleAddQuote} className="lablarr-panel scroll-mt-20 space-y-4 rounded-2xl p-4 sm:p-5">
                  <h3 className="break-words text-lg font-bold text-emerald-950">จดราคาใหม่ · {selected.name}</h3>
                  <fieldset>
                    <legend className="mb-1.5 text-sm font-medium text-slate-700">ประเภทราคา</legend>
                    <div className="grid gap-2 sm:grid-cols-3">
                      {PRICE_KINDS.map((kind) => {
                        const unavailable = (kind.value === "bulk" && !bulkReady) || (kind.value === "promo" && !promoReady);
                        const chosen = priceKind === kind.value;
                        return (
                          <label key={kind.value} className={`flex gap-2.5 rounded-xl border p-3 text-sm ${
                            chosen ? "border-emerald-600 bg-emerald-50" : "border-[#dce5d5] bg-white"
                          } ${unavailable ? "cursor-not-allowed opacity-60" : "cursor-pointer hover:border-emerald-400"}`}>
                            <input type="radio" name="price-kind" value={kind.value} checked={chosen} disabled={unavailable}
                              onChange={() => setPriceKind(kind.value)} className="mt-0.5 size-4 shrink-0 accent-emerald-700" />
                            <span className="min-w-0">
                              <span className="block font-semibold text-emerald-950">{kind.label}</span>
                              <span className="block text-xs text-slate-600">
                                {unavailable ? "ยังใช้ไม่ได้ ต้องอัปเดตฐานข้อมูลก่อน (ดูกล่องสีเหลืองด้านบน)" : kind.example}
                              </span>
                            </span>
                          </label>
                        );
                      })}
                    </div>
                  </fieldset>
                  <div className="grid gap-3 md:grid-cols-3">
                    <label className="text-sm font-medium text-slate-700">
                      ประเภทแหล่ง
                      <select className={`${input} mt-1`} value={sourceType} onChange={(e) => setSourceType(e.target.value as SourceType)}>
                        {SOURCE_TYPES.map((s) => (
                          <option key={s.value} value={s.value}>{s.label}{s.examples ? ` (${s.examples})` : ""}</option>
                        ))}
                      </select>
                    </label>
                    <label className="text-sm font-medium text-slate-700">
                      ชื่อร้าน / แหล่ง *
                      <input className={`${input} mt-1`} list="price-source-names" value={sourceName}
                        onChange={(e) => setSourceName(e.target.value)} placeholder="เช่น Makro บางนา" maxLength={120} required />
                      <datalist id="price-source-names">
                        {knownSources.map((s) => <option key={s} value={s} />)}
                      </datalist>
                      {sourceName.trim() && supplierNames.length > 0 && (
                        <span className={`mt-1 block text-xs font-normal ${matchingSupplier ? "text-emerald-800" : "text-slate-600"}`}>
                          {matchingSupplier
                            ? `ตรงกับผู้จำหน่าย "${matchingSupplier}" ราคานี้จะเติมในใบสั่งซื้อให้`
                            : "ไม่ตรงกับชื่อผู้จำหน่ายในระบบ ใช้เทียบราคาได้ แต่จะไม่เติมในใบสั่งซื้อ"}
                        </span>
                      )}
                    </label>
                    <label className="text-sm font-medium text-slate-700">
                      ชื่อสินค้า / ยี่ห้อ
                      <input className={`${input} mt-1`} value={productName} onChange={(e) => setProductName(e.target.value)}
                        placeholder="เช่น อกไก่ CP แพ็ก 2 กก." maxLength={200} />
                    </label>
                    <label className="text-sm font-medium text-slate-700">
                      ราคาป้าย (บาท) *
                      <input className={`${input} mt-1`} type="number" inputMode="decimal" min="0.01" step="0.01"
                        value={price} onChange={(e) => setPrice(e.target.value)} required />
                    </label>
                    <div className="grid grid-cols-2 gap-2">
                      <label className="text-sm font-medium text-slate-700">
                        ส่วนลด (บาท)
                        <input className={`${input} mt-1`} type="number" inputMode="decimal" min="0" step="0.01"
                          value={discount} onChange={(e) => setDiscount(e.target.value)} placeholder="0" disabled={!netCostReady} />
                      </label>
                      <label className="text-sm font-medium text-slate-700">
                        ค่าส่ง (บาท)
                        <input className={`${input} mt-1`} type="number" inputMode="decimal" min="0" step="0.01"
                          value={shipping} onChange={(e) => setShipping(e.target.value)} placeholder="0" disabled={!netCostReady} />
                      </label>
                    </div>
                    <div className="grid grid-cols-2 gap-2">
                      <label className="text-sm font-medium text-slate-700">
                        ได้ปริมาณ *
                        <input className={`${input} mt-1`} type="number" inputMode="decimal" min="0.001" step="any"
                          value={packQty} onChange={(e) => setPackQty(e.target.value)} required />
                      </label>
                      <label className="text-sm font-medium text-slate-700">
                        หน่วย
                        <select className={`${input} mt-1`} value={unitCode} onChange={(e) => setUnitCode(e.target.value)}>
                          {units.map((u) => <option key={u.code} value={u.code}>{u.name_th ?? u.code}</option>)}
                        </select>
                      </label>
                    </div>
                    {priceKind !== "normal" && (
                      <label className="text-sm font-medium text-slate-700">
                        {priceKind === "bulk"
                          ? `ซื้อตั้งแต่ (${unitByCode[unitCode]?.symbol ?? unitCode}) *`
                          : `โปรนี้ต้องซื้อตั้งแต่ (${unitByCode[unitCode]?.symbol ?? unitCode})`}
                        <input className={`${input} mt-1`} type="number" inputMode="decimal" min="0.001" step="any"
                          value={minOrderQty} onChange={(e) => setMinOrderQty(e.target.value)} required={priceKind === "bulk"}
                          placeholder={priceKind === "bulk" ? "เช่น 5" : "เว้นว่าง = ไม่มีขั้นต่ำ"} disabled={!bulkReady} />
                      </label>
                    )}
                    {priceKind === "promo" && (
                      <>
                        <fieldset>
                          <legend className="mb-1 text-sm font-medium text-slate-700">โปรเริ่ม (เว้นว่าง = วันที่เห็นราคา)</legend>
                          <ThaiDateInput label="วันเริ่มโปร" value={promoStartsOn} onChange={setPromoStartsOn} yearsForward={1} />
                        </fieldset>
                        <fieldset>
                          <legend className="mb-1 text-sm font-medium text-slate-700">โปรถึงวันที่ (วันสุดท้าย) *</legend>
                          <ThaiDateInput label="วันสุดท้ายของโปร" value={promoEndsOn} onChange={setPromoEndsOn} yearsForward={2} required />
                        </fieldset>
                      </>
                    )}
                    <fieldset>
                      <legend className="mb-1 text-sm font-medium text-slate-700">วันที่เห็นราคา *</legend>
                      <ThaiDateInput label="วันที่เห็นราคา" value={observedOn} onChange={setPickedDay} yearsForward={0} max={today} required />
                    </fieldset>
                    <label className="text-sm font-medium text-slate-700 md:col-span-2">
                      ลิงก์ (ถ้าเป็นร้านออนไลน์)
                      <input className={`${input} mt-1`} type="url" value={url} onChange={(e) => setUrl(e.target.value)} placeholder="https://" maxLength={1000} />
                    </label>
                    <label className="text-sm font-medium text-slate-700">
                      หมายเหตุ
                      <input className={`${input} mt-1`} value={note} onChange={(e) => setNote(e.target.value)}
                        placeholder="เช่น เฉพาะสมาชิก, เฉพาะสาขานี้" maxLength={500} />
                    </label>
                  </div>
                  <p className="text-xs text-slate-600">
                    {netCostReady
                      ? "ค่าส่งใส่เฉพาะส่วนของสินค้านี้ ถ้าสั่งหลายอย่างในบิลเดียวให้แบ่งตามสัดส่วน · ระบบเทียบด้วยราคาสุทธิ = ราคาป้าย − ส่วนลด + ค่าส่ง"
                      : NET_COST_HINT}
                    {" · "}
                    ราคาล็อตใหญ่และราคาโปรให้จดแยกเป็นอีกรายการของแหล่งเดิม ราคาปกติที่จดไว้ยังอยู่ ระบบเลือกราคาที่ถูกกว่าตามจำนวนที่ซื้อและวันที่ให้เอง
                  </p>
                  <div className="flex flex-wrap items-center gap-3">
                    <button type="submit" disabled={saving}
                      className="rounded-lg bg-emerald-700 px-4 py-2.5 text-sm font-semibold text-white hover:bg-emerald-800 disabled:opacity-50">
                      บันทึกราคา
                    </button>
                    {previewPerUnit && (
                      <p className="text-sm text-slate-700">
                        {(Number(discount) > 0 || Number(shipping) > 0) && <>สุทธิ {baht.format(netPrice({ price: Number(price), discount_amount: Number(discount) || 0, shipping_amount: Number(shipping) || 0 }))} </>}
                        = <strong className="tabular-nums">{baht.format(previewPerUnit.value)}</strong> ต่อ{previewPerUnit.label}
                        {priceKind !== "normal" && Number(minOrderQty) > 0 && (
                          <> เมื่อซื้อตั้งแต่ {number.format(Number(minOrderQty))} {unitByCode[unitCode]?.symbol ?? unitCode}</>
                        )}
                        {priceKind === "promo" && promoEndsOn && <> · ราคาโปรถึง {formatDay(promoEndsOn)}</>}
                      </p>
                    )}
                  </div>
                </form>

                {/* All quotes */}
                <section className="lablarr-panel space-y-3 rounded-2xl p-4 sm:p-5">
                  <h3 className="text-lg font-semibold text-slate-900">ราคาทั้งหมดในแฟ้มนี้</h3>
                  {folderQuotes.length === 0 ? (
                    <p className="text-sm text-slate-600">ยังไม่มีราคา จดราคาแรกจากฟอร์มด้านบน</p>
                  ) : (
                    <div className="relative md:overflow-x-auto">
                      <table aria-label="ราคาทั้งหมดในแฟ้มนี้" role="table" className="block w-full text-sm md:table md:min-w-[640px]">
                        <thead role="rowgroup" className="sr-only bg-slate-50 text-slate-700 md:not-sr-only md:table-header-group">
                          <tr role="row">
                            <th scope="col" className="px-3 py-2 text-left">วันที่</th>
                            <th scope="col" className="px-3 py-2 text-left">แหล่ง</th>
                            <th scope="col" className="px-3 py-2 text-left">สินค้า</th>
                            <th scope="col" className="px-3 py-2 text-right">ราคาสุทธิ</th>
                            <th scope="col" className="px-3 py-2 text-right">ปริมาณ</th>
                            <th scope="col" className="px-3 py-2 text-right">ราคาต่อหน่วย</th>
                            <th scope="col" className="px-3 py-2"><span className="sr-only">จัดการ</span></th>
                          </tr>
                        </thead>
                        <tbody role="rowgroup" className="block divide-y divide-[#e8eee4] md:table-row-group">
                          {folderQuotes.map((q) => {
                            const p = perUnit(q);
                            const isBest = cheapest?.quote.id === q.id;
                            const unit = unitByCode[q.unit_code];
                            return (
                              <tr key={q.id} role="row" className={`grid grid-cols-2 items-baseline gap-x-3 gap-y-2.5 px-2 py-3 md:table-row md:p-0 ${isBest ? "bg-emerald-50/70" : ""}`}>
                                <td role="cell" className="order-2 text-right text-xs whitespace-nowrap text-slate-600 md:px-3 md:py-2 md:text-left md:text-sm">
                                  <time dateTime={q.observed_on}>{thaiDate.format(new Date(`${q.observed_on}T00:00:00Z`))}</time>
                                  {isStale(q) && <span className="block text-xs font-medium text-amber-800">เกิน {STALE_DAYS} วัน</span>}
                                  {today && q.observed_on > today && <span className="block text-xs font-medium text-amber-800">ลงวันที่ล่วงหน้า ยังไม่นำมาใช้</span>}
                                </td>
                                <td role="cell" className="order-1 min-w-0 break-words md:px-3 md:py-2">
                                  <span className="font-semibold text-emerald-950">{q.source_name}</span>
                                  <span className="block text-xs text-slate-600">{SOURCE_LABEL[q.source_type]}</span>
                                </td>
                                <td role="cell" className="order-3 col-span-2 min-w-0 break-words text-slate-700 empty:hidden md:px-3 md:py-2 md:empty:table-cell">
                                  {q.product_name}
                                  {q.note && <span className="block text-xs text-slate-600">{q.note}</span>}
                                  {q.url && (
                                    <a href={q.url} target="_blank" rel="noopener noreferrer" className="inline-flex min-h-8 items-center gap-1 text-xs font-medium text-emerald-800 underline underline-offset-2">
                                      เปิดลิงก์สินค้า <ExternalLink className="size-3" aria-hidden="true" />
                                    </a>
                                  )}
                                </td>
                                <td role="cell" className="order-4 tabular-nums md:px-3 md:py-2 md:text-right">
                                  <span className="block text-xs text-slate-600 md:hidden">ราคาสุทธิ</span>
                                  {baht.format(netPrice(q))}
                                  {(Number(q.discount_amount ?? 0) > 0 || Number(q.shipping_amount ?? 0) > 0) && (
                                    <span className="block text-xs text-slate-500">
                                      ป้าย {baht.format(Number(q.price))}
                                      {Number(q.discount_amount ?? 0) > 0 && ` − ลด ${baht.format(Number(q.discount_amount))}`}
                                      {Number(q.shipping_amount ?? 0) > 0 && ` + ส่ง ${baht.format(Number(q.shipping_amount))}`}
                                    </span>
                                  )}
                                  {promoBadge(promoWindow(q), "mt-1")}
                                </td>
                                <td role="cell" className="order-5 text-right tabular-nums md:px-3 md:py-2">
                                  <span className="block text-xs text-slate-600 md:hidden">ปริมาณ</span>
                                  {number.format(Number(q.pack_qty))} {unit?.symbol ?? q.unit_code}
                                  {Number(q.min_order_qty ?? 0) > 0 && (
                                    <span className="block text-xs font-medium text-amber-800">
                                      เมื่อซื้อตั้งแต่ {number.format(Number(q.min_order_qty))} {unit?.symbol ?? q.unit_code}
                                    </span>
                                  )}
                                </td>
                                <td role="cell" className="order-6 min-w-0 md:px-3 md:py-2 md:text-right">
                                  <span className="block text-xs text-slate-600 md:hidden">ราคาต่อหน่วย</span>
                                  <span className="font-bold tabular-nums text-emerald-950">
                                  {p ? `${baht.format(p.value)}/${p.label}` : "—"}
                                  </span>
                                  {isBest && <span className="ml-1 inline-block rounded-lg bg-emerald-800 px-1.5 py-0.5 text-xs font-medium text-white">ถูกสุด</span>}
                                </td>
                                <td role="cell" className="order-7 text-right md:px-3 md:py-2">
                                  {canManage && (
                                    <button type="button" onClick={() => handleDeleteQuote(q)} disabled={saving}
                                      aria-label={`ลบราคาจาก ${q.source_name}`}
                                      className="inline-grid size-11 place-items-center rounded-xl text-slate-500 hover:bg-red-50 hover:text-red-700 disabled:opacity-50 md:size-9">
                                      <Trash2 className="size-4" aria-hidden="true" />
                                    </button>
                                  )}
                                </td>
                              </tr>
                            );
                          })}
                        </tbody>
                      </table>
                    </div>
                  )}
                </section>
              </div>
            )}
          </div>
        )}
      </div>
    </main>
  );
}
