"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { FormEvent } from "react";
import { useRouter } from "next/navigation";
import { ServiceModeSelect } from "@/components/service-mode-select";
import { SERVICE_MODE_LABELS, SERVICE_MODE_MIGRATION_HINT, type ServiceMode } from "@/lib/service-modes";
import { keepChoice } from "@/lib/keep-choice";
import { createClient } from "@/lib/supabase/client";

// ==================================================
// TYPES
// ==================================================

type Role = "owner" | "manager" | "purchasing" | "kitchen";

type Warehouse = { id: string; name: string };

type Recipe = { id: string; name: string; yield_servings: number };

type RecipeCostLine = {
  ingredient_id: string;
  ingredient_name: string;
  base_unit_code: string;
  raw_quantity_to_deduct_base: number;
  unit_cost_base: number;
  cost_source: "current_stock_avg" | "latest_receipt_fallback" | "estimate" | "no_cost_data";
};

type PreviewData = {
  key: string;
  lines: RecipeCostLine[];
  stock: Map<string, number>;
  error: string;
};

type Batch = {
  id: string;
  recipe_name: string;
  servings: number;
  total_cost: number;
  notes: string | null;
  created_at: string;
  service_mode: ServiceMode | null;
};

type ProductionResult = {
  batch_id: string;
  recipe_name?: string;
  servings?: number;
  items_count?: number;
  total_cost: number;
  cost_per_serving?: number;
  duplicate: boolean;
};

const CAN_PRODUCE: Role[] = ["owner", "manager", "kitchen"];

// Known errors from record_production / issue_stock, in plain Thai.
const ERROR_HINTS: Array<[RegExp, string]> = [
  [/Authentication required/i, "หมดเวลาเข้าสู่ระบบ กรุณาออกจากระบบแล้วเข้าใหม่"],
  [/permission to record production|permission to issue stock/i, "บัญชีนี้ไม่มีสิทธิ์ตัดสต็อก (ต้องเป็น owner / manager / kitchen)"],
  [/Warehouse not found/i, "ไม่พบคลังสินค้าที่เลือก หรือคลังถูกปิดใช้งาน"],
  [/Invalid service mode/i, "กรุณาเลือกรูปแบบการเสิร์ฟ"],
  [/Production request already used/i, "รายการนี้ถูกบันทึกด้วยข้อมูลชุดอื่นแล้ว กรุณาตรวจประวัติการผลิต"],
  [/Recipe not found/i, "ไม่พบสูตรอาหาร หรือสูตรถูกปิดใช้งาน"],
  [/Recipe uses an inactive subrecipe/i, "เมนูนี้ใช้สูตรย่อยที่ปิดใช้งาน กรุณาเปิดใช้งานหรือแก้สูตรก่อนผลิต"],
  [/Subrecipes are produced as part of a menu recipe/i, "วัตถุดิบของสูตรย่อยจะถูกตัดเมื่อบันทึกการผลิตเมนูที่ใช้สูตรย่อยนี้"],
  [/Recipe has no ingredients/i, "สูตรนี้ยังไม่มีวัตถุดิบ — เพิ่มวัตถุดิบในหน้าสูตรอาหารก่อน"],
  [/Servings must be/i, "จำนวนที่ไม่ถูกต้อง"],
  [/Insufficient stock for production/i, "วัตถุดิบในคลังไม่พอ (นับเฉพาะล็อตที่ยังไม่หมดอายุ)"],
  [/Insufficient stock|Insufficient eligible lots/i, "วัตถุดิบในคลังไม่พอ"],
  [/Inventory mismatch/i, "ยอดสต็อกกับล็อตไม่ตรงกัน — กรุณาแจ้งผู้ดูแลระบบ"],
  [/function .* does not exist|Could not find the function/i, SERVICE_MODE_MIGRATION_HINT],
];

function describeError(error: {
  message: string;
  details?: string | null;
  hint?: string | null;
}): string {
  const raw = [error.message, error.details, error.hint].filter(Boolean).join(" | ");
  const match = ERROR_HINTS.find(([pattern]) => pattern.test(raw));
  return match ? `${match[1]} (รายละเอียด: ${raw})` : raw;
}

// ==================================================
// HELPERS
// ==================================================

function formatNumber(value: number, digits = 3) {
  return new Intl.NumberFormat("th-TH", { maximumFractionDigits: digits }).format(value);
}

