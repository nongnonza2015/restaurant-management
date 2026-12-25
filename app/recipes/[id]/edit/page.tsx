"use client";

import { Suspense, useEffect, useEffectEvent, useMemo, useState } from "react";
import type { FormEvent } from "react";
import Link from "next/link";
import { useParams, useRouter } from "next/navigation";
import { createClient } from "@/lib/supabase/client";
import type { RecipeUnit } from "@/lib/recipe-units";
import type { PackagingUse } from "@/lib/service-modes";
import { hasUnsaved, mergeUnsaved } from "@/lib/unsaved";
import {
  describeRecipeError,
  loadSubrecipeOptions,
  MAX_RECIPE_LINES,
  parseRecipeQuantity,
  prepareRecipeComponents,
  RECIPE_QUANTITY_INPUT,
  RecipeComponentEditor,
  RecipePackagingField,
  RecipeYieldFields,
  type ComponentRow,
  type SubrecipeOption,
} from "../../recipe-composition-fields";

// ==================================================
// TYPES
// ==================================================

type Ingredient = {
  id: string;
  name: string;
  base_unit_code: string;
  item_type: "food" | "packaging";
  prep_yield_percentage: number;
  is_active: boolean;
};

type ItemRow = {
  key: string;
  ingredient_id: string;
  quantity_base: string;
  notes: string;
  prep_yield_override: string; // "" = use ingredient default
  packaging_for: PackagingUse;
};

type RecipeLoad = { recipeId: string; error: string | null };

type RecipeForm = {
  name: string;
  recipeCode: string;
  category: string;
  description: string;
  yieldAmount: string;
  yieldUnit: RecipeUnit;
  isActive: boolean;
  items: ItemRow[];
  components: ComponentRow[];
};

const UNIT_HINT: Record<string, string> = {
  g: "กรัม",
  ml: "มล.",
  pcs: "ชิ้น",
};

let rowCounter = 0;
const newKey = () => `row-${++rowCounter}`;

const emptyRow = (): ItemRow => ({
  key: newKey(),
  ingredient_id: "",
  quantity_base: "",
  notes: "",
  prep_yield_override: "",
  packaging_for: "all",
});

// ==================================================
// PAGE
// ==================================================

