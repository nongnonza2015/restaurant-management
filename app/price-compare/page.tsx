"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import type { FormEvent } from "react";
import { useRouter } from "next/navigation";
import { ExternalLink, FolderOpen, FolderPlus, Trash2, Trophy } from "lucide-react";
import { createClient } from "@/lib/supabase/client";
import { readAll } from "@/lib/read-all";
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
};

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

// Price is compared per this many base units: 1 kg, 1 litre, 1 piece.
const PER_UNIT: Record<string, { factor: number; label: string }> = {
  mass: { factor: 1000, label: "กก." },
  volume: { factor: 1000, label: "ลิตร" },
  count: { factor: 1, label: "ชิ้น" },
};

const MIGRATION_HINT =
  "ยังไม่พบตารางแฟ้มเปรียบเทียบราคา กรุณารันไฟล์ 202612090001_cost_analysis_and_price_compare.sql ใน Supabase (SQL Editor)";

const baht = new Intl.NumberFormat("th-TH", { style: "currency", currency: "THB", maximumFractionDigits: 2 });
const number = new Intl.NumberFormat("th-TH", { maximumFractionDigits: 3 });
const thaiDate = new Intl.DateTimeFormat("th-TH", { dateStyle: "medium", timeZone: "UTC" });
const bangkokDate = new Intl.DateTimeFormat("sv-SE", { timeZone: "Asia/Bangkok" });

function describeError(error: { code?: string; message: string }) {
  if (error.code === "42P01" || error.code === "PGRST205") return MIGRATION_HINT;
  if (error.code === "42501") return "บัญชีนี้ไม่มีสิทธิ์แก้ไขหรือลบ (เฉพาะเจ้าของร้าน ผู้จัดการ และฝ่ายจัดซื้อ)";
  return error.message;
}

