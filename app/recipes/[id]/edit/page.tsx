"use client";

import { Suspense, useEffect, useMemo, useState } from "react";
import type { FormEvent } from "react";
import Link from "next/link";
import { useParams, useRouter } from "next/navigation";
import { createClient } from "@/lib/supabase/client";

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
});

const ERROR_HINTS: Array<[RegExp, string]> = [
  [/Permission denied/i, "บัญชีนี้ไม่มีสิทธิ์แก้ไขสูตร (ต้องเป็น owner หรือ manager)"],
  [/only once/i, "เลือกวัตถุดิบซ้ำในสูตรเดียวกันไม่ได้"],
  [/1 to 50/i, "สูตรต้องมีวัตถุดิบ 1–50 รายการ"],
  [/menu_recipes_code_unique|recipe_code/i, "รหัสสูตรนี้ถูกใช้แล้ว"],
  [/function .* does not exist|Could not find the function/i, "ยังไม่ได้ติดตั้งคำสั่งแก้ไขสูตร (ต้องรันไฟล์ 202612080007_update_menu_recipe.sql)"],
];

function describeError(message: string) {
  const match = ERROR_HINTS.find(([pattern]) => pattern.test(message));
  return match ? `${match[1]} (รายละเอียด: ${message})` : message;
}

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

  const [name, setName] = useState("");
  const [recipeCode, setRecipeCode] = useState("");
  const [category, setCategory] = useState("");
  const [description, setDescription] = useState("");
  const [yieldServings, setYieldServings] = useState("1");
  const [isActive, setIsActive] = useState(true);

  const [canEdit, setCanEdit] = useState(false);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");

  useEffect(() => {
    async function load() {
      const {
        data: { user },
      } = await supabase.auth.getUser();

      if (!user) {
        router.replace("/auth/login");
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

      setCanEdit(membership.role === "owner" || membership.role === "manager");
      const orgId = membership.organization_id;

      const [recipeResult, itemResult, ingredientResult] = await Promise.all([
        supabase
          .from("menu_recipes")
          .select("id, name, recipe_code, category, description, yield_servings, is_active")
          .eq("id", recipeId)
          .eq("organization_id", orgId)
          .maybeSingle(),
        supabase
          .from("menu_recipe_items")
          .select("ingredient_id, quantity_base, notes, prep_yield_percentage_override")
          .eq("organization_id", orgId)
          .eq("recipe_id", recipeId),
        supabase
          .from("ingredients")
          .select("id, name, base_unit_code, item_type, prep_yield_percentage, is_active")
          .eq("organization_id", orgId)
          .order("name"),
      ]);

      if (recipeResult.error || !recipeResult.data) {
        setError(recipeResult.error?.message ?? "ไม่พบสูตรอาหารนี้");
        setLoading(false);
        return;
      }

      const recipe = recipeResult.data;
      setName(recipe.name);
      setRecipeCode(recipe.recipe_code ?? "");
      setCategory(recipe.category ?? "");
      setDescription(recipe.description ?? "");
      setYieldServings(String(recipe.yield_servings));
      setIsActive(recipe.is_active);

      setIngredients((ingredientResult.data ?? []) as Ingredient[]);

      const rows = (itemResult.data ?? []).map((item) => ({
        key: newKey(),
        ingredient_id: item.ingredient_id as string,
        quantity_base: String(item.quantity_base),
        notes: (item.notes as string | null) ?? "",
        prep_yield_override:
          item.prep_yield_percentage_override === null ? "" : String(item.prep_yield_percentage_override),
      }));
      setItems(rows.length > 0 ? rows : [emptyRow()]);

      setLoading(false);
    }

    if (recipeId) load();
  }, [recipeId, supabase, router]);

  function updateItem(key: string, patch: Partial<ItemRow>) {
    setItems((current) => current.map((row) => (row.key === key ? { ...row, ...patch } : row)));
  }

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError("");

    if (!name.trim()) {
      setError("กรุณากรอกชื่อเมนู");
      return;
    }

    const servings = Number(yieldServings);
    if (!Number.isFinite(servings) || servings <= 0) {
      setError("จำนวนที่ต่อสูตรต้องมากกว่า 0");
      return;
    }

    const payload = [];
    for (let index = 0; index < items.length; index++) {
      const row = items[index];
      const quantity = Number(row.quantity_base);

      if (!row.ingredient_id || !Number.isFinite(quantity) || quantity <= 0) {
        setError(`กรุณาเลือกวัตถุดิบและกรอกปริมาณรายการที่ ${index + 1} ให้ถูกต้อง`);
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
      });
    }

    const ids = payload.map((item) => item.ingredient_id);
    if (new Set(ids).size !== ids.length) {
      setError("เลือกวัตถุดิบซ้ำในสูตรเดียวกันไม่ได้ — รวมเป็นรายการเดียว");
      return;
    }

    setSaving(true);

    const { error: rpcError } = await supabase.rpc("update_menu_recipe", {
      p_recipe_id: recipeId,
      p_name: name.trim(),
      p_recipe_code: recipeCode.trim() || null,
      p_category: category.trim() || null,
      p_description: description.trim() || null,
      p_yield_servings: servings,
      p_is_active: isActive,
      p_items: payload,
    });

    setSaving(false);

    if (rpcError) {
      setError("บันทึกไม่สำเร็จ: " + describeError(rpcError.message));
      return;
    }

    router.push(`/recipes/${recipeId}`);
  }

  if (loading) {
    return (
      <main className="min-h-screen bg-slate-50 p-6">
        <div className="mx-auto max-w-5xl rounded-xl bg-white p-8 text-center">กำลังโหลด...</div>
      </main>
    );
  }

  const usedIds = new Set(items.map((row) => row.ingredient_id));

  return (
    <main className="min-h-screen bg-slate-50 p-4 sm:p-6">
      <div className="mx-auto max-w-5xl space-y-6">
        <div>
          <Link href={`/recipes/${recipeId}`} className="text-sm text-blue-600 hover:underline">
            ← กลับหน้ารายละเอียดสูตร
          </Link>
          <h1 className="mt-2 text-2xl font-bold text-slate-900">แก้ไขสูตร: {name || "-"}</h1>
        </div>

        {!canEdit && (
          <div className="rounded-lg border border-amber-200 bg-amber-50 p-4 text-sm text-amber-800">
            บัญชีนี้ดูได้อย่างเดียว การแก้ไขสูตรต้องเป็น owner หรือ manager
          </div>
        )}

        {error && <div className="rounded-lg border border-red-200 bg-red-50 p-4 text-sm text-red-700">{error}</div>}

        <form onSubmit={handleSubmit} className="space-y-6">
          <fieldset disabled={!canEdit || saving} className="space-y-6">
            {/* HEADER */}
            <section className="rounded-xl border border-slate-200 bg-white p-6 shadow-sm">
              <h2 className="mb-4 text-lg font-semibold text-slate-800">ข้อมูลสูตร</h2>

              <div className="grid gap-4 md:grid-cols-2">
                <div>
                  <label className="mb-1 block text-sm font-medium text-slate-700">ชื่อเมนู *</label>
                  <input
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

                <div>
                  <label className="mb-1 block text-sm font-medium text-slate-700">สูตรนี้ทำได้กี่ที่ *</label>
                  <input
                    type="number"
                    min="0.001"
                    step="any"
                    value={yieldServings}
                    onChange={(e) => setYieldServings(e.target.value)}
                    required
                    className="w-full rounded-lg border border-slate-300 px-3 py-2"
                  />
                  <p className="mt-1 text-xs text-slate-500">
                    ปริมาณวัตถุดิบด้านล่างคือของทั้งสูตร เช่น ทำแกง 1 หม้อได้ 10 ที่ ให้ใส่ 10
                  </p>
                </div>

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
                  เปิดใช้งานเมนูนี้ (ปิดแล้วจะไม่แสดงในหน้าบันทึกการผลิต)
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
                  disabled={items.length >= 50}
                  className="rounded-lg bg-blue-600 px-4 py-2 text-sm font-medium text-white hover:bg-blue-700 disabled:opacity-50"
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
                          onChange={(e) => updateItem(row.key, { ingredient_id: e.target.value })}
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
                          min="0.001"
                          step="any"
                          value={row.quantity_base}
                          onChange={(e) => updateItem(row.key, { quantity_base: e.target.value })}
                          placeholder={ingredient?.base_unit_code === "pcs" ? "เช่น 1" : "เช่น 150"}
                          className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
                        />
                      </div>

                      <div className="md:col-span-2">
                        <label className="mb-1 block text-xs font-medium text-slate-600">Yield % เฉพาะสูตรนี้</label>
                        <input
                          type="number"
                          min="0.01"
                          max="100"
                          step="0.01"
                          disabled={isPackaging}
                          value={isPackaging ? "" : row.prep_yield_override}
                          onChange={(e) => updateItem(row.key, { prep_yield_override: e.target.value })}
                          placeholder={
                            isPackaging ? "-" : `ค่าตั้งต้น ${Number(ingredient?.prep_yield_percentage ?? 100)}`
                          }
                          className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm disabled:bg-slate-100"
                        />
                      </div>

                      <div className="md:col-span-3">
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
                          disabled={items.length === 1}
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
          </fieldset>

          <div className="flex flex-wrap justify-end gap-3">
            <Link
              href={`/recipes/${recipeId}`}
              className="rounded-lg border border-slate-300 bg-white px-5 py-2.5 text-sm font-medium text-slate-700 hover:bg-slate-50"
            >
              ยกเลิก
            </Link>
            <button
              type="submit"
              disabled={!canEdit || saving}
              className="rounded-lg bg-blue-600 px-6 py-2.5 text-sm font-semibold text-white hover:bg-blue-700 disabled:opacity-50"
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
        <main className="min-h-screen bg-slate-50 p-6">
          <div className="mx-auto max-w-5xl rounded-xl bg-white p-8 text-center">กำลังโหลด...</div>
        </main>
      }
    >
      <EditRecipeContent />
    </Suspense>
  );
}
