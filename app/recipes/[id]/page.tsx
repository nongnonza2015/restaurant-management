"use client";

import { Suspense, useCallback, useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { useParams, useRouter } from "next/navigation";
import { NutritionCard } from "@/components/nutrition-card";
import { ServiceModeSelect } from "@/components/service-mode-select";
import { RECIPE_UNIT_LABELS, type RecipeUnit } from "@/lib/recipe-units";
import { PACKAGING_USE_LABELS, SERVICE_MODE_MIGRATION_HINT, type PackagingUse, type ServiceMode } from "@/lib/service-modes";
import { createClient } from "@/lib/supabase/client";

// ==================================================
// TYPES
// ==================================================

type Role = "owner" | "manager" | "purchasing" | "kitchen";

type Recipe = {
  id: string;
  name: string;
  recipe_code: string | null;
  category: string | null;
  description: string | null;
  yield_servings: number;
  yield_unit_code: RecipeUnit;
  selling_price: number | null;
  is_active: boolean;
  created_at: string;
};

type RecipeItem = {
  id: string;
  ingredient_id: string;
  quantity_base: number;
  base_unit_code: string;
  notes: string | null;
  prep_yield_percentage_override: number | null;
  packaging_for: PackagingUse;
  ingredient: {
    name: string;
    item_type: "food" | "packaging";
    prep_yield_percentage: number;
  } | null;
};

type CostLine = {
  ingredient_id: string;
  ingredient_name: string;
  base_unit_code: string;
  raw_quantity_to_deduct_base: number;
  unit_cost_base: number;
  cost_source: "current_stock_avg" | "latest_receipt_fallback" | "estimate" | "no_cost_data";
  line_cost: number;
  item_type: "food" | "packaging";
};

type ServiceCost = { lines: CostLine[]; error: string };

type RecipeComponent = {
  child_recipe_id: string;
  quantity: number;
  child: Pick<Recipe, "name" | "yield_unit_code" | "is_active"> | null;
};

type NutritionLine = {
  ingredient_id: string;
  ingredient_name: string;
  quantity_base: number;
  base_unit_code: string;
  has_nutrition_data: boolean;
  calories_kcal: number | null;
  protein_g: number | null;
  carbohydrate_g: number | null;
  fat_g: number | null;
  sodium_mg: number | null;
  sugar_g: number | null;
  fiber_g: number | null;
  calcium_mg: number | null;
  iron_mg: number | null;
};

const NUTRIENTS = [
  { key: "calories_kcal", label: "พลังงาน", unit: "kcal", macro: true },
  { key: "protein_g", label: "โปรตีน", unit: "g", macro: true },
  { key: "carbohydrate_g", label: "คาร์โบไฮเดรต", unit: "g", macro: true },
  { key: "fat_g", label: "ไขมัน", unit: "g", macro: true },
  { key: "sugar_g", label: "น้ำตาล", unit: "g", macro: false },
  { key: "fiber_g", label: "ใยอาหาร", unit: "g", macro: false },
  { key: "sodium_mg", label: "โซเดียม", unit: "mg", macro: false },
  { key: "calcium_mg", label: "แคลเซียม", unit: "mg", macro: false },
  { key: "iron_mg", label: "ธาตุเหล็ก", unit: "mg", macro: false },
] as const;

const COST_SOURCE_LABEL: Record<CostLine["cost_source"], string> = {
  current_stock_avg: "ราคาเฉลี่ยสต็อก",
  latest_receipt_fallback: "ราคารับล่าสุด",
  estimate: "ราคาประเมิน",
  no_cost_data: "ยังไม่มีราคา",
};

// ==================================================
// HELPERS
// ==================================================

const baht = (value: number) =>
  new Intl.NumberFormat("th-TH", { style: "currency", currency: "THB", minimumFractionDigits: 2 }).format(value);

const num = (value: number, digits = 2) =>
  new Intl.NumberFormat("th-TH", { maximumFractionDigits: digits }).format(value);

function foodCostLevel(percent: number) {
  if (percent <= 35) return { text: "ดี", className: "bg-green-100 text-green-700" };
  if (percent <= 45) return { text: "ควรระวัง", className: "bg-amber-100 text-amber-800" };
  return { text: "สูงเกินไป", className: "bg-red-100 text-red-700" };
}

// ==================================================
// PAGE
// ==================================================

function RecipeDetailContent({ recipeId }: { recipeId: string }) {
  const supabase = useMemo(() => createClient(), []);

  const [role, setRole] = useState<Role | null>(null);
  const [recipe, setRecipe] = useState<Recipe | null>(null);
  const [items, setItems] = useState<RecipeItem[]>([]);
  const [components, setComponents] = useState<RecipeComponent[]>([]);
  const [serviceMode, setServiceMode] = useState<ServiceMode>("dine_in");
  const [serviceCosts, setServiceCosts] = useState<Record<ServiceMode, ServiceCost>>({
    dine_in: { lines: [], error: "" },
    takeaway: { lines: [], error: "" },
  });
  const [nutrition, setNutrition] = useState<NutritionLine[]>([]);
  const [nutritionError, setNutritionError] = useState("");

  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");

  const [priceInput, setPriceInput] = useState("");
  const [savingPrice, setSavingPrice] = useState(false);
  const [yieldInputs, setYieldInputs] = useState<Record<string, string>>({});
  const [savingYieldId, setSavingYieldId] = useState("");
  const [duplicating, setDuplicating] = useState(false);
  const router = useRouter();

  const canEdit = role === "owner" || role === "manager";

  const loadRecipe = useCallback(async () => {
    const {
      data: { user },
    } = await supabase.auth.getUser();
    setError("");

    if (!user) {
      setError("กรุณาเข้าสู่ระบบก่อนใช้งาน");
      setLoading(false);
      return;
    }

    const { data: membership } = await supabase
      .from("organization_members")
      .select("organization_id, role")
      .eq("user_id", user.id)
      .limit(1)
      .maybeSingle();

    if (!membership) {
      setError("ไม่พบข้อมูลร้านค้าของผู้ใช้งาน");
      setLoading(false);
      return;
    }

    setRole(membership.role as Role);
    const orgId = membership.organization_id;

    const [recipeResult, itemResult, componentResult, dineInCost, takeawayCost, nutritionResult] = await Promise.all([
      supabase
        .from("menu_recipes")
        .select("id, name, recipe_code, category, description, yield_servings, yield_unit_code, selling_price, is_active, created_at")
        .eq("id", recipeId)
        .eq("organization_id", orgId)
        .maybeSingle(),
      supabase
        .from("menu_recipe_items")
        .select(
          "id, ingredient_id, quantity_base, base_unit_code, notes, prep_yield_percentage_override, packaging_for, ingredients(name, item_type, prep_yield_percentage)"
        )
        .eq("organization_id", orgId)
        .eq("recipe_id", recipeId),
      supabase
        .from("menu_recipe_components")
        .select("child_recipe_id, quantity, child:menu_recipes!menu_recipe_components_child_recipe_fk(name, yield_unit_code, is_active)")
        .eq("organization_id", orgId)
        .eq("recipe_id", recipeId),
      supabase.rpc("calculate_recipe_cost", { p_recipe_id: recipeId, p_service_mode: "dine_in" }),
      supabase.rpc("calculate_recipe_cost", { p_recipe_id: recipeId, p_service_mode: "takeaway" }),
      supabase.rpc("calculate_recipe_nutrition", { p_recipe_id: recipeId }),
    ]);

    if (recipeResult.error || !recipeResult.data) {
      setError(
        recipeResult.error?.code === "42703"
          ? "กรุณารันไฟล์ 202612080009_subrecipes.sql ใน Supabase ก่อนเปิดรายละเอียดสูตร"
          : recipeResult.error?.message || "ไม่พบสูตรอาหารนี้ หรือไม่มีสิทธิ์เข้าถึง"
      );
      setLoading(false);
      return;
    }

    if (itemResult.error) {
      setError(
        /packaging_for/.test(itemResult.error.message)
          ? SERVICE_MODE_MIGRATION_HINT
          : /item_type|prep_yield/.test(itemResult.error.message)
          ? "ฐานข้อมูลยังไม่อัปเดต — กรุณารันไฟล์ 202612080006_packaging_price_nutrition.sql"
          : "ไม่สามารถโหลดรายการวัตถุดิบได้: " + itemResult.error.message
      );
      setLoading(false);
      return;
    }

    if (componentResult.error) {
      setError("โหลดรายการสูตรย่อยไม่สำเร็จ: " + componentResult.error.message);
      setLoading(false);
      return;
    }

    const recipeData = recipeResult.data as Recipe;
    setRecipe(recipeData);
    setPriceInput(recipeData.selling_price === null ? "" : String(recipeData.selling_price));

    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const mapped: RecipeItem[] = (itemResult.data ?? []).map((item: any) => ({
      id: item.id,
      ingredient_id: item.ingredient_id,
      quantity_base: Number(item.quantity_base),
      base_unit_code: item.base_unit_code,
      notes: item.notes,
      packaging_for: item.packaging_for,
      prep_yield_percentage_override:
        item.prep_yield_percentage_override === null ? null : Number(item.prep_yield_percentage_override),
      ingredient: Array.isArray(item.ingredients) ? item.ingredients[0] ?? null : item.ingredients ?? null,
    }));
    setItems(mapped);
    setComponents((componentResult.data ?? []).map((row) => ({
      child_recipe_id: row.child_recipe_id,
      quantity: Number(row.quantity),
      child: (Array.isArray(row.child) ? row.child[0] : row.child) as RecipeComponent["child"],
    })));

    const yields: Record<string, string> = {};
    for (const item of mapped) {
      yields[item.id] =
        item.prep_yield_percentage_override === null ? "" : String(item.prep_yield_percentage_override);
    }
    setYieldInputs(yields);

    setServiceCosts({
      dine_in: { lines: (dineInCost.data ?? []) as CostLine[], error: dineInCost.error?.message ?? "" },
      takeaway: { lines: (takeawayCost.data ?? []) as CostLine[], error: takeawayCost.error?.message ?? "" },
    });
    setNutritionError(nutritionResult.error?.message ?? "");

    setNutrition((nutritionResult.data ?? []) as NutritionLine[]);

    setLoading(false);
  }, [recipeId, supabase]);

  useEffect(() => {
    if (!recipeId) return;
    (async () => { await loadRecipe(); })();
  }, [recipeId, loadRecipe]);

  // ------------------------------------------------
  // ACTIONS
  // ------------------------------------------------

  async function savePrice() {
    if (!recipe) return;
    setError("");
    setNotice("");

    const value = priceInput.trim() === "" ? null : Number(priceInput);
    if (value !== null && (!Number.isFinite(value) || value < 0)) {
      setError("ราคาขายไม่ถูกต้อง");
      return;
    }

    setSavingPrice(true);
    const { error: rpcError } = await supabase.rpc("set_recipe_selling_price", {
      p_recipe_id: recipe.id,
      p_price: value,
    });
    setSavingPrice(false);

    if (rpcError) {
      setError("บันทึกราคาขายไม่สำเร็จ: " + rpcError.message);
      return;
    }

    setRecipe({ ...recipe, selling_price: value });
    setNotice("บันทึกราคาขายแล้ว");
  }

  async function saveYield(item: RecipeItem) {
    setError("");
    setNotice("");

    const raw = (yieldInputs[item.id] ?? "").trim();
    const value = raw === "" ? null : Number(raw);
    if (value !== null && (!Number.isFinite(value) || value <= 0 || value > 100)) {
      setError("Yield % ต้องมากกว่า 0 และไม่เกิน 100 (เว้นว่าง = ใช้ค่าตั้งต้นของวัตถุดิบ)");
      return;
    }

    setSavingYieldId(item.id);
    const { error: rpcError } = await supabase.rpc("set_recipe_item_prep_yield", {
      p_item_id: item.id,
      p_override: value,
    });
    setSavingYieldId("");

    if (rpcError) {
      setError("บันทึก Yield % ไม่สำเร็จ: " + rpcError.message);
      return;
    }

    setNotice(`อัปเดต Yield % ของ ${item.ingredient?.name ?? ""} แล้ว ต้นทุนคำนวณใหม่เรียบร้อย`);
    await loadRecipe();
  }

  // Open the copy for editing with its ingredient and packaging settings intact.
  async function duplicateRecipe() {
    if (!recipe || duplicating || (items.length === 0 && components.length === 0)) return;
    setError("");
    setNotice("");
    setDuplicating(true);

    const copyName = `${recipe.name} (สำเนา)`;
    const copyItems = items.map((item) => ({
      ingredient_id: item.ingredient_id,
      quantity_base: item.quantity_base,
      notes: item.notes,
      prep_yield_percentage_override: item.prep_yield_percentage_override,
      packaging_for: item.ingredient?.item_type === "packaging" ? item.packaging_for : "all",
    }));

    const { data, error: createError } = await supabase.rpc("save_menu_recipe_with_packaging", {
      p_recipe_id: null,
      p_name: copyName,
      p_recipe_code: null,
      p_category: recipe.category,
      p_description: recipe.description,
      p_yield_servings: recipe.yield_servings,
      p_yield_unit_code: recipe.yield_unit_code,
      p_is_active: true,
      p_items: copyItems,
      p_components: components.map(({ child_recipe_id, quantity }) => ({ child_recipe_id, quantity })),
      p_selling_price: recipe.selling_price,
    });

    const newId = (data as { recipe_id?: string } | null)?.recipe_id;

    if (createError || !newId) {
      setDuplicating(false);
      setError("ทำสำเนาไม่สำเร็จ: " + (createError?.message ?? "ไม่ทราบสาเหตุ"));
      return;
    }

    router.push(`/recipes/${newId}/edit`);
  }

  // ------------------------------------------------
  // DERIVED VALUES
  // ------------------------------------------------

  const servings = recipe ? Number(recipe.yield_servings) : 1;
  const unit = recipe?.yield_unit_code ?? "serving";
  const unitLabel = RECIPE_UNIT_LABELS[unit];
  const isSubrecipe = unit !== "serving";
  const nutritionBasis = unit === "g" || unit === "ml" ? 100 : 1;
  const { lines: costLines, error: costError } = serviceCosts[serviceMode];
  const costs = new Map(costLines.map((line) => [line.ingredient_id, line]));
  const visibleItems = items.filter((item) =>
    item.ingredient?.item_type !== "packaging" || item.packaging_for === "all" || item.packaging_for === serviceMode
  );
  const hasCostLines = costLines.length > 0 && !costError;

  let foodCost = 0;
  let packagingCost = 0;
  let missingCost = 0;
  let estimatedCost = 0;
  for (const line of costLines) {
    const cost = Number(line.line_cost);
    if (line.item_type === "packaging") packagingCost += cost;
    else foodCost += cost;
    if (line.cost_source === "no_cost_data") missingCost += 1;
    if (line.cost_source === "estimate") estimatedCost += 1;
  }

  const costPerServing = (foodCost + packagingCost) / servings;
  const price = recipe?.selling_price === null || recipe?.selling_price === undefined ? null : Number(recipe.selling_price);
  const foodCostPercent = price && price > 0 ? (costPerServing / price) * 100 : null;
  const grossProfit = price !== null ? price - costPerServing : null;

  const nutritionTotals = NUTRIENTS.map((nutrient) => {
    // Nobody typed this nutrient: "no data", not zero. Typed for some ingredients only: at least this much.
    const known = nutrition.filter((line) => line[nutrient.key] !== null);
    const total = known.reduce((sum, line) => sum + Number(line[nutrient.key]), 0);
    const perServing = known.length === 0 ? null : total / servings * nutritionBasis;
    return { ...nutrient, perServing, partial: known.length > 0 && known.length < nutrition.length };
  });
  const missingNutrition = nutrition.filter((line) => !line.has_nutrition_data);

  // ------------------------------------------------
  // RENDER
  // ------------------------------------------------

  if (loading) {
    return (
      <main className="min-h-screen lablarr-workspace p-6">
        <div className="mx-auto max-w-5xl rounded-xl bg-white p-8 text-center">กำลังโหลดรายละเอียดสูตรอาหาร...</div>
      </main>
    );
  }

  if (!recipe) {
    return (
      <main className="min-h-screen lablarr-workspace p-6">
        <div className="mx-auto max-w-5xl space-y-4">
          <Link href="/recipes" className="text-emerald-700 hover:underline">
            ← กลับหน้าสูตรอาหาร
          </Link>
          <div className="rounded-lg border border-red-200 bg-red-50 p-4 text-red-700">{error || "ไม่พบสูตรอาหาร"}</div>
        </div>
      </main>
    );
  }

  const level = foodCostPercent !== null ? foodCostLevel(foodCostPercent) : null;

  return (
    <main className="min-h-screen lablarr-workspace p-4 sm:p-6">
      <div className="mx-auto max-w-5xl space-y-6">
        <div className="lablarr-page-header">
          <Link href="/recipes" className="text-sm text-emerald-700 hover:underline">
            ← กลับหน้าสูตรอาหาร
          </Link>

          <div className="mt-3 flex flex-wrap items-start justify-between gap-3">
            <div>
              <h1 className="text-2xl font-bold text-emerald-950">{recipe.name}</h1>
              <p className="mt-1 text-sm text-slate-500">
                รหัสสูตร: {recipe.recipe_code || "-"} · หมวดหมู่: {recipe.category || "-"} · สูตรนี้ได้ {num(servings, 3)} {unitLabel}
              </p>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <span
                className={`rounded-full px-3 py-1 text-sm font-medium ${
                  recipe.is_active ? "bg-green-100 text-green-700" : "bg-slate-100 text-slate-600"
                }`}
              >
                {recipe.is_active ? "เปิดใช้งาน" : "ปิดใช้งาน"}
              </span>

              {canEdit && (
                <>
                  <Link
                    href={`/recipes/${recipe.id}/edit`}
                    className="rounded-lg bg-emerald-800 px-4 py-2 text-sm font-medium text-white hover:bg-emerald-900"
                  >
                    แก้ไขสูตร
                  </Link>
                  <button
                    type="button"
                    onClick={duplicateRecipe}
                    disabled={duplicating || (items.length === 0 && components.length === 0)}
                    className="rounded-lg border bg-white px-4 py-2 text-sm font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-50"
                  >
                    {duplicating ? "กำลังทำสำเนา..." : "ทำสำเนา"}
                  </button>
                </>
              )}
            </div>
          </div>
        </div>

        {error && <div className="rounded-lg border border-red-200 bg-red-50 p-4 text-sm text-red-700">{error}</div>}
        {notice && (
          <div className="rounded-lg border border-green-200 bg-green-50 p-4 text-sm text-green-800">{notice}</div>
        )}

        <div className="max-w-xs">
          <ServiceModeSelect value={serviceMode} onChange={setServiceMode} />
        </div>

        {/* COST SUMMARY */}
        <section className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
          <div className="rounded-xl border bg-white p-5">
            <p className="text-sm text-slate-500">{isSubrecipe ? "ต้นทุนทั้งสูตร" : "ต้นทุนต่อที่"}</p>
            <p className="mt-2 text-2xl font-bold text-slate-900">
              {hasCostLines ? baht(isSubrecipe ? foodCost + packagingCost : costPerServing) : "—"}
            </p>
            {hasCostLines && (
              <p className="mt-1 text-xs text-slate-500">
                {isSubrecipe
                  ? `ต่อ 1 ${unitLabel} ${baht(costPerServing)}`
                  : `อาหาร ${baht(foodCost / servings)} · บรรจุภัณฑ์ ${baht(packagingCost / servings)}`}
              </p>
            )}
          </div>

          {!isSubrecipe && <>
          <div className="rounded-xl border bg-white p-5">
            <p className="text-sm text-slate-500">ราคาขายต่อที่</p>
            {canEdit ? (
              <div className="mt-2 flex gap-2">
                <input
                  type="number"
                  min="0"
                  step="0.01"
                  value={priceInput}
                  onChange={(e) => setPriceInput(e.target.value)}
                  placeholder="เช่น 60"
                  className="w-full rounded-lg border border-slate-300 px-2 py-1.5 text-sm"
                />
                <button
                  type="button"
                  onClick={savePrice}
                  disabled={savingPrice}
                  className="shrink-0 rounded-lg bg-emerald-800 px-3 py-1.5 text-sm font-medium text-white hover:bg-emerald-900 disabled:opacity-50"
                >
                  {savingPrice ? "..." : "บันทึก"}
                </button>
              </div>
            ) : (
              <p className="mt-2 text-2xl font-bold text-slate-900">{price !== null ? baht(price) : "-"}</p>
            )}
          </div>

          <div className="rounded-xl border bg-white p-5">
            <p className="text-sm text-slate-500">Food cost %</p>
            <p className="mt-2 text-2xl font-bold text-slate-900">
              {hasCostLines && foodCostPercent !== null ? `${num(foodCostPercent, 1)}%` : "-"}
            </p>
            {hasCostLines && level ? (
              <span className={`mt-1 inline-block rounded-full px-2 py-0.5 text-xs ${level.className}`}>
                {level.text} (เป้าหมายทั่วไป 28–35%)
              </span>
            ) : hasCostLines && (
              <p className="mt-1 text-xs text-slate-500">ใส่ราคาขายเพื่อคำนวณ</p>
            )}
          </div>

          <div className="rounded-xl border bg-white p-5">
            <p className="text-sm text-slate-500">กำไรขั้นต้นต่อที่</p>
            <p
              className={`mt-2 text-2xl font-bold ${
                grossProfit !== null && grossProfit < 0 ? "text-red-600" : "text-slate-900"
              }`}
            >
              {hasCostLines && grossProfit !== null ? baht(grossProfit) : "-"}
            </p>
            <p className="mt-1 text-xs text-slate-500">ราคาขาย − ต้นทุนวัตถุดิบและบรรจุภัณฑ์</p>
          </div>
          </>}
        </section>

        {costError && (
          <p role="alert" className="rounded-lg bg-red-50 p-3 text-sm text-red-700">
            คำนวณต้นทุนไม่สำเร็จ ({costError})
          </p>
        )}

        {missingCost > 0 && (
          <p className="rounded-lg bg-amber-50 p-3 text-sm text-amber-800">
            มี {missingCost} รายการที่ยังไม่มีราคา (ยังไม่เคยรับเข้าสต็อก) ต้นทุนจริงจะสูงกว่าที่แสดง
          </p>
        )}

        {estimatedCost > 0 && (
          <p className="rounded-lg bg-amber-50 p-3 text-sm text-amber-800">
            มี {estimatedCost} รายการใช้ราคาประเมินเพราะยังไม่เคยรับเข้าคลัง รับเข้าครั้งแรกแล้วระบบจะใช้ราคาจริงแทน
            แก้ราคาประเมินได้ที่หน้า <Link href="/ingredients" className="underline">วัตถุดิบ</Link>
          </p>
        )}

        {components.length > 0 && (
          <section className="rounded-xl border bg-white p-5">
            <h2 className="text-lg font-semibold text-slate-900">สูตรย่อยที่ใช้</h2>
            <ul className="mt-2 divide-y">
              {components.map(({ child, child_recipe_id, quantity }) => (
                <li key={child_recipe_id} className="flex flex-wrap items-center justify-between gap-2 py-3">
                  <div>
                    <Link href={`/recipes/${child_recipe_id}`} className="font-medium text-emerald-800 underline">
                      {child?.name ?? "สูตรย่อย"}
                    </Link>
                    {child?.is_active === false && (
                      <span className="ml-2 text-sm text-amber-800">ปิดใช้งาน</span>
                    )}
                  </div>
                  <span className="text-sm tabular-nums">{num(quantity, 3)} {child && RECIPE_UNIT_LABELS[child.yield_unit_code]}</span>
                </li>
              ))}
            </ul>
            {costLines.length > 0 && (
              <details className="mt-3 rounded-lg bg-slate-50 p-3">
                <summary className="cursor-pointer text-sm font-medium text-slate-800">
                  วัตถุดิบดิบรวมทั้งสูตร
                </summary>
                <ul className="mt-2 divide-y text-sm text-slate-700">
                  {costLines.map((line) => (
                    <li key={line.ingredient_id} className="flex flex-wrap justify-between gap-2 py-2">
                      <span>{line.ingredient_name}</span>
                      <span className="tabular-nums">{num(Number(line.raw_quantity_to_deduct_base), 3)} {line.base_unit_code}</span>
                    </li>
                  ))}
                </ul>
              </details>
            )}
          </section>
        )}

        {/* INGREDIENTS */}
        {(items.length > 0 || components.length === 0) && <section className="overflow-hidden rounded-xl border bg-white">
          <div className="border-b p-5">
            <h2 className="text-lg font-semibold text-slate-900">
              {components.length > 0 ? "วัตถุดิบที่ใส่โดยตรง" : "วัตถุดิบและต้นทุน (ทั้งสูตร)"}
            </h2>
            <p className="mt-1 text-xs text-slate-500">
              ปริมาณในสูตร = ส่วนที่ใช้ได้จริง · ตัดจากสต็อก = ปริมาณดิบหลังคิด Yield %
              {canEdit && " · แก้ Yield % เฉพาะสูตรนี้ได้ (เว้นว่าง = ใช้ค่าตั้งต้นของวัตถุดิบ)"}
            </p>
          </div>

          {visibleItems.length === 0 ? (
            <p className="p-6 text-center text-slate-500">ไม่มีวัตถุดิบที่ใส่โดยตรงสำหรับรูปแบบที่เลือก</p>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full min-w-[760px] text-sm">
                <thead className="bg-slate-50 text-left text-slate-600">
                  <tr>
                    <th className="px-4 py-3">วัตถุดิบ</th>
                    <th className="px-4 py-3 text-right">ในสูตร</th>
                    <th className="px-4 py-3 text-right">Yield %</th>
                    <th className="px-4 py-3 text-right">ตัดจากสต็อก</th>
                    <th className="px-4 py-3 text-right">ราคา/หน่วย</th>
                    <th className="px-4 py-3 text-right">ต้นทุน</th>
                  </tr>
                </thead>
                <tbody className="divide-y">
                  {visibleItems.map((item) => {
                    const line = costs.get(item.ingredient_id);
                    const isPackaging = item.ingredient?.item_type === "packaging";
                    const defaultYield = Number(item.ingredient?.prep_yield_percentage ?? 100);
                    const effectiveYield = item.prep_yield_percentage_override ?? defaultYield;
                    const rawQuantity = item.quantity_base / (effectiveYield / 100);

                    return (
                      <tr key={item.id}>
                        <td className="px-4 py-3">
                          <div className="font-medium text-slate-900">
                            {item.ingredient?.name || "ไม่พบชื่อวัตถุดิบ"}
                            {isPackaging && (
                              <span className="ml-2 rounded-full bg-violet-100 px-2 py-0.5 text-xs text-violet-700">
                                บรรจุภัณฑ์ · {PACKAGING_USE_LABELS[item.packaging_for]}
                              </span>
                            )}
                          </div>
                          {item.notes && <div className="text-xs text-slate-500">{item.notes}</div>}
                        </td>
                        <td className="px-4 py-3 text-right tabular-nums">
                          {num(item.quantity_base, 3)} {item.base_unit_code}
                        </td>
                        <td className="px-4 py-3 text-right">
                          {isPackaging ? (
                            <span className="text-slate-400">-</span>
                          ) : canEdit ? (
                            <div className="flex items-center justify-end gap-1">
                              <input
                                type="number"
                                min="0.01"
                                max="100"
                                step="0.01"
                                value={yieldInputs[item.id] ?? ""}
                                onChange={(e) => setYieldInputs({ ...yieldInputs, [item.id]: e.target.value })}
                                placeholder={num(defaultYield)}
                                className="w-20 rounded border border-slate-300 px-2 py-1 text-right text-sm"
                              />
                              <button
                                type="button"
                                onClick={() => saveYield(item)}
                                disabled={savingYieldId === item.id}
                                className="rounded border px-2 py-1 text-xs hover:bg-slate-100 disabled:opacity-50"
                              >
                                {savingYieldId === item.id ? "..." : "บันทึก"}
                              </button>
                            </div>
                          ) : (
                            `${num(effectiveYield)}%`
                          )}
                        </td>
                        <td className="px-4 py-3 text-right tabular-nums">
                          {num(rawQuantity, 3)} {item.base_unit_code}
                        </td>
                        <td className="px-4 py-3 text-right tabular-nums">
                          {line && line.cost_source !== "no_cost_data" ? (
                            <>
                              {num(Number(line.unit_cost_base), 4)}
                              <div className={`text-xs ${line.cost_source === "estimate" ? "text-amber-800" : "text-slate-500"}`}>{COST_SOURCE_LABEL[line.cost_source]}</div>
                            </>
                          ) : (
                            <span className="rounded bg-amber-100 px-1.5 py-0.5 text-xs text-amber-800">ยังไม่มีราคา</span>
                          )}
                        </td>
                        <td className="px-4 py-3 text-right font-medium tabular-nums">
                          {line ? baht(rawQuantity * Number(line.unit_cost_base)) : "-"}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
                {hasCostLines && components.length === 0 && <tfoot>
                  <tr className="border-t bg-slate-50 font-semibold">
                    <td colSpan={5} className="px-4 py-3 text-right">
                      รวมทั้งสูตร ({num(servings, 3)} {unitLabel})
                    </td>
                    <td className="px-4 py-3 text-right">{baht(foodCost + packagingCost)}</td>
                  </tr>
                </tfoot>}
              </table>
            </div>
          )}
        </section>}

        {/* NUTRITION */}
        <section className="rounded-xl border bg-white p-5">
          <div className="flex flex-wrap items-baseline justify-between gap-2">
            <h2 className="text-lg font-semibold text-slate-900">
              โภชนาการต่อ {nutritionBasis} {unitLabel} (โดยประมาณ)
            </h2>
            <Link href="/nutrition" className="text-sm text-emerald-700 hover:underline">
              แก้ข้อมูลโภชนาการวัตถุดิบ →
            </Link>
          </div>

          {nutritionError ? (
            <p role="alert" className="mt-3 text-sm text-red-700">โหลดโภชนาการไม่สำเร็จ ({nutritionError})</p>
          ) : nutrition.length === 0 ? (
            <p className="mt-4 text-sm text-slate-500">ไม่มีวัตถุดิบอาหารในสูตรนี้</p>
          ) : (
            <>
              <div className="mt-4 grid grid-cols-2 gap-3 sm:grid-cols-4">
                {nutritionTotals
                  .filter((item) => item.macro)
                  .map((item) => (
                    <div key={item.key} className="rounded-lg bg-slate-50 p-4">
                      <p className="text-xs text-slate-500">{item.label}</p>
                      <p className="mt-1 text-xl font-bold text-slate-900">
                        {item.perServing === null ? <span className="text-base font-medium text-slate-500">ไม่มีข้อมูล</span> : <>
                          {item.partial && <span className="text-xs font-normal text-slate-500">อย่างน้อย </span>}
                          {num(item.perServing, item.unit === "kcal" ? 0 : 1)}{" "}
                          <span className="text-sm font-normal text-slate-500">{item.unit}</span>
                        </>}
                      </p>
                    </div>
                  ))}
              </div>

              <div className="mt-3 grid grid-cols-2 gap-3 sm:grid-cols-5">
                {nutritionTotals
                  .filter((item) => !item.macro)
                  .map((item) => (
                    <div key={item.key} className="rounded-lg border border-slate-100 p-3">
                      <p className="text-xs text-slate-500">{item.label}</p>
                      <p className="mt-1 font-semibold text-slate-900">
                        {item.perServing === null ? <span className="font-normal text-slate-500">ไม่มีข้อมูล</span> : <>
                          {item.partial && <span className="text-xs font-normal text-slate-500">อย่างน้อย </span>}
                          {num(item.perServing, 1)} <span className="text-xs font-normal text-slate-500">{item.unit}</span>
                        </>}
                      </p>
                    </div>
                  ))}
              </div>

              {missingNutrition.length > 0 && (
                <p className="mt-4 rounded-lg bg-amber-50 p-3 text-sm text-amber-800">
                  ยังไม่ได้นับ: {missingNutrition.map((line) => line.ingredient_name).join(", ")} — ยังไม่มีข้อมูลโภชนาการ
                  (หรือยังไม่ได้ใส่น้ำหนักต่อชิ้น) ตัวเลขจริงจะสูงกว่าที่แสดง
                </p>
              )}

              <p className="mt-3 text-xs text-slate-400">
                คำนวณจากปริมาณที่ใช้จริงในสูตร (หลังตัดแต่ง) ไม่รวมน้ำมันที่ซึมเข้าอาหารหรือการสูญเสียจากการปรุง
              </p>

              {recipe.yield_unit_code === "serving" && <NutritionCard name={recipe.name} lines={nutrition} servings={servings} />}
            </>
          )}
        </section>

        {recipe.description && (
          <section className="rounded-xl border bg-white p-6">
            <h2 className="text-lg font-semibold text-slate-900">รายละเอียดสูตร</h2>
            <p className="mt-3 whitespace-pre-wrap text-sm text-slate-600">{recipe.description}</p>
          </section>
        )}
      </div>
    </main>
  );
}

export default function RecipeDetailPage() {
  return (
    <Suspense
      fallback={
        <main className="min-h-screen lablarr-workspace p-6">
          <div className="mx-auto max-w-5xl rounded-xl bg-white p-8 text-center">กำลังโหลดรายละเอียดสูตรอาหาร...</div>
        </main>
      }
    >
      <RecipeDetailRoute />
    </Suspense>
  );
}

function RecipeDetailRoute() {
  const { id } = useParams<{ id: string }>();
  return <RecipeDetailContent key={id} recipeId={id} />;
}