function EditRecipeContent() {
  const supabase = useMemo(() => createClient(), []);
  const router = useRouter();
  const params = useParams<{ id: string }>();
  const recipeId = params.id;

  const [ingredients, setIngredients] = useState<Ingredient[]>([]);
  const [items, setItems] = useState<ItemRow[]>([]);
  const [subrecipes, setSubrecipes] = useState<SubrecipeOption[]>([]);
  const [components, setComponents] = useState<ComponentRow[]>([]);

  const [name, setName] = useState("");
  const [recipeCode, setRecipeCode] = useState("");
  const [category, setCategory] = useState("");
  const [description, setDescription] = useState("");
  const [yieldAmount, setYieldAmount] = useState("1");
  const [yieldUnit, setYieldUnit] = useState<RecipeUnit>("serving");
  const [isActive, setIsActive] = useState(true);

  const [canEdit, setCanEdit] = useState(false);
  const [recipeLoad, setRecipeLoad] = useState<RecipeLoad | null>(null);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const loadedRecipe = recipeLoad?.recipeId === recipeId ? recipeLoad : null;

  // The recipe as last read or saved. null: whatever is in the form may be replaced.
  const [loadedForm, setLoadedForm] = useState<{ recipeId: string; form: RecipeForm } | null>(null);
  const form: RecipeForm = { name, recipeCode, category, description, yieldAmount, yieldUnit, isActive, items, components };
  // The recipe is read again whenever the page is shown again; what is typed and not saved must survive that.
  const holdsUnsaved = useEffectEvent(() => loadedForm?.recipeId === recipeId && hasUnsaved(form, loadedForm.form));
  const showRecipe = useEffectEvent((latest: RecipeForm) => {
    // An ingredient added here may be in the recipe by now: saved with a lost answer, or on another phone. With the key
    // that it has in the database it is one row, not two.
    const typed = {
      ...form,
      items: form.items.map((row) => row.ingredient_id && !form.items.some(({ key }) => key === row.ingredient_id) ? { ...row, key: row.ingredient_id } : row),
      components: form.components.map((row) => row.child_recipe_id && !form.components.some(({ key }) => key === row.child_recipe_id) ? { ...row, key: row.child_recipe_id } : row),
    };
    const next = loadedForm?.recipeId === recipeId ? mergeUnsaved(typed, loadedForm.form, latest) : latest;
    setName(next.name);
    setRecipeCode(next.recipeCode);
    setCategory(next.category);
    setDescription(next.description);
    setYieldAmount(next.yieldAmount);
    setYieldUnit(next.yieldUnit);
    setIsActive(next.isActive);
    setItems(next.items);
    setComponents(next.components);
    setLoadedForm({ recipeId, form: latest });
  });

  useEffect(() => {
    let cancelled = false;

    function showLoadError(message: string) {
      if (holdsUnsaved()) setError(`โหลดข้อมูลล่าสุดไม่สำเร็จ ค่าที่กรอกไว้ยังอยู่ (${message})`);
      else setRecipeLoad({ recipeId, error: message });
    }

    async function load() {
      const {
        data: { user },
      } = await supabase.auth.getUser();

      if (cancelled) return;

      if (!user) {
        router.replace("/auth/login");
        return;
      }

      const { data: membership, error: membershipError } = await supabase
        .from("organization_members")
        .select("organization_id, role")
        .eq("user_id", user.id)
        .limit(1)
        .maybeSingle();

      if (cancelled) return;

      if (membershipError || !membership) {
        showLoadError(membershipError?.message ?? "ไม่พบข้อมูลร้านค้าของผู้ใช้งาน");
        return;
      }

      const orgId = membership.organization_id;

      const [recipeResult, itemResult, ingredientResult, componentResult, subrecipeResult] = await Promise.all([
        supabase
          .from("menu_recipes")
          .select("id, name, recipe_code, category, description, yield_servings, yield_unit_code, is_active")
          .eq("id", recipeId)
          .eq("organization_id", orgId)
          .maybeSingle(),
        supabase
          .from("menu_recipe_items")
          .select("ingredient_id, quantity_base, notes, prep_yield_percentage_override, packaging_for")
          .eq("organization_id", orgId)
          .eq("recipe_id", recipeId),
        supabase
          .from("ingredients")
          .select("id, name, base_unit_code, item_type, prep_yield_percentage, is_active")
          .eq("organization_id", orgId)
          .order("name"),
        supabase
          .from("menu_recipe_components")
          .select("child_recipe_id, quantity, child:menu_recipes!menu_recipe_components_child_recipe_fk(id, name, yield_unit_code, is_active)")
          .eq("organization_id", orgId)
          .eq("recipe_id", recipeId)
          .order("child_recipe_id"),
        loadSubrecipeOptions(supabase, orgId, recipeId),
      ]);

      if (cancelled) return;

      const loadError = recipeResult.error ?? itemResult.error ?? ingredientResult.error ??
        componentResult.error ?? subrecipeResult.error;
      if (loadError || !recipeResult.data) {
        showLoadError(loadError ? describeRecipeError(loadError) : "ไม่พบสูตรอาหารนี้");
        return;
      }

      const recipe = recipeResult.data;
      setCanEdit(membership.role === "owner" || membership.role === "manager");
      setIngredients((ingredientResult.data ?? []) as Ingredient[]);

      const rows = (itemResult.data ?? []).map((item) => ({
        key: item.ingredient_id as string, // the same at every read, see mergeUnsaved
        ingredient_id: item.ingredient_id as string,
        quantity_base: String(item.quantity_base),
        notes: (item.notes as string | null) ?? "",
        packaging_for: item.packaging_for as PackagingUse,
        prep_yield_override:
          item.prep_yield_percentage_override === null ? "" : String(item.prep_yield_percentage_override),
      }));

      const linked = componentResult.data ?? [];
      const options = new Map((subrecipeResult.recipes ?? []).map((option) => [option.id, option]));
      for (const component of linked) {
        const child = component.child as unknown as SubrecipeOption | null;
        if (child) options.set(child.id, child);
      }
      setSubrecipes([...options.values()].sort((first, second) => first.name.localeCompare(second.name, "th")));

      setError("");
      showRecipe({
        name: recipe.name,
        recipeCode: recipe.recipe_code ?? "",
        category: recipe.category ?? "",
        description: recipe.description ?? "",
        yieldAmount: String(recipe.yield_servings),
        yieldUnit: recipe.yield_unit_code ?? "serving",
        isActive: recipe.is_active,
        items: rows,
        components: linked.map((component) => ({
          key: component.child_recipe_id,
          child_recipe_id: component.child_recipe_id,
          quantity: String(component.quantity),
        })),
      });
      setRecipeLoad({ recipeId, error: null });
    }

    void load();
    return () => {
      cancelled = true;
    };
  }, [recipeId, supabase, router]);

  function updateItem(key: string, patch: Partial<ItemRow>) {
    setItems((current) => current.map((row) => (row.key === key ? { ...row, ...patch } : row)));
  }

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!loadedRecipe || loadedRecipe.error || !canEdit || saving) return;
    setError("");

    if (!name.trim()) {
      setError("กรุณากรอกชื่อเมนู");
      return;
    }

    const yieldQuantity = parseRecipeQuantity(yieldAmount);
    if (yieldQuantity === null) {
      setError("ปริมาณผลผลิตต้องมากกว่า 0 และใช้ทศนิยมไม่เกิน 3 ตำแหน่ง");
      return;
    }

    const payload = [];
    for (let index = 0; index < items.length; index++) {
      const row = items[index];
      const quantity = parseRecipeQuantity(row.quantity_base);

      if (!row.ingredient_id || quantity === null) {
        setError(`กรุณาเลือกวัตถุดิบและกรอกปริมาณรายการที่ ${index + 1} โดยใช้ทศนิยมไม่เกิน 3 ตำแหน่ง`);
        return;
      }

      const override = row.prep_yield_override.trim() === "" ? null : Number(row.prep_yield_override);
      if (override !== null && (!Number.isFinite(override) || override <= 0 || override > 100)) {
        setError(`Yield % ของรายการที่ ${index + 1} ต้องมากกว่า 0 และไม่เกิน 100`);
        return;
      }

      payload.push({
        ingredient_id: row.ingredient_id,
        quantity_base: quantity,
        notes: row.notes.trim() || null,
        prep_yield_percentage_override: override,
        packaging_for: ingredients.find((item) => item.id === row.ingredient_id)?.item_type === "packaging"
          ? row.packaging_for
          : "all",
      });
    }

    const ids = payload.map((item) => item.ingredient_id);
    if (new Set(ids).size !== ids.length) {
      setError("เลือกวัตถุดิบซ้ำในสูตรเดียวกันไม่ได้ กรุณารวมปริมาณเป็นรายการเดียว");
      return;
    }

    const componentResult = prepareRecipeComponents(components, recipeId);
    if (!componentResult.components) {
      setError(componentResult.error);
      return;
    }

    const lineCount = payload.length + componentResult.components.length;
    if (lineCount < 1 || lineCount > MAX_RECIPE_LINES) {
      setError("สูตรต้องมีวัตถุดิบและสูตรย่อยรวม 1–50 รายการ");
      return;
    }

    setSaving(true);

    const { data, error: rpcError } = await supabase.rpc("save_menu_recipe_with_packaging", {
      p_recipe_id: recipeId,
      p_name: name.trim(),
      p_recipe_code: recipeCode.trim() || null,
      p_category: category.trim() || null,
      p_description: description.trim() || null,
      p_yield_servings: yieldQuantity,
      p_yield_unit_code: yieldUnit,
      p_is_active: isActive,
      p_items: payload,
      p_components: componentResult.components,
    });

    setSaving(false);

    if (rpcError) {
      setError("บันทึกไม่สำเร็จ " + describeRecipeError(rpcError));
      return;
    }

    if (!data?.recipe_id) {
      setError(data?.error ?? "ระบบไม่สามารถบันทึกสูตรอาหารได้");
      return;
    }

    setLoadedForm({ recipeId, form }); // saved, so the next visit shows it as it is by then
    router.push(`/recipes/${recipeId}`);
  }

  if (!loadedRecipe) {
    return (
      <main className="min-h-screen lablarr-workspace p-6">
        <div className="mx-auto max-w-5xl rounded-xl bg-white p-8 text-center">กำลังโหลด...</div>
      </main>
    );
  }

  if (loadedRecipe.error) {
    return (
      <main className="min-h-screen lablarr-workspace p-4 sm:p-6">
        <div className="mx-auto max-w-5xl space-y-4">
          <Link href={`/recipes/${recipeId}`} className="text-sm text-emerald-700 hover:underline">
            ← กลับหน้ารายละเอียดสูตร
          </Link>
          <p role="alert" className="rounded-lg border border-red-200 bg-red-50 p-4 text-sm text-red-700">
            โหลดสูตรไม่สำเร็จ ({loadedRecipe.error})
          </p>
        </div>
      </main>
    );
  }

  const usedIds = new Set(items.map((row) => row.ingredient_id));
  const lineLimitReached = items.length + components.length >= MAX_RECIPE_LINES;

  return (
    <main className="min-h-screen lablarr-workspace p-4 sm:p-6">
      <div className="mx-auto max-w-5xl space-y-6">
        <div className="lablarr-page-header">
          <Link href={`/recipes/${recipeId}`} className="text-sm text-emerald-700 hover:underline">
            ← กลับหน้ารายละเอียดสูตร
          </Link>
          <h1 className="mt-2 text-2xl font-bold text-emerald-950">แก้ไขสูตร: {name || "-"}</h1>
        </div>

        {!canEdit && (
          <div className="rounded-lg border border-amber-200 bg-amber-50 p-4 text-sm text-amber-800">
            บัญชีนี้ดูได้อย่างเดียว การแก้ไขสูตรต้องเป็น owner หรือ manager
          </div>
        )}

        {error && <div role="alert" className="rounded-lg border border-red-200 bg-red-50 p-4 text-sm text-red-700">{error}</div>}

        <form onSubmit={handleSubmit} className="space-y-6">
          <fieldset disabled={!canEdit || saving} className="space-y-6">
            {/* HEADER */}
            <section className="rounded-xl border border-slate-200 bg-white p-6 shadow-sm">
              <h2 className="mb-4 text-lg font-semibold text-slate-800">ข้อมูลสูตร</h2>

              <div className="grid gap-4 md:grid-cols-2">
                <div>
                  <label htmlFor="edit-recipe-name" className="mb-1 block text-sm font-medium text-slate-700">ชื่อเมนู *</label>
                  <input
                    id="edit-recipe-name"
                    value={name}
                    onChange={(e) => setName(e.target.value)}
                    required
                    className="w-full rounded-lg border border-slate-300 px-3 py-2"
                  />
                </div>

                <div>
                  <label className="mb-1 block text-sm font-medium text-slate-700">รหัสสูตร</label>
                  <input
                    value={recipeCode}
                    onChange={(e) => setRecipeCode(e.target.value)}
                    className="w-full rounded-lg border border-slate-300 px-3 py-2"
                  />
                </div>

                <div>
                  <label className="mb-1 block text-sm font-medium text-slate-700">หมวดหมู่</label>
                  <input
                    value={category}
                    onChange={(e) => setCategory(e.target.value)}
                    className="w-full rounded-lg border border-slate-300 px-3 py-2"
                  />
                </div>

                <RecipeYieldFields
                  amount={yieldAmount}
                  unit={yieldUnit}
                  onAmountChange={setYieldAmount}
                  onUnitChange={setYieldUnit}
                />

                <div className="md:col-span-2">
                  <label className="mb-1 block text-sm font-medium text-slate-700">รายละเอียด / วิธีทำ</label>
                  <textarea
                    value={description}
                    onChange={(e) => setDescription(e.target.value)}
                    rows={3}
                    className="w-full rounded-lg border border-slate-300 px-3 py-2"
                  />
                </div>

                <label className="flex items-center gap-2 text-sm md:col-span-2">
                  <input type="checkbox" checked={isActive} onChange={(e) => setIsActive(e.target.checked)} />
                  เปิดใช้งานสูตรนี้
                </label>
              </div>
            </section>

            {/* ITEMS */}
            <section className="rounded-xl border border-slate-200 bg-white p-6 shadow-sm">
              <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
                <div>
                  <h2 className="text-lg font-semibold text-slate-800">วัตถุดิบในสูตร</h2>
                  <p className="mt-1 text-sm text-slate-500">
                    ใส่ปริมาณที่ใช้จริงหลังตัดแต่ง ระบบจะคิดส่วนที่ทิ้งจาก Yield % ให้เอง
                  </p>
                </div>

                <button
                  type="button"
                  onClick={() => setItems((current) => [...current, emptyRow()])}
                  disabled={lineLimitReached || !ingredients.some((item) => item.is_active && !usedIds.has(item.id))}
                  className="rounded-lg bg-emerald-800 px-4 py-2 text-sm font-medium text-white hover:bg-emerald-900 disabled:opacity-50"
                >
                  + เพิ่มวัตถุดิบ
                </button>
              </div>

              <div className="space-y-3">
                {items.map((row, index) => {
                  const ingredient = ingredients.find((item) => item.id === row.ingredient_id);
                  const isPackaging = ingredient?.item_type === "packaging";

                  return (
                    <div key={row.key} className="grid gap-3 rounded-lg border border-slate-200 p-4 md:grid-cols-12">
                      <div className="md:col-span-4">
                        <label className="mb-1 block text-xs font-medium text-slate-600">
                          รายการที่ {index + 1} *
                        </label>
                        <select
                          value={row.ingredient_id}
                          onChange={(event) => {
                            const ingredientId = event.target.value;
                            const selected = ingredients.find((item) => item.id === ingredientId);
                            updateItem(row.key, {
                              ingredient_id: ingredientId,
                              packaging_for: "all",
                              prep_yield_override: selected?.item_type === "packaging" ? "" : row.prep_yield_override,
                            });
                          }}
                          className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm"
                        >
                          <option value="">เลือกวัตถุดิบ</option>
                          {ingredients
                            .filter(
                              (item) =>
                                item.id === row.ingredient_id || (item.is_active && !usedIds.has(item.id))
                            )
                            .map((item) => (
                              <option key={item.id} value={item.id}>
                                {item.name}
                                {item.item_type === "packaging" ? " (บรรจุภัณฑ์)" : ""}
                                {!item.is_active ? " (ปิดใช้งาน)" : ""}
                              </option>
                            ))}
                        </select>
                      </div>

                      <div className="md:col-span-2">
                        <label className="mb-1 block text-xs font-medium text-slate-600">
                          ปริมาณ {ingredient ? `(${UNIT_HINT[ingredient.base_unit_code] ?? ingredient.base_unit_code})` : ""} *
                        </label>
                        <input
                          type="number"
                          {...RECIPE_QUANTITY_INPUT}
                          value={row.quantity_base}
                          onChange={(e) => updateItem(row.key, { quantity_base: e.target.value })}
                          placeholder={ingredient?.base_unit_code === "pcs" ? "เช่น 1" : "เช่น 150"}
                          className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
                        />
                      </div>

                      <div className={isPackaging ? "md:col-span-3" : "md:col-span-2"}>
                        {isPackaging ? (
                          <RecipePackagingField
                            name={ingredient.name}
                            value={row.packaging_for}
                            onChange={(value) => updateItem(row.key, { packaging_for: value })}
                          />
                        ) : (
                          <>
                            <label className="mb-1 block text-xs font-medium text-slate-600">Yield % เฉพาะสูตรนี้</label>
                            <input
                              type="number"
                              min="0.01"
                              max="100"
                              step="0.01"
                              value={row.prep_yield_override}
                              onChange={(e) => updateItem(row.key, { prep_yield_override: e.target.value })}
                              placeholder={`ค่าตั้งต้น ${Number(ingredient?.prep_yield_percentage ?? 100)}`}
                              className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
                            />
                          </>
                        )}
                      </div>

                      <div className={isPackaging ? "md:col-span-2" : "md:col-span-3"}>
                        <label className="mb-1 block text-xs font-medium text-slate-600">หมายเหตุ</label>
                        <input
                          value={row.notes}
                          onChange={(e) => updateItem(row.key, { notes: e.target.value })}
                          placeholder="เช่น หั่นชิ้นพอคำ"
                          className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
                        />
                      </div>

                      <div className="flex items-end md:col-span-1">
                        <button
                          type="button"
                          onClick={() => setItems((current) => current.filter((item) => item.key !== row.key))}
                          className="w-full rounded-lg border border-red-200 px-3 py-2 text-sm text-red-600 hover:bg-red-50 disabled:opacity-40"
                        >
                          ลบ
                        </button>
                      </div>
                    </div>
                  );
                })}
              </div>
            </section>
            <RecipeComponentEditor
              rows={components}
              options={subrecipes}
              disabled={lineLimitReached}
              onChange={setComponents}
            />
          </fieldset>

          <div className="flex flex-wrap justify-end gap-3">
            <Link
              href={`/recipes/${recipeId}`}
              onClick={() => setLoadedForm(null)} // cancelled, so the next visit does not bring the changes back
              className="rounded-lg border border-slate-300 bg-white px-5 py-2.5 text-sm font-medium text-slate-700 hover:bg-slate-50"
            >
              ยกเลิก
            </Link>
            <button
              type="submit"
              disabled={!canEdit || saving}
              className="rounded-lg bg-emerald-800 px-6 py-2.5 text-sm font-semibold text-white hover:bg-emerald-900 disabled:opacity-50"
            >
              {saving ? "กำลังบันทึก..." : "บันทึกการแก้ไข"}
            </button>
          </div>
        </form>
      </div>
    </main>
  );
}

export default function EditRecipePage() {
  return (
    <Suspense
      fallback={
        <main className="min-h-screen lablarr-workspace p-6">
          <div className="mx-auto max-w-5xl rounded-xl bg-white p-8 text-center">กำลังโหลด...</div>
        </main>
      }
    >
      <EditRecipeContent />
    </Suspense>
  );
}
