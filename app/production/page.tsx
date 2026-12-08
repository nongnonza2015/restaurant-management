"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import type { FormEvent } from "react";
import { useRouter } from "next/navigation";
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
  cost_source: "current_stock_avg" | "latest_receipt_fallback" | "no_cost_data";
};

type Batch = {
  id: string;
  recipe_name: string;
  servings: number;
  total_cost: number;
  notes: string | null;
  created_at: string;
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
  [/Recipe not found/i, "ไม่พบสูตรอาหาร หรือสูตรถูกปิดใช้งาน"],
  [/Recipe has no ingredients/i, "สูตรนี้ยังไม่มีวัตถุดิบ — เพิ่มวัตถุดิบในหน้าสูตรอาหารก่อน"],
  [/Servings must be/i, "จำนวนที่ไม่ถูกต้อง"],
  [/Insufficient stock for production/i, "วัตถุดิบในคลังไม่พอ (นับเฉพาะล็อตที่ยังไม่หมดอายุ)"],
  [/Insufficient stock|Insufficient eligible lots/i, "วัตถุดิบในคลังไม่พอ"],
  [/Inventory mismatch/i, "ยอดสต็อกกับล็อตไม่ตรงกัน — กรุณาแจ้งผู้ดูแลระบบ"],
  [/function .* does not exist|Could not find the function/i, "ยังไม่ได้ติดตั้งคำสั่งบันทึกการผลิตในฐานข้อมูล (ต้องรันไฟล์ 202612080005_production_batches.sql)"],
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

const round3 = (value: number) => Math.round(value * 1000) / 1000;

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
  const [servings, setServings] = useState("1");
  const [notes, setNotes] = useState("");

  const [costLines, setCostLines] = useState<RecipeCostLine[]>([]);
  const [onHand, setOnHand] = useState<Record<string, number>>({});

  const [loading, setLoading] = useState(true);
  const [loadingRecipe, setLoadingRecipe] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const [message, setMessage] = useState("");

  const canProduce = role !== null && CAN_PRODUCE.includes(role);

  // ------------------------------------------------
  // LOAD BASE DATA
  // ------------------------------------------------

  const loadBatches = useCallback(
    async (orgId: string) => {
      const { data } = await supabase
        .from("production_batches")
        .select("id, recipe_name, servings, total_cost, notes, created_at")
        .eq("organization_id", orgId)
        .order("created_at", { ascending: false })
        .limit(15);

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
          .order("name"),
      ]);

      if (cancelled) return;

      if (warehouseResult.error) setError(warehouseResult.error.message);
      if (recipeResult.error) setError(recipeResult.error.message);

      const warehouseData = (warehouseResult.data ?? []) as Warehouse[];
      setWarehouses(warehouseData);
      if (warehouseData.length > 0) setWarehouseId(warehouseData[0].id);

      setRecipes((recipeResult.data ?? []) as Recipe[]);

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

  const loadPreview = useCallback(async () => {
    if (!recipeId || !warehouseId || !organizationId) {
      setCostLines([]);
      return;
    }

    setLoadingRecipe(true);

    const [costResult, balanceResult] = await Promise.all([
      supabase.rpc("calculate_recipe_cost", { p_recipe_id: recipeId }),
      supabase
        .from("inventory_balances")
        .select("ingredient_id, on_hand_qty_base")
        .eq("organization_id", organizationId)
        .eq("warehouse_id", warehouseId),
    ]);

    if (costResult.error) {
      setError(describeError(costResult.error));
      setCostLines([]);
    } else {
      setCostLines((costResult.data ?? []) as RecipeCostLine[]);
    }

    const stock: Record<string, number> = {};
    for (const row of (balanceResult.data ?? []) as Array<{
      ingredient_id: string;
      on_hand_qty_base: number;
    }>) {
      stock[row.ingredient_id] = Number(row.on_hand_qty_base);
    }
    setOnHand(stock);

    setLoadingRecipe(false);
  }, [recipeId, warehouseId, organizationId, supabase]);

  useEffect(() => {
    loadPreview();
  }, [loadPreview]);

  // ------------------------------------------------
  // PREVIEW CALCULATION (matches record_production)
  // ------------------------------------------------

  const recipe = recipes.find((item) => item.id === recipeId);
  const servingsNumber = Number(servings);
  const servingsValid = Number.isFinite(servingsNumber) && servingsNumber > 0;

  const preview = useMemo(() => {
    if (!recipe || !servingsValid) return [];

    const scale = servingsNumber / Number(recipe.yield_servings);

    return costLines.map((line) => {
      const need = round3(Number(line.raw_quantity_to_deduct_base) * scale);
      const have = onHand[line.ingredient_id] ?? 0;

      return {
        ...line,
        need,
        have,
        short: need > have,
        estCost: need * Number(line.unit_cost_base),
      };
    });
  }, [recipe, servingsValid, servingsNumber, costLines, onHand]);

  const estimatedTotal = preview.reduce((sum, line) => sum + line.estCost, 0);
  const hasShortage = preview.some((line) => line.short);
  const hasMissingCost = preview.some((line) => line.cost_source === "no_cost_data");

  // ------------------------------------------------
  // SUBMIT
  // ------------------------------------------------

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError("");
    setMessage("");

    if (!canProduce) {
      setError("บัญชีนี้ไม่มีสิทธิ์ตัดสต็อก (ต้องเป็น owner / manager / kitchen)");
      return;
    }

    if (!warehouseId || !recipeId) {
      setError("กรุณาเลือกคลังสินค้าและเมนู");
      return;
    }

    if (!servingsValid) {
      setError("กรุณากรอกจำนวนที่มากกว่า 0");
      return;
    }

    setSaving(true);

    try {
      const { data, error: rpcError } = await supabase.rpc("record_production", {
        p_warehouse_id: warehouseId,
        p_recipe_id: recipeId,
        p_servings: servingsNumber,
        p_notes: notes.trim() || null,
        p_idempotency_key: crypto.randomUUID(),
      });

      if (rpcError) throw new Error(describeError(rpcError));

      const result = data as unknown as ProductionResult;

      setMessage(
        `บันทึกแล้ว: ${recipe?.name ?? ""} × ${formatNumber(servingsNumber)} ที่ ` +
          `ต้นทุนจริง ${formatCurrency(Number(result.total_cost))}` +
          (result.cost_per_serving !== undefined
            ? ` (ที่ละ ${formatCurrency(Number(result.cost_per_serving))})`
            : "")
      );

      setNotes("");
      await Promise.all([loadPreview(), loadBatches(organizationId)]);
    } catch (err) {
      setError(
        err instanceof Error ? `บันทึกไม่สำเร็จ: ${err.message}` : "เกิดข้อผิดพลาดที่ไม่ทราบสาเหตุ"
      );
    } finally {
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
        <header>
          <h1 className="text-2xl font-bold text-slate-900">บันทึกการผลิต</h1>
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

            <div className="grid grid-cols-1 gap-4 md:grid-cols-3">
              <div>
                <label className="mb-1.5 block text-sm font-medium">เมนู *</label>
                <select
                  required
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
                  step="any"
                  required
                  value={servings}
                  onChange={(e) => setServings(e.target.value)}
                  className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2.5 text-sm"
                />
              </div>

              <div>
                <label className="mb-1.5 block text-sm font-medium">ตัดจากคลัง *</label>
                <select
                  required
                  value={warehouseId}
                  onChange={(e) => setWarehouseId(e.target.value)}
                  className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2.5 text-sm"
                >
                  {warehouses.map((item) => (
                    <option key={item.id} value={item.id}>
                      {item.name}
                    </option>
                  ))}
                </select>
              </div>

              <div className="md:col-span-3">
                <label className="mb-1.5 block text-sm font-medium">หมายเหตุ</label>
                <input
                  value={notes}
                  maxLength={500}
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
                รวมส่วนที่ตัดแต่งทิ้งแล้ว (prep yield) — ต้นทุนเป็นค่าประมาณ ต้นทุนจริงคิดจากล็อตที่ถูกตัด
              </p>

              {loadingRecipe ? (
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
                        <th className="py-2 pr-3 text-right font-medium">มีในคลัง</th>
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
              disabled={
                saving ||
                !canProduce ||
                !recipe ||
                !servingsValid ||
                loadingRecipe ||
                preview.length === 0 ||
                hasShortage ||
                warehouses.length === 0
              }
              className="shrink-0 rounded-lg bg-blue-600 px-6 py-3 font-semibold text-white shadow-sm transition hover:bg-blue-700 disabled:cursor-not-allowed disabled:opacity-50"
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
