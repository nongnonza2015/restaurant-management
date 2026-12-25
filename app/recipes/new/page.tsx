"use client";

import { useEffect, useMemo, useState, type FormEvent } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { createClient } from "@/lib/supabase/client";
import type { RecipeUnit } from "@/lib/recipe-units";
import type { PackagingUse } from "@/lib/service-modes";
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
} from "../recipe-composition-fields";

type Ingredient = {
  id: string;
  name: string;
  base_unit_code: string;
  item_type: "food" | "packaging";
};

type RecipeItem = {
  ingredient_id: string;
  quantity_base: string;
  notes: string;
  packaging_for: PackagingUse;
};

const emptyItem = (): RecipeItem => ({ ingredient_id: "", quantity_base: "", notes: "", packaging_for: "all" });

export default function NewRecipePage() {
  const supabase = useMemo(() => createClient(), []);
  const router = useRouter();

  const [ingredients, setIngredients] = useState<Ingredient[]>([]);
  const [items, setItems] = useState<RecipeItem[]>([]);
  const [subrecipes, setSubrecipes] = useState<SubrecipeOption[]>([]);
  const [components, setComponents] = useState<ComponentRow[]>([]);

  const [name, setName] = useState("");
  const [recipeCode, setRecipeCode] = useState("");
  const [category, setCategory] = useState("");
  const [description, setDescription] = useState("");
  const [yieldAmount, setYieldAmount] = useState("1");
  const [yieldUnit, setYieldUnit] = useState<RecipeUnit>("serving");

  const [loading, setLoading] = useState(true);
  const [ready, setReady] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");

  useEffect(() => {
    let cancelled = false;

    async function loadOptions() {
      const {
        data: { user },
        error: authError,
      } = await supabase.auth.getUser();

      if (cancelled) return;

      if (authError || !user) {
        setError("กรุณาเข้าสู่ระบบก่อนใช้งาน");
        setLoading(false);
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
        setError("ไม่พบข้อมูลร้านค้าของผู้ใช้งาน");
        setLoading(false);
        return;
      }

      if (membership.role !== "owner" && membership.role !== "manager") {
        setError("บัญชีนี้ไม่มีสิทธิ์เพิ่มสูตร (ต้องเป็น owner หรือ manager)");
        setLoading(false);
        return;
      }

      const [ingredientResult, subrecipeResult] = await Promise.all([
        supabase
          .from("ingredients")
          .select("id, name, base_unit_code, item_type")
          .eq("organization_id", membership.organization_id)
          .eq("is_active", true)
          .order("name"),
        loadSubrecipeOptions(supabase, membership.organization_id),
      ]);

      if (cancelled) return;

      const loadError = ingredientResult.error ?? subrecipeResult.error;
      if (loadError) {
        setError("โหลดวัตถุดิบและสูตรย่อยไม่สำเร็จ " + describeRecipeError(loadError));
        setLoading(false);
        return;
      }

      const ingredientOptions = ingredientResult.data ?? [];
      setIngredients(ingredientOptions);
      if (ingredientOptions.length > 0) {
        // Coming back to this page must not empty the lines typed before.
        setItems((current) => (current.length > 0 ? current : [emptyItem()]));
      }
      setSubrecipes(subrecipeResult.recipes ?? []);
      setReady(true);
      setLoading(false);
    }

    void loadOptions();
    return () => {
      cancelled = true;
    };
  }, [supabase]);

  const lineLimitReached = items.length + components.length >= MAX_RECIPE_LINES;

  function addItem() {
    setItems((current) => [...current, emptyItem()]);
  }

  function removeItem(index: number) {
    setItems((current) => current.filter((_, i) => i !== index));
  }

  function updateItem(index: number, patch: Partial<RecipeItem>) {
    setItems((current) =>
      current.map((item, i) =>
        i === index ? { ...item, ...patch } : item
      )
    );
  }

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!ready || saving) return;
    setError("");

    if (!name.trim()) {
      setError("กรุณากรอกชื่อสูตรอาหาร");
      return;
    }

    const yieldQuantity = parseRecipeQuantity(yieldAmount);
    if (yieldQuantity === null) {
      setError("ปริมาณผลผลิตต้องมากกว่า 0 และใช้ทศนิยมไม่เกิน 3 ตำแหน่ง");
      return;
    }

    const preparedItems = [];
    const rawRows = items.filter((item) => item.ingredient_id || item.quantity_base || item.notes.trim());
    for (const item of rawRows) {
      const quantity = parseRecipeQuantity(item.quantity_base);
      if (!item.ingredient_id || quantity === null) {
        setError("กรุณาเลือกวัตถุดิบและกรอกปริมาณทุกรายการ โดยใช้ทศนิยมไม่เกิน 3 ตำแหน่ง");
        return;
      }
      preparedItems.push({
        ingredient_id: item.ingredient_id,
        quantity_base: quantity,
        notes: item.notes.trim() || null,
        packaging_for: item.packaging_for,
      });
    }

    const ingredientIds = preparedItems.map((item) => item.ingredient_id);

    if (new Set(ingredientIds).size !== ingredientIds.length) {
      setError("ไม่สามารถเลือกวัตถุดิบซ้ำในสูตรเดียวกันได้");
      return;
    }

    const componentResult = prepareRecipeComponents(components);
    if (!componentResult.components) {
      setError(componentResult.error);
      return;
    }

    const lineCount = preparedItems.length + componentResult.components.length;
    if (lineCount < 1 || lineCount > MAX_RECIPE_LINES) {
      setError("สูตรต้องมีวัตถุดิบและสูตรย่อยรวม 1–50 รายการ");
      return;
    }

    setSaving(true);

    const { data, error: rpcError } = await supabase.rpc(
      "save_menu_recipe_with_packaging",
      {
        p_recipe_id: null,
        p_name: name.trim(),
        p_recipe_code: recipeCode.trim() || null,
        p_category: category.trim() || null,
        p_description: description.trim() || null,
        p_yield_servings: yieldQuantity,
        p_yield_unit_code: yieldUnit,
        p_is_active: true,
        p_items: preparedItems,
        p_components: componentResult.components,
      }
    );

    setSaving(false);

    if (rpcError) {
      setError("บันทึกสูตรอาหารไม่สำเร็จ " + describeRecipeError(rpcError));
      return;
    }

    if (!data?.recipe_id) {
      setError(data?.error || "ระบบไม่สามารถบันทึกสูตรอาหารได้");
      return;
    }

    // Emptied at once: this page keeps what was typed, and would save the same recipe again when it is opened next.
    setName("");
    setRecipeCode("");
    setCategory("");
    setDescription("");
    setYieldAmount("1");
    setYieldUnit("serving");
    setItems([emptyItem()]);
    setComponents([]);

    router.push("/recipes");
    router.refresh();
  }

  return (
    <main className="min-h-screen lablarr-workspace p-6">
      <div className="mx-auto max-w-5xl space-y-6">
        <div className="lablarr-page-header flex flex-wrap items-center justify-between gap-3">
          <div>
            <Link
              href="/recipes"
              className="text-sm text-emerald-700 hover:underline"
            >
              ← กลับหน้าสูตรอาหาร
            </Link>
            <h1 className="mt-2 text-2xl font-bold text-emerald-950">
              เพิ่มสูตรอาหาร
            </h1>
            <p className="mt-1 text-sm text-slate-500">
              บันทึกสูตรและวัตถุดิบที่ใช้ในการประกอบอาหาร
            </p>
          </div>
        </div>

        {error && (
          <div role="alert" className="rounded-lg border border-red-200 bg-red-50 p-4 text-sm text-red-700">
            {error}
          </div>
        )}

        <form onSubmit={handleSubmit} className="space-y-6">
          <fieldset disabled={!ready || saving} className="space-y-6">
            <section className="rounded-xl border border-slate-200 bg-white p-6 shadow-sm">
              <h2 className="mb-4 text-lg font-semibold text-slate-800">
                ข้อมูลสูตรอาหาร
              </h2>

              <div className="grid gap-4 md:grid-cols-2">
                <div>
                  <label htmlFor="new-recipe-name" className="mb-1 block text-sm font-medium text-slate-700">
                    ชื่อเมนูอาหาร *
                  </label>
                  <input
                    id="new-recipe-name"
                    value={name}
                    onChange={(e) => setName(e.target.value)}
                    required
                    placeholder="เช่น ข้าวกะเพราไก่"
                    className="w-full rounded-lg border border-slate-300 px-3 py-2"
                  />
                </div>

                <div>
                  <label className="mb-1 block text-sm font-medium text-slate-700">
                    รหัสสูตร
                  </label>
                  <input
                    value={recipeCode}
                    onChange={(e) => setRecipeCode(e.target.value)}
                    placeholder="เช่น RC-001"
                    className="w-full rounded-lg border border-slate-300 px-3 py-2"
                  />
                </div>

                <div>
                  <label className="mb-1 block text-sm font-medium text-slate-700">
                    หมวดหมู่
                  </label>
                  <input
                    value={category}
                    onChange={(e) => setCategory(e.target.value)}
                    placeholder="เช่น อาหารจานเดียว"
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
                  <label className="mb-1 block text-sm font-medium text-slate-700">
                    รายละเอียด
                  </label>
                  <textarea
                    value={description}
                    onChange={(e) => setDescription(e.target.value)}
                    rows={3}
                    placeholder="รายละเอียดหรือวิธีการเตรียมอาหาร"
                    className="w-full rounded-lg border border-slate-300 px-3 py-2"
                  />
                </div>
              </div>
            </section>

            <section className="rounded-xl border border-slate-200 bg-white p-6 shadow-sm">
              <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
                <div>
                  <h2 className="text-lg font-semibold text-slate-800">
                    วัตถุดิบในสูตร
                  </h2>
                  <p className="mt-1 text-sm text-slate-500">
                    ปริมาณที่กรอกต้องเป็นหน่วยฐานของวัตถุดิบ
                  </p>
                </div>

                <button
                  type="button"
                  onClick={addItem}
                  disabled={lineLimitReached || ingredients.length === 0}
                  className="rounded-lg bg-emerald-800 px-4 py-2 text-sm font-medium text-white hover:bg-emerald-900 disabled:opacity-50"
                >
                  + เพิ่มวัตถุดิบ
                </button>
              </div>

              {loading ? (
                <p className="py-8 text-center text-slate-500">
                  กำลังโหลดรายการวัตถุดิบ...
                </p>
              ) : ingredients.length === 0 ? (
                <p className="rounded-lg bg-amber-50 p-4 text-sm text-amber-700">
                  ยังไม่มีวัตถุดิบที่เปิดใช้งาน
                </p>
              ) : (
                <div className="space-y-4">
                  {items.map((item, index) => {
                    const selectedIngredient = ingredients.find(
                      (ingredient) => ingredient.id === item.ingredient_id
                    );

                    return (
                      <div
                        key={index}
                        className="grid gap-3 rounded-lg border border-slate-200 p-4 md:grid-cols-12"
                      >
                        <div className="md:col-span-5">
                          <label className="mb-1 block text-sm font-medium text-slate-700">
                            วัตถุดิบ *
                          </label>
                          <select
                            value={item.ingredient_id}
                            onChange={(e) =>
                              updateItem(index, { ingredient_id: e.target.value, packaging_for: "all" })
                            }
                            className="w-full rounded-lg border border-slate-300 px-3 py-2"
                          >
                            <option value="">เลือกวัตถุดิบ</option>
                            {ingredients.map((ingredient) => (
                              <option
                                key={ingredient.id}
                                value={ingredient.id}
                              >
                                {ingredient.name}
                                {ingredient.item_type === "packaging" && " (บรรจุภัณฑ์)"}
                              </option>
                            ))}
                          </select>
                          {selectedIngredient && (
                            <p className="mt-1 text-xs text-slate-500">
                              หน่วยฐาน: {selectedIngredient.base_unit_code}
                            </p>
                          )}
                        </div>

                        <div className="md:col-span-3">
                          <label className="mb-1 block text-sm font-medium text-slate-700">
                            ปริมาณ *
                          </label>
                          <input
                            type="number"
                            {...RECIPE_QUANTITY_INPUT}
                            value={item.quantity_base}
                            onChange={(e) =>
                              updateItem(index, { quantity_base: e.target.value })
                            }
                            placeholder={
                              selectedIngredient?.base_unit_code === "pcs"
                                ? "เช่น 1 (ชิ้น)"
                                : "เช่น 150 (กรัม/มล.)"
                            }
                            className="w-full rounded-lg border border-slate-300 px-3 py-2"
                          />
                        </div>

                        <div className="md:col-span-3">
                          <label className="mb-1 block text-sm font-medium text-slate-700">
                            หมายเหตุ
                          </label>
                          <input
                            value={item.notes}
                            onChange={(e) =>
                              updateItem(index, { notes: e.target.value })
                            }
                            placeholder="เช่น หั่นเตรียมไว้"
                            className="w-full rounded-lg border border-slate-300 px-3 py-2"
                          />
                        </div>

                        <div className="flex items-end md:col-span-1">
                          <button
                            type="button"
                            onClick={() => removeItem(index)}
                            className="w-full rounded-lg border border-red-200 px-3 py-2 text-sm text-red-600 hover:bg-red-50 disabled:cursor-not-allowed disabled:opacity-40"
                          >
                            ลบ
                          </button>
                        </div>
                        {selectedIngredient?.item_type === "packaging" && (
                          <div className="md:col-span-5">
                            <RecipePackagingField
                              name={selectedIngredient.name}
                              value={item.packaging_for}
                              onChange={(value) => updateItem(index, { packaging_for: value })}
                            />
                          </div>
                        )}
                      </div>
                    );
                  })}
                </div>
              )}
            </section>

            {ready && (
              <RecipeComponentEditor
                rows={components}
                options={subrecipes}
                disabled={lineLimitReached}
                onChange={setComponents}
              />
            )}
          </fieldset>

          <div className="flex flex-wrap justify-end gap-3">
            <Link
              href="/recipes"
              className="rounded-lg border border-slate-300 bg-white px-5 py-2.5 text-sm font-medium text-slate-700 hover:bg-slate-50"
            >
              ยกเลิก
            </Link>

            <button
              type="submit"
              disabled={!ready || saving}
              className="rounded-lg bg-emerald-800 px-6 py-2.5 text-sm font-semibold text-white hover:bg-emerald-900 disabled:cursor-not-allowed disabled:opacity-50"
            >
              {saving ? "กำลังบันทึก..." : "บันทึกสูตรอาหาร"}
            </button>
          </div>
        </form>
      </div>
    </main>
  );
}
