"use client";

import { useEffect, useState, FormEvent } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { createClient } from "@/lib/supabase/client";

type Ingredient = {
  id: string;
  name: string;
  base_unit_code: string;
};

type RecipeItem = {
  ingredient_id: string;
  quantity_base: string;
  notes: string;
};

export default function NewRecipePage() {
  const supabase = createClient();
  const router = useRouter();

  const [ingredients, setIngredients] = useState<Ingredient[]>([]);
  const [items, setItems] = useState<RecipeItem[]>([
    { ingredient_id: "", quantity_base: "", notes: "" },
  ]);

  const [name, setName] = useState("");
  const [recipeCode, setRecipeCode] = useState("");
  const [category, setCategory] = useState("");
  const [description, setDescription] = useState("");
  const [yieldServings, setYieldServings] = useState("1");

  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");

  useEffect(() => {
    async function loadIngredients() {
      setLoading(true);
      setError("");

      const {
        data: { user },
        error: authError,
      } = await supabase.auth.getUser();

      if (authError || !user) {
        setError("กรุณาเข้าสู่ระบบก่อนใช้งาน");
        setLoading(false);
        return;
      }

      const { data: membership, error: membershipError } = await supabase
        .from("organization_members")
        .select("organization_id")
        .eq("user_id", user.id)
        .limit(1)
        .maybeSingle();

      if (membershipError || !membership) {
        setError("ไม่พบข้อมูลร้านค้าของผู้ใช้งาน");
        setLoading(false);
        return;
      }

      const { data, error: ingredientError } = await supabase
        .from("ingredients")
        .select("id, name, base_unit_code")
        .eq("organization_id", membership.organization_id)
        .eq("is_active", true)
        .order("name");

      if (ingredientError) {
        setError("ไม่สามารถโหลดรายการวัตถุดิบได้: " + ingredientError.message);
        setLoading(false);
        return;
      }

      setIngredients(data ?? []);
      setLoading(false);
    }

    loadIngredients();
  }, [supabase]);

  function addItem() {
    setItems((current) => [
      ...current,
      { ingredient_id: "", quantity_base: "", notes: "" },
    ]);
  }

  function removeItem(index: number) {
    setItems((current) => current.filter((_, i) => i !== index));
  }

  function updateItem(
    index: number,
    field: keyof RecipeItem,
    value: string
  ) {
    setItems((current) =>
      current.map((item, i) =>
        i === index ? { ...item, [field]: value } : item
      )
    );
  }

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError("");

    if (!name.trim()) {
      setError("กรุณากรอกชื่อสูตรอาหาร");
      return;
    }

    const servings = Number(yieldServings);

    if (!Number.isFinite(servings) || servings <= 0) {
      setError("จำนวนเสิร์ฟต้องมากกว่า 0");
      return;
    }

    if (items.length === 0) {
      setError("กรุณาเพิ่มวัตถุดิบอย่างน้อย 1 รายการ");
      return;
    }

    const preparedItems = items.map((item) => ({
      ingredient_id: item.ingredient_id,
      quantity_base: Number(item.quantity_base),
      notes: item.notes.trim() || null,
    }));

    if (
      preparedItems.some(
        (item) =>
          !item.ingredient_id ||
          !Number.isFinite(item.quantity_base) ||
          item.quantity_base <= 0
      )
    ) {
      setError("กรุณาเลือกวัตถุดิบและกรอกปริมาณให้ถูกต้องทุกรายการ");
      return;
    }

    const ingredientIds = preparedItems.map((item) => item.ingredient_id);

    if (new Set(ingredientIds).size !== ingredientIds.length) {
      setError("ไม่สามารถเลือกวัตถุดิบซ้ำในสูตรเดียวกันได้");
      return;
    }

    setSaving(true);

    const { data, error: rpcError } = await supabase.rpc(
      "create_menu_recipe",
      {
        p_name: name.trim(),
        p_recipe_code: recipeCode.trim() || null,
        p_category: category.trim() || null,
        p_description: description.trim() || null,
        p_yield_servings: servings,
        p_items: preparedItems,
      }
    );

    setSaving(false);

    if (rpcError) {
      setError("บันทึกสูตรอาหารไม่สำเร็จ: " + rpcError.message);
      return;
    }

    if (!data || data.error) {
      setError(data?.error || "ระบบไม่สามารถบันทึกสูตรอาหารได้");
      return;
    }

    router.push("/recipes");
    router.refresh();
  }

  return (
    <main className="min-h-screen bg-slate-50 p-6">
      <div className="mx-auto max-w-5xl space-y-6">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <Link
              href="/recipes"
              className="text-sm text-blue-600 hover:underline"
            >
              ← กลับหน้าสูตรอาหาร
            </Link>
            <h1 className="mt-2 text-2xl font-bold text-slate-900">
              เพิ่มสูตรอาหาร
            </h1>
            <p className="mt-1 text-sm text-slate-500">
              บันทึกสูตรและวัตถุดิบที่ใช้ในการประกอบอาหาร
            </p>
          </div>
        </div>

        {error && (
          <div className="rounded-lg border border-red-200 bg-red-50 p-4 text-sm text-red-700">
            {error}
          </div>
        )}

        <form onSubmit={handleSubmit} className="space-y-6">
          <section className="rounded-xl border border-slate-200 bg-white p-6 shadow-sm">
            <h2 className="mb-4 text-lg font-semibold text-slate-800">
              ข้อมูลสูตรอาหาร
            </h2>

            <div className="grid gap-4 md:grid-cols-2">
              <div>
                <label className="mb-1 block text-sm font-medium text-slate-700">
                  ชื่อเมนูอาหาร *
                </label>
                <input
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

              <div>
                <label className="mb-1 block text-sm font-medium text-slate-700">
                  จำนวนเสิร์ฟ *
                </label>
                <input
                  type="number"
                  min="0.001"
                  step="any"
                  value={yieldServings}
                  onChange={(e) => setYieldServings(e.target.value)}
                  required
                  className="w-full rounded-lg border border-slate-300 px-3 py-2"
                />
              </div>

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
                className="rounded-lg bg-blue-600 px-4 py-2 text-sm font-medium text-white hover:bg-blue-700"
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
                ยังไม่มีวัตถุดิบที่ใช้งานได้ กรุณาเพิ่มวัตถุดิบก่อนสร้างสูตรอาหาร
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
                            updateItem(index, "ingredient_id", e.target.value)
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
                          min="0.000001"
                          step="any"
                          value={item.quantity_base}
                          onChange={(e) =>
                            updateItem(index, "quantity_base", e.target.value)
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
                            updateItem(index, "notes", e.target.value)
                          }
                          placeholder="เช่น หั่นเตรียมไว้"
                          className="w-full rounded-lg border border-slate-300 px-3 py-2"
                        />
                      </div>

                      <div className="flex items-end md:col-span-1">
                        <button
                          type="button"
                          onClick={() => removeItem(index)}
                          disabled={items.length === 1}
                          className="w-full rounded-lg border border-red-200 px-3 py-2 text-sm text-red-600 hover:bg-red-50 disabled:cursor-not-allowed disabled:opacity-40"
                        >
                          ลบ
                        </button>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </section>

          <div className="flex flex-wrap justify-end gap-3">
            <Link
              href="/recipes"
              className="rounded-lg border border-slate-300 bg-white px-5 py-2.5 text-sm font-medium text-slate-700 hover:bg-slate-50"
            >
              ยกเลิก
            </Link>

            <button
              type="submit"
              disabled={saving || loading || ingredients.length === 0}
              className="rounded-lg bg-blue-600 px-6 py-2.5 text-sm font-semibold text-white hover:bg-blue-700 disabled:cursor-not-allowed disabled:opacity-50"
            >
              {saving ? "กำลังบันทึก..." : "บันทึกสูตรอาหาร"}
            </button>
          </div>
        </form>
      </div>
    </main>
  );
}