function sourceKey(name: string) {
  return name.trim().toLowerCase();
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
  // Set to today in the effect below: reading the clock during render breaks prerendering.
  const [observedOn, setObservedOn] = useState("");
  const [url, setUrl] = useState("");
  const [note, setNote] = useState("");

  const canManage = role === "owner" || role === "manager" || role === "purchasing";

  // ----------------------------------------
  // LOAD
  // ----------------------------------------

  const loadData = useCallback(async (orgId: string) => {
    try {
      const [loaded, quotes] = await Promise.all([
        readAll<Folder>((from, to) => supabase.from("price_compare_folders")
          .select("id, name, description, ingredient_id, created_at")
          .eq("organization_id", orgId).order("name").order("id").range(from, to)),
        readAll<Quote>((from, to) => supabase.from("price_quotes")
          .select("id, folder_id, source_type, source_name, product_name, price, pack_qty, unit_code, observed_on, url, note, created_at")
          .eq("organization_id", orgId).order("observed_on", { ascending: false })
          .order("created_at", { ascending: false }).order("id").range(from, to)),
      ]);
      setFolders(loaded);
      setQuotes(quotes);
      setSelectedId((current) => (loaded.some((f) => f.id === current) ? current : loaded[0]?.id ?? ""));
    } catch (error) {
      setError(error instanceof Error ? describeError(error) : "โหลดแฟ้มเปรียบเทียบราคาไม่สำเร็จ");
    }
  }, [supabase]);

  useEffect(() => {
    let cancelled = false;

    async function initialize() {
      setLoading(true);
      setObservedOn((current) => current || bangkokDate.format(new Date()));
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
  const perUnit = useCallback((q: Pick<Quote, "price" | "pack_qty" | "unit_code">) => {
    const unit = unitByCode[q.unit_code];
    const per = unit && PER_UNIT[unit.dimension];
    if (!unit || !per) return null;
    const baseQty = Number(q.pack_qty) * Number(unit.factor_to_base);
    const value = (Number(q.price) / baseQty) * per.factor;
    if (!Number.isFinite(baseQty) || baseQty <= 0 || !Number.isFinite(value) || value <= 0) return null;
    return { value, label: per.label, dimension: unit.dimension };
  }, [unitByCode]);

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

  // Latest quote per source, cheapest first.
  const latestBySource = useMemo(() => {
    const seen = new Map<string, Quote>();
    for (const q of folderQuotes) {
      const p = perUnit(q);
      if (!p || p.dimension !== mainDimension) continue;
      const key = sourceKey(q.source_name);
      if (!seen.has(key)) seen.set(key, q); // folderQuotes is already newest-first
    }
    return [...seen.values()]
      .map((q) => ({ quote: q, perUnit: perUnit(q)!.value }))
      .sort((a, b) => a.perUnit - b.perUnit);
  }, [folderQuotes, perUnit, mainDimension]);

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
  const historyData = useMemo(() => {
    const byDay = new Map<string, number>();
    for (const q of [...folderQuotes].reverse()) {
      if (sourceKey(q.source_name) !== sourceKey(activeHistorySource)) continue;
      const p = perUnit(q);
      if (p && p.dimension === mainDimension) byDay.set(q.observed_on, p.value);
    }
    return [...byDay].map(([label, value]) => ({ label, value })).sort((a, b) => a.label.localeCompare(b.label));
  }, [folderQuotes, activeHistorySource, perUnit, mainDimension]);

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

  const previewPerUnit = price && packQty ? perUnit({ price: Number(price), pack_qty: Number(packQty), unit_code: unitCode }) : null;

  // ----------------------------------------
  // ACTIONS
  // ----------------------------------------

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
    setSelectedId(data.id as string);
    setMessage("สร้างแฟ้มแล้ว เพิ่มราคาจากแหล่งต่าง ๆ ได้เลย");
  }

  async function handleDeleteFolder(folder: Folder) {
    if (!window.confirm(`ลบแฟ้ม "${folder.name}" และราคาทั้งหมดในแฟ้มนี้?`)) return;
    setSaving(true); setError(""); setMessage("");
    const { error: deleteError } = await supabase.from("price_compare_folders").delete().eq("id", folder.id);
    setSaving(false);
    if (deleteError) { setError(describeError(deleteError)); return; }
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
    });
    setSaving(false);
    if (insertError) { setError(describeError(insertError)); return; }
    setPrice(""); setProductName(""); setUrl(""); setNote("");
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

  const input = "w-full rounded-lg border border-slate-300 bg-white px-3 py-2.5 text-sm";

  return (
    <main className="lablarr-workspace min-h-screen p-4 md:p-8">
      <div className="mx-auto max-w-7xl space-y-6">
        <header className="lablarr-hero rounded-3xl p-6 md:p-8">
          <h1 className="text-3xl font-bold">แฟ้มเปรียบเทียบราคา</h1>
          <p className="mt-2 text-sm leading-relaxed text-emerald-50">
            แยกแฟ้มตามสินค้า แล้วจดราคาจากตลาด ร้านค้าส่ง หรือออนไลน์เพื่อเทียบราคาต่อกิโล ลิตร หรือชิ้น
          </p>
        </header>

        {error && <p role="alert" className="rounded-lg bg-red-50 p-3 text-sm text-red-700">{error}</p>}
        {message && <p role="status" className="rounded-lg bg-emerald-50 p-3 text-sm text-emerald-800">{message}</p>}

        {loading ? (
          <p role="status" className="text-sm text-slate-600">กำลังโหลด…</p>
        ) : (
          <div className="grid gap-6 lg:grid-cols-[280px_minmax(0,1fr)]">
            {/* Folder list */}
            <aside className="space-y-3">
              <button
                type="button"
                onClick={() => setShowFolderForm((v) => !v)}
                className="flex w-full items-center justify-center gap-2 rounded-lg bg-emerald-700 px-4 py-2.5 text-sm font-semibold text-white hover:bg-emerald-800"
              >
                <FolderPlus className="h-4 w-4" /> สร้างแฟ้มใหม่
              </button>

              {showFolderForm && (
                <form onSubmit={handleCreateFolder} className="space-y-2 rounded-xl border border-slate-200 bg-white p-4 shadow-sm">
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
                  <button type="submit" disabled={saving} className="w-full rounded-lg bg-slate-900 px-4 py-2 text-sm font-semibold text-white disabled:opacity-50">
                    บันทึกแฟ้ม
                  </button>
                </form>
              )}

              <input className={input} value={search} onChange={(e) => setSearch(e.target.value)} placeholder="ค้นหาแฟ้ม…" aria-label="ค้นหาแฟ้ม" />

              {folders.length === 0 ? (
                <p className="rounded-lg bg-white p-4 text-sm text-slate-600">ยังไม่มีแฟ้ม เริ่มจากกด &quot;สร้างแฟ้มใหม่&quot;</p>
              ) : (
                <ul className="space-y-1">
                  {visibleFolders.map((f) => (
                    <li key={f.id}>
                      <button
                        type="button"
                        onClick={() => { setSelectedId(f.id); setHistorySource(""); setMessage(""); }}
                        aria-current={f.id === selectedId ? "true" : undefined}
                        className={`flex w-full items-center gap-2 rounded-lg px-3 py-2 text-left text-sm ${f.id === selectedId
                          ? "bg-emerald-50 font-semibold text-emerald-900" : "text-slate-700 hover:bg-white"}`}
                      >
                        <FolderOpen className="h-4 w-4 shrink-0" />
                        <span className="min-w-0 flex-1 truncate">{f.name}</span>
                        <span className="text-xs text-slate-500">{quoteCount[f.id] ?? 0}</span>
                      </button>
                    </li>
                  ))}
                </ul>
              )}
            </aside>

            {/* Folder detail */}
            {!selected ? (
              <section className="rounded-xl border border-dashed border-slate-300 bg-white p-8 text-center text-sm text-slate-600">
                เลือกหรือสร้างแฟ้มทางซ้ายเพื่อเริ่มเปรียบเทียบราคา
              </section>
            ) : (
              <div className="space-y-6">
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div>
                    <h2 className="text-xl font-semibold text-slate-900">{selected.name}</h2>
                    {selected.description && <p className="text-sm text-slate-600">{selected.description}</p>}
                    {linkedIngredient && <p className="text-xs text-slate-500">ผูกกับวัตถุดิบ: {linkedIngredient.name}</p>}
                  </div>
                  {canManage && (
                    <button type="button" onClick={() => handleDeleteFolder(selected)} disabled={saving}
                      className="flex items-center gap-1 rounded-md border border-red-200 px-3 py-1.5 text-sm text-red-700 hover:bg-red-50 disabled:opacity-50">
                      <Trash2 className="h-4 w-4" /> ลบแฟ้ม
                    </button>
                  )}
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

                {/* Summary */}
                {cheapest && (
                  <div className="grid gap-4 sm:grid-cols-3">
                    <div className="rounded-xl border border-emerald-200 bg-emerald-50 p-5">
                      <p className="flex items-center gap-1 text-sm font-medium text-emerald-800"><Trophy className="h-4 w-4" /> ถูกที่สุดตอนนี้</p>
                      <p className="mt-1 text-3xl font-bold tabular-nums text-emerald-900">{baht.format(cheapest.perUnit)}<span className="text-base font-medium">/{perLabel}</span></p>
                      <p className="text-sm text-emerald-800">{cheapest.quote.source_name}</p>
                    </div>
                    <div className="rounded-xl border border-slate-200 bg-white p-5">
                      <p className="text-sm text-slate-600">ส่วนต่าง ถูกสุด vs แพงสุด</p>
                      <p className="mt-1 text-3xl font-bold tabular-nums text-slate-900">
                        {latestBySource.length > 1 ? baht.format(priciest.perUnit - cheapest.perUnit) : "—"}
                        {latestBySource.length > 1 && <span className="text-base font-medium">/{perLabel}</span>}
                      </p>
                      <p className="text-sm text-slate-600">
                        {latestBySource.length > 1
                          ? `ซื้อที่ ${cheapest.quote.source_name} ถูกกว่า ${priciest.quote.source_name} ${Math.round((1 - cheapest.perUnit / priciest.perUnit) * 100)}%`
                          : "เพิ่มราคาจากแหล่งอื่นเพื่อเปรียบเทียบ"}
                      </p>
                    </div>
                    <div className="rounded-xl border border-slate-200 bg-white p-5">
                      <p className="text-sm text-slate-600">ราคาที่ร้านซื้อจริงล่าสุด</p>
                      <p className="mt-1 text-3xl font-bold tabular-nums text-slate-900">
                        {actualPerUnit !== null ? <>{baht.format(actualPerUnit)}<span className="text-base font-medium">/{perLabel}</span></> : "—"}
                      </p>
                      <p className="text-sm text-slate-600">
                        {actualPerUnit === null
                          ? linkedIngredient ? "ยังไม่เคยรับสินค้านี้เข้าคลัง" : "ผูกแฟ้มกับวัตถุดิบเพื่อดูค่านี้"
                          : actualPerUnit > cheapest.perUnit
                            ? `แพงกว่าแหล่งที่ถูกที่สุด ${baht.format(actualPerUnit - cheapest.perUnit)}/${perLabel}`
                            : "ร้านซื้อได้ราคาดีที่สุดแล้ว"}
                      </p>
                    </div>
                  </div>
                )}

                {latestBySource.length > 0 && (
                  <FlexibleChart
                    title={`ราคาต่อ${perLabel} แยกตามแหล่ง (ราคาล่าสุด)`}
                    description="แท่งสีเขียว = ถูกที่สุด"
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
                      description={historyData.length < 2 ? "จดราคาจากแหล่งนี้หลายวันเพื่อดูแนวโน้ม" : undefined}
                      data={historyData}
                      kinds={["line", "column"]}
                      labelType="day"
                      measure="rate"
                      valueSuffix={`/${perLabel}`}
                    />
                  </div>
                )}

                {/* Add quote */}
                <form onSubmit={handleAddQuote} className="space-y-3 rounded-xl border border-slate-200 bg-white p-5 shadow-sm">
                  <h3 className="text-lg font-semibold text-slate-900">จดราคาใหม่</h3>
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
                    </label>
                    <label className="text-sm font-medium text-slate-700">
                      ชื่อสินค้า / ยี่ห้อ
                      <input className={`${input} mt-1`} value={productName} onChange={(e) => setProductName(e.target.value)}
                        placeholder="เช่น อกไก่ CP แพ็ก 2 กก." maxLength={200} />
                    </label>
                    <label className="text-sm font-medium text-slate-700">
                      ราคาที่จ่าย (บาท) *
                      <input className={`${input} mt-1`} type="number" inputMode="decimal" min="0.01" step="0.01"
                        value={price} onChange={(e) => setPrice(e.target.value)} required />
                    </label>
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
                    <fieldset>
                      <legend className="mb-1 text-sm font-medium text-slate-700">วันที่เห็นราคา *</legend>
                      <ThaiDateInput label="วันที่เห็นราคา" value={observedOn} onChange={setObservedOn} required />
                    </fieldset>
                    <label className="text-sm font-medium text-slate-700 md:col-span-2">
                      ลิงก์ (ถ้าเป็นร้านออนไลน์)
                      <input className={`${input} mt-1`} type="url" value={url} onChange={(e) => setUrl(e.target.value)} placeholder="https://" maxLength={1000} />
                    </label>
                    <label className="text-sm font-medium text-slate-700">
                      หมายเหตุ
                      <input className={`${input} mt-1`} value={note} onChange={(e) => setNote(e.target.value)}
                        placeholder="เช่น ราคาโปร, ค่าส่ง 40" maxLength={500} />
                    </label>
                  </div>
                  <div className="flex flex-wrap items-center gap-3">
                    <button type="submit" disabled={saving}
                      className="rounded-lg bg-emerald-700 px-4 py-2.5 text-sm font-semibold text-white hover:bg-emerald-800 disabled:opacity-50">
                      บันทึกราคา
                    </button>
                    {previewPerUnit && (
                      <p className="text-sm text-slate-700">
                        = <strong className="tabular-nums">{baht.format(previewPerUnit.value)}</strong> ต่อ{previewPerUnit.label}
                      </p>
                    )}
                  </div>
                </form>

                {/* All quotes */}
                <section className="space-y-3 rounded-xl border border-slate-200 bg-white p-5 shadow-sm">
                  <h3 className="text-lg font-semibold text-slate-900">ราคาทั้งหมดในแฟ้มนี้</h3>
                  {folderQuotes.length === 0 ? (
                    <p className="text-sm text-slate-600">ยังไม่มีราคา จดราคาแรกจากฟอร์มด้านบน</p>
                  ) : (
                    <div className="overflow-x-auto">
                      <table className="w-full min-w-[760px] text-sm">
                        <thead className="bg-slate-50 text-slate-700">
                          <tr>
                            <th scope="col" className="px-3 py-2 text-left">วันที่</th>
                            <th scope="col" className="px-3 py-2 text-left">แหล่ง</th>
                            <th scope="col" className="px-3 py-2 text-left">สินค้า</th>
                            <th scope="col" className="px-3 py-2 text-right">ราคา</th>
                            <th scope="col" className="px-3 py-2 text-right">ปริมาณ</th>
                            <th scope="col" className="px-3 py-2 text-right">ราคาต่อหน่วย</th>
                            <th scope="col" className="px-3 py-2"><span className="sr-only">จัดการ</span></th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-slate-100">
                          {folderQuotes.map((q) => {
                            const p = perUnit(q);
                            const isBest = cheapest?.quote.id === q.id;
                            const unit = unitByCode[q.unit_code];
                            return (
                              <tr key={q.id} className={isBest ? "bg-emerald-50/60" : undefined}>
                                <td className="px-3 py-2 whitespace-nowrap">{thaiDate.format(new Date(`${q.observed_on}T00:00:00Z`))}</td>
                                <td className="px-3 py-2">
                                  <span className="font-medium text-slate-900">{q.source_name}</span>
                                  <span className="block text-xs text-slate-500">{SOURCE_LABEL[q.source_type]}</span>
                                </td>
                                <td className="px-3 py-2">
                                  {q.product_name ?? "—"}
                                  {q.note && <span className="block text-xs text-slate-500">{q.note}</span>}
                                  {q.url && (
                                    <a href={q.url} target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-1 text-xs text-blue-700 underline">
                                      เปิดลิงก์ <ExternalLink className="h-3 w-3" />
                                    </a>
                                  )}
                                </td>
                                <td className="px-3 py-2 text-right tabular-nums">{baht.format(Number(q.price))}</td>
                                <td className="px-3 py-2 text-right tabular-nums">{number.format(Number(q.pack_qty))} {unit?.symbol ?? q.unit_code}</td>
                                <td className="px-3 py-2 text-right tabular-nums font-semibold">
                                  {p ? `${baht.format(p.value)}/${p.label}` : "—"}
                                  {isBest && <span className="ml-1 rounded bg-emerald-600 px-1.5 py-0.5 text-xs font-medium text-white">ถูกสุด</span>}
                                </td>
                                <td className="px-3 py-2 text-right">
                                  {canManage && (
                                    <button type="button" onClick={() => handleDeleteQuote(q)} disabled={saving}
                                      aria-label={`ลบราคาจาก ${q.source_name}`}
                                      className="rounded p-1 text-slate-400 hover:bg-red-50 hover:text-red-700 disabled:opacity-50">
                                      <Trash2 className="h-4 w-4" />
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