function formatCurrency(value: number) {
  return new Intl.NumberFormat("th-TH", {
    style: "currency",
    currency: "THB",
    minimumFractionDigits: 2,
  }).format(value);
}

function formatDateTime(value: string) {
  return new Date(value).toLocaleString("th-TH", {
    dateStyle: "medium",
    timeStyle: "short",
    timeZone: "Asia/Bangkok",
  });
}

function round3(value: number) {
  const scaled = value * 1000;
  return Math.round(scaled + Math.abs(scaled) * Number.EPSILON) / 1000;
}
const bangkokDate = new Intl.DateTimeFormat("sv-SE", { timeZone: "Asia/Bangkok" });

// ==================================================
// PAGE
// ==================================================

export default function ProductionPage() {
  const router = useRouter();
  const supabase = useMemo(() => createClient(), []);

  const [organizationId, setOrganizationId] = useState("");
  const [role, setRole] = useState<Role | null>(null);

  const [warehouses, setWarehouses] = useState<Warehouse[]>([]);
  const [recipes, setRecipes] = useState<Recipe[]>([]);
  const [batches, setBatches] = useState<Batch[]>([]);

  const [warehouseId, setWarehouseId] = useState("");
  const [recipeId, setRecipeId] = useState("");
  const [serviceMode, setServiceMode] = useState<ServiceMode>("dine_in");
  const [servings, setServings] = useState("1");
  const [notes, setNotes] = useState("");

  const [previewData, setPreviewData] = useState<PreviewData | null>(null);
  const [previewVersion, setPreviewVersion] = useState(0);
  const request = useRef<{ key: string; id: string } | null>(null);
  const submitting = useRef(false);

  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const [message, setMessage] = useState("");

  const canProduce = role !== null && CAN_PRODUCE.includes(role);

  // ------------------------------------------------
  // LOAD BASE DATA
  // ------------------------------------------------

  const loadBatches = useCallback(
    async (orgId: string) => {
      const { data, error } = await supabase
        .from("production_batches")
        .select("id, recipe_name, servings, total_cost, notes, created_at, service_mode")
        .eq("organization_id", orgId)
        .order("created_at", { ascending: false })
        .limit(15);

      if (error) {
        setError(error.code === "42703" ? SERVICE_MODE_MIGRATION_HINT : "โหลดประวัติการผลิตไม่สำเร็จ");
        return;
      }
      setBatches((data ?? []) as Batch[]);
    },
    [supabase]
  );

  useEffect(() => {
    let cancelled = false;

    async function initialize() {
      setLoading(true);

      const {
        data: { user },
      } = await supabase.auth.getUser();

      if (cancelled) return;

      if (!user) {
        router.replace("/auth/login");
        return;
      }

      const { data: member, error: memberError } = await supabase
        .from("organization_members")
        .select("organization_id, role")
        .eq("user_id", user.id)
        .limit(1)
        .maybeSingle();

      if (cancelled) return;

      if (memberError || !member) {
        setError(memberError?.message ?? "ไม่พบร้านอาหารของบัญชีนี้");
        setLoading(false);
        return;
      }

      const orgId = member.organization_id as string;
      setOrganizationId(orgId);
      setRole(member.role as Role);

      const [warehouseResult, recipeResult] = await Promise.all([
        supabase
          .from("warehouses")
          .select("id, name")
          .eq("organization_id", orgId)
          .eq("is_active", true)
          .order("name"),
        supabase
          .from("menu_recipes")
          .select("id, name, yield_servings")
          .eq("organization_id", orgId)
          .eq("is_active", true)
          .eq("yield_unit_code", "serving")
          .order("name"),
      ]);

      if (cancelled) return;

      if (warehouseResult.error) setError(warehouseResult.error.message);
      if (recipeResult.error) {
        setError(
          recipeResult.error.code === "42703"
            ? "กรุณารันไฟล์ 202612080009_subrecipes.sql ใน Supabase ก่อนบันทึกการผลิต"
            : recipeResult.error.message
        );
      }

      // After a failed read the lists stay as they were. An empty one would forget the chosen warehouse, and the next
      // read would take the first one in its place: stock leaves the wrong warehouse.
      if (!warehouseResult.error) {
        const warehouseData = (warehouseResult.data ?? []) as Warehouse[];
        setWarehouses(warehouseData);
        setWarehouseId((current) => keepChoice(current, warehouseData));
      }
      if (!recipeResult.error) setRecipes((recipeResult.data ?? []) as Recipe[]);

      await loadBatches(orgId);

      if (!cancelled) setLoading(false);
    }

    initialize();

    return () => {
      cancelled = true;
    };
  }, [supabase, router, loadBatches]);

  // ------------------------------------------------
  // LOAD RECIPE LINES + STOCK FOR PREVIEW
  // ------------------------------------------------

  const previewKey = `${organizationId}:${warehouseId}:${recipeId}:${serviceMode}:${previewVersion}`;
  const currentPreview = previewData?.key === previewKey ? previewData : null;
  const loadingRecipe = Boolean(warehouseId && recipeId && !currentPreview);

  useEffect(() => {
    if (!recipeId || !warehouseId || !organizationId) return;
    const controller = new AbortController();
    const { signal } = controller;

    async function loadPreview() {
      const stock = new Map<string, number>();
      const receiveError = (error: string) => {
        if (!signal.aborted) setPreviewData({ key: previewKey, lines: [], stock, error });
      };
      const cost = await supabase.rpc("calculate_recipe_cost", {
        p_recipe_id: recipeId,
        p_service_mode: serviceMode,
      }).abortSignal(signal);
      if (cost.error) {
        receiveError(describeError(cost.error));
        return;
      }

      const lines = (cost.data ?? []) as RecipeCostLine[];
      const ingredientIds = new Set(lines.map((item) => item.ingredient_id));
      const today = bangkokDate.format(new Date());
      let lastId: string | undefined;
      while (ingredientIds.size > 0 && !signal.aborted) {
        let query = supabase
          .from("inventory_lots")
          .select("id, ingredient_id, remaining_qty_base")
          .eq("organization_id", organizationId)
          .eq("warehouse_id", warehouseId)
          .gte("expiry_date", today)
          .gt("remaining_qty_base", 0)
          .order("id")
          .limit(500);
        if (lastId) query = query.gt("id", lastId);

        const { data, error } = await query.abortSignal(signal);
        if (error) {
          receiveError(error.message);
          return;
        }
        if (!data?.length) break;
        for (const lot of data) {
          if (!ingredientIds.has(lot.ingredient_id)) continue;
          const quantity = Math.round(Number(lot.remaining_qty_base) * 1000);
          stock.set(lot.ingredient_id, (stock.get(lot.ingredient_id) ?? 0) + quantity);
        }
        lastId = data[data.length - 1].id;
      }

      if (!signal.aborted) setPreviewData({ key: previewKey, lines, stock, error: "" });
    }

    void loadPreview();
    return () => controller.abort();
  }, [organizationId, previewKey, recipeId, serviceMode, supabase, warehouseId]);

  // ------------------------------------------------
  // PREVIEW CALCULATION (matches record_production)
  // ------------------------------------------------

  const recipe = recipes.find((item) => item.id === recipeId);
  const servingsNumber = Number(servings);
  const servingsValid = Number.isFinite(servingsNumber) && servingsNumber > 0
    && servingsNumber <= 100000 && round3(servingsNumber) === servingsNumber;

  const preview = useMemo(() => {
    if (!recipe || !servingsValid || !currentPreview) return [];

    const scale = servingsNumber / Number(recipe.yield_servings);

    return currentPreview.lines.map((line) => {
      const need = round3(Number(line.raw_quantity_to_deduct_base) * scale);
      const have = (currentPreview.stock.get(line.ingredient_id) ?? 0) / 1000;

      return {
        ...line,
        need,
        have,
        short: need > have,
        estCost: need * Number(line.unit_cost_base),
      };
    });
  }, [recipe, servingsValid, servingsNumber, currentPreview]);

  const estimatedTotal = preview.reduce((sum, line) => sum + line.estCost, 0);
  const hasShortage = preview.some((line) => line.short);
  const hasMissingCost = preview.some((line) => line.cost_source === "no_cost_data");
  const hasStockToDeduct = preview.some((line) => line.need > 0);
  const canSubmit = canProduce && recipe && warehouseId && servingsValid && hasStockToDeduct && !hasShortage;

  // ------------------------------------------------
  // SUBMIT
  // ------------------------------------------------

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!canSubmit || submitting.current) return;
    setError("");
    setMessage("");

    const trimmedNotes = notes.trim() || null;
    const key = JSON.stringify([warehouseId, recipeId, servingsNumber, trimmedNotes, serviceMode]);
    if (request.current?.key !== key) request.current = { key, id: crypto.randomUUID() };
    submitting.current = true;
    setSaving(true);

    try {
      const { data, error: rpcError } = await supabase.rpc("record_production", {
        p_warehouse_id: warehouseId,
        p_recipe_id: recipeId,
        p_servings: servingsNumber,
        p_notes: trimmedNotes,
        p_idempotency_key: request.current.id,
        p_service_mode: serviceMode,
      });

      if (rpcError) throw new Error(describeError(rpcError));

      const result = data as unknown as ProductionResult;
      request.current = null;

      setMessage(
        `บันทึกแล้ว: ${recipe?.name ?? ""} × ${formatNumber(servingsNumber)} ที่ · ${SERVICE_MODE_LABELS[serviceMode]} · ` +
          `ต้นทุนจริง ${formatCurrency(Number(result.total_cost))}` +
          (result.cost_per_serving !== undefined
            ? ` (ที่ละ ${formatCurrency(Number(result.cost_per_serving))})`
            : "")
      );

      setNotes("");
      // The menu is chosen again for the next batch: a second press would take the same stock out twice.
      setRecipeId("");
      setPreviewVersion((version) => version + 1);
      await loadBatches(organizationId);
    } catch (err) {
      setError(
        err instanceof Error ? `บันทึกไม่สำเร็จ: ${err.message}` : "เกิดข้อผิดพลาดที่ไม่ทราบสาเหตุ"
      );
    } finally {
      submitting.current = false;
      setSaving(false);
    }
  }

  // ------------------------------------------------
  // RENDER
  // ------------------------------------------------

  if (loading) {
    return (
      <main className="min-h-screen bg-[#F5F7FB] p-6 text-slate-800">
        <p className="text-sm text-slate-500">กำลังโหลด...</p>
      </main>
    );
  }

  return (
    <main className="min-h-screen bg-[#F5F7FB] p-4 text-slate-800 sm:p-6">
      <div className="mx-auto max-w-5xl space-y-6">
        <header className="lablarr-page-header">
          <h1 className="text-2xl font-bold text-emerald-950">บันทึกการผลิต</h1>
          <p className="mt-1 text-sm text-slate-500">
            เลือกเมนูและจำนวนที่ทำ ระบบจะตัดวัตถุดิบออกจากคลังตามสูตร (ล็อตที่ใกล้หมดอายุก่อน)
          </p>
        </header>

        {error && (
          <div className="rounded-lg border border-red-200 bg-red-50 p-4 text-sm text-red-700">
            {error}
          </div>
        )}

        {message && (
          <div className="rounded-lg border border-green-200 bg-green-50 p-4 text-sm text-green-800">
            {message}
          </div>
        )}

        {!canProduce && role && (
          <div className="rounded-lg border border-amber-200 bg-amber-50 p-4 text-sm text-amber-800">
            บัญชีนี้ดูข้อมูลได้อย่างเดียว การตัดสต็อกต้องเป็น owner / manager / kitchen (สิทธิ์ปัจจุบัน: {role})
          </div>
        )}

        <form onSubmit={handleSubmit} className="space-y-6">
          <section className="rounded-xl border border-slate-200 bg-white p-5 shadow-sm">
            <h2 className="mb-4 text-lg font-semibold text-slate-900">1. เลือกเมนู</h2>

            <div className="grid grid-cols-1 gap-4 md:grid-cols-2 xl:grid-cols-4">
              <div>
                <label className="mb-1.5 block text-sm font-medium">เมนู *</label>
                <select
                  required
                  disabled={saving}
                  value={recipeId}
                  onChange={(e) => setRecipeId(e.target.value)}
                  className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2.5 text-sm"
                >
                  <option value="">เลือกเมนู</option>
                  {recipes.map((item) => (
                    <option key={item.id} value={item.id}>
                      {item.name}
                    </option>
                  ))}
                </select>
                {recipe && Number(recipe.yield_servings) !== 1 && (
                  <p className="mt-1 text-xs text-slate-500">
                    สูตรนี้ 1 ชุดได้ {formatNumber(Number(recipe.yield_servings))} ที่
                  </p>
                )}
              </div>

              <div>
                <label className="mb-1.5 block text-sm font-medium">จำนวนที่ทำ (ที่) *</label>
                <input
                  type="number"
                  min="0.001"
                  max="100000"
                  step="0.001"
                  required
                  disabled={saving}
                  value={servings}
                  onChange={(e) => setServings(e.target.value)}
                  className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2.5 text-sm"
                />
              </div>

              <div>
                <label className="mb-1.5 block text-sm font-medium">ตัดจากคลัง *</label>
                <select
                  required
                  disabled={saving}
                  value={warehouseId}
                  onChange={(e) => setWarehouseId(e.target.value)}
                  className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2.5 text-sm"
                >
                  <option value="">เลือกคลัง</option>
                  {warehouses.map((item) => (
                    <option key={item.id} value={item.id}>
                      {item.name}
                    </option>
                  ))}
                </select>
              </div>

              <ServiceModeSelect value={serviceMode} onChange={setServiceMode} disabled={saving} />

              <div className="md:col-span-2 xl:col-span-4">
                <label className="mb-1.5 block text-sm font-medium">หมายเหตุ</label>
                <input
                  value={notes}
                  maxLength={500}
                  disabled={saving}
                  onChange={(e) => setNotes(e.target.value)}
                  placeholder="เช่น เตรียมของมื้อกลางวัน"
                  className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2.5 text-sm"
                />
              </div>
            </div>

            {recipes.length === 0 && (
              <p className="mt-4 rounded-lg bg-amber-50 p-3 text-sm text-amber-800">
                ยังไม่มีสูตรอาหาร กรุณาสร้างที่หน้าสูตรอาหารก่อน
              </p>
            )}
          </section>

          {recipe && (
            <section className="rounded-xl border border-slate-200 bg-white p-5 shadow-sm">
              <h2 className="mb-1 text-lg font-semibold text-slate-900">
                2. วัตถุดิบที่จะถูกตัดออกจากคลัง
              </h2>
              <p className="mb-4 text-sm text-slate-500">
                {SERVICE_MODE_LABELS[serviceMode]} · รวมวัตถุดิบจากสูตรย่อยและบรรจุภัณฑ์ตามรูปแบบที่เลือก
              </p>

              {currentPreview?.error ? (
                <p role="alert" className="text-sm text-red-700">โหลดข้อมูลผลิตไม่สำเร็จ ({currentPreview.error})</p>
              ) : !warehouseId ? (
                <p className="text-sm text-slate-500">เลือกคลังเพื่อดูวัตถุดิบที่ใช้ได้</p>
              ) : !servingsValid ? (
                <p className="text-sm text-slate-500">ระบุจำนวนที่ผลิตเพื่อคำนวณวัตถุดิบ</p>
              ) : loadingRecipe ? (
                <p className="text-sm text-slate-500">กำลังคำนวณ...</p>
              ) : preview.length === 0 ? (
                <p className="text-sm text-slate-500">สูตรนี้ยังไม่มีวัตถุดิบ</p>
              ) : (
                <div className="overflow-x-auto">
                  <table className="w-full text-sm">
                    <thead>
                      <tr className="border-b border-slate-200 text-left text-slate-500">
                        <th className="py-2 pr-3 font-medium">วัตถุดิบ</th>
                        <th className="py-2 pr-3 text-right font-medium">ต้องใช้</th>
                        <th className="py-2 pr-3 text-right font-medium">ใช้ได้ในคลัง</th>
                        <th className="py-2 text-right font-medium">ต้นทุนประมาณ</th>
                      </tr>
                    </thead>
                    <tbody>
                      {preview.map((line) => (
                        <tr
                          key={line.ingredient_id}
                          className={
                            "border-b border-slate-100 " + (line.short ? "bg-red-50" : "")
                          }
                        >
                          <td className="py-2 pr-3">
                            {line.ingredient_name}
                            {line.short && (
                              <span className="ml-2 rounded bg-red-100 px-1.5 py-0.5 text-xs font-medium text-red-700">
                                ไม่พอ
                              </span>
                            )}
                            {line.cost_source === "no_cost_data" && (
                              <span className="ml-2 rounded bg-amber-100 px-1.5 py-0.5 text-xs font-medium text-amber-800">
                                ไม่มีราคา
                              </span>
                            )}
                            {line.cost_source === "estimate" && (
                              <span className="ml-2 rounded bg-amber-100 px-1.5 py-0.5 text-xs font-medium text-amber-800">
                                ราคาประเมิน
                              </span>
                            )}
                          </td>
                          <td className="py-2 pr-3 text-right">
                            {formatNumber(line.need)} {line.base_unit_code}
                          </td>
                          <td
                            className={
                              "py-2 pr-3 text-right " +
                              (line.short ? "font-semibold text-red-700" : "text-slate-600")
                            }
                          >
                            {formatNumber(line.have)} {line.base_unit_code}
                          </td>
                          <td className="py-2 text-right">{formatCurrency(line.estCost)}</td>
                        </tr>
                      ))}
                    </tbody>
                    <tfoot>
                      <tr>
                        <td colSpan={3} className="pt-3 text-right font-semibold">
                          รวมโดยประมาณ
                        </td>
                        <td className="pt-3 text-right text-base font-bold text-slate-900">
                          {formatCurrency(estimatedTotal)}
                        </td>
                      </tr>
                      {servingsValid && (
                        <tr>
                          <td colSpan={3} className="text-right text-slate-500">
                            ต่อที่
                          </td>
                          <td className="text-right text-slate-500">
                            {formatCurrency(estimatedTotal / servingsNumber)}
                          </td>
                        </tr>
                      )}
                    </tfoot>
                  </table>
                </div>
              )}

              {hasShortage && (
                <p className="mt-4 rounded-lg bg-red-50 p-3 text-sm text-red-700">
                  วัตถุดิบบางรายการไม่พอ — ลดจำนวนที่ หรือรับสินค้าเข้าคลังก่อน
                </p>
              )}
              {preview.length > 0 && !hasStockToDeduct && (
                <p role="alert" className="text-sm text-amber-800">
                  จำนวนผลิตต่ำเกินกว่าจะตัดสต็อกได้ กรุณาเพิ่มจำนวนผลิต
                </p>
              )}

              {hasMissingCost && (
                <p className="mt-3 rounded-lg bg-amber-50 p-3 text-sm text-amber-800">
                  บางวัตถุดิบยังไม่เคยรับเข้า จึงยังไม่มีราคา ต้นทุนรวมอาจต่ำกว่าจริง
                </p>
              )}
            </section>
          )}

          <section className="flex flex-col justify-between gap-4 rounded-xl border border-slate-200 bg-white p-5 shadow-sm sm:flex-row sm:items-center">
            <p className="text-sm text-slate-500">
              เมื่อกดยืนยัน ระบบจะตัดสต็อกทุกรายการพร้อมกัน ถ้ารายการใดไม่พอ จะไม่ตัดเลยสักรายการ
            </p>

            <button
              type="submit"
              disabled={saving || !canSubmit}
              className="shrink-0 rounded-lg bg-emerald-800 px-6 py-3 font-semibold text-white shadow-sm transition hover:bg-emerald-900 disabled:cursor-not-allowed disabled:opacity-50"
            >
              {saving ? "กำลังบันทึก..." : "ยืนยันการผลิต"}
            </button>
          </section>
        </form>

        <section className="rounded-xl border border-slate-200 bg-white p-5 shadow-sm">
          <h2 className="text-lg font-semibold text-slate-900">ประวัติการผลิตล่าสุด</h2>

          {batches.length === 0 ? (
            <p className="mt-4 rounded-lg border border-dashed border-slate-300 p-6 text-center text-sm text-slate-500">
              ยังไม่มีการบันทึกการผลิต
            </p>
          ) : (
            <div className="mt-4 overflow-x-auto">
              <table className="w-full text-sm">
                <thead>
                  <tr className="border-b border-slate-200 text-left text-slate-500">
                    <th className="py-2 pr-3 font-medium">วันเวลา</th>
                    <th className="py-2 pr-3 font-medium">เมนู</th>
                    <th className="py-2 pr-3 text-right font-medium">จำนวน (ที่)</th>
                    <th className="py-2 pr-3 text-right font-medium">ต้นทุนจริง</th>
                    <th className="py-2 text-right font-medium">ต่อที่</th>
                  </tr>
                </thead>
                <tbody>
                  {batches.map((batch) => (
                    <tr key={batch.id} className="border-b border-slate-100">
                      <td className="py-2 pr-3 text-slate-600">{formatDateTime(batch.created_at)}</td>
                      <td className="py-2 pr-3">
                        {batch.recipe_name}
                        {batch.service_mode && (
                          <span className="block text-xs text-slate-600">{SERVICE_MODE_LABELS[batch.service_mode]}</span>
                        )}
                        {batch.notes && (
                          <span className="block text-xs text-slate-500">{batch.notes}</span>
                        )}
                      </td>
                      <td className="py-2 pr-3 text-right">{formatNumber(Number(batch.servings))}</td>
                      <td className="py-2 pr-3 text-right">{formatCurrency(Number(batch.total_cost))}</td>
                      <td className="py-2 text-right text-slate-600">
                        {formatCurrency(Number(batch.total_cost) / Number(batch.servings))}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </section>
      </div>
    </main>
  );
}
