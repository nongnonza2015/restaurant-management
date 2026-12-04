"use client";

import { Suspense, useEffect, useState } from "react";
import Link from "next/link";
import { useParams } from "next/navigation";
import { createClient } from "@/lib/supabase/client";

type Recipe = {
  id: string;
  name: string;
  recipe_code: string | null;
  category: string | null;
  description: string | null;
  yield_servings: number;
  is_active: boolean;
  created_at: string;
};

type RecipeItem = {
  id: string;
  ingredient_id: string;
  quantity_base: number;
  base_unit_code: string;
  notes: string | null;
  ingredient: {
    name: string;
  } | null;
};

function RecipeDetailContent() {
  const supabase = createClient();
  const params = useParams<{ id: string }>();
  const recipeId = params.id;

  const [recipe, setRecipe] = useState<Recipe | null>(null);
  const [items, setItems] = useState<RecipeItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");

  useEffect(() => {
    async function loadRecipe() {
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

      const { data: membership, error: membershipError } =
        await supabase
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

      const orgId = membership.organization_id;

      const { data: recipeData, error: recipeError } =
        await supabase
          .from("menu_recipes")
          .select(
            "id, name, recipe_code, category, description, yield_servings, is_active, created_at"
          )
          .eq("id", recipeId)
          .eq("organization_id", orgId)
          .maybeSingle();

      if (recipeError || !recipeData) {
        setError(
          recipeError?.message || "ไม่พบสูตรอาหารนี้ หรือไม่มีสิทธิ์เข้าถึง"
        );
        setLoading(false);
        return;
      }

      const { data: itemData, error: itemError } = await supabase
        .from("menu_recipe_items")
        .select(
          "id, ingredient_id, quantity_base, base_unit_code, notes, ingredients(name)"
        )
        .eq("organization_id", orgId)
        .eq("recipe_id", recipeId);

      if (itemError) {
        setError("ไม่สามารถโหลดรายการวัตถุดิบได้: " + itemError.message);
        setLoading(false);
        return;
      }

      setRecipe(recipeData as Recipe);
      setItems(
        (itemData ?? []).map((item: any) => ({
          id: item.id,
          ingredient_id: item.ingredient_id,
          quantity_base: item.quantity_base,
          base_unit_code: item.base_unit_code,
          notes: item.notes,
          ingredient: Array.isArray(item.ingredients)
            ? item.ingredients[0] ?? null
            : item.ingredients ?? null,
        }))
      );

      setLoading(false);
    }

    if (recipeId) {
      loadRecipe();
    }
  }, [recipeId, supabase]);

  if (loading) {
    return (
      <main className="min-h-screen bg-slate-50 p-6">
        <div className="mx-auto max-w-5xl rounded-xl bg-white p-8 text-center">
          กำลังโหลดรายละเอียดสูตรอาหาร...
        </div>
      </main>
    );
  }

  if (error || !recipe) {
    return (
      <main className="min-h-screen bg-slate-50 p-6">
        <div className="mx-auto max-w-5xl space-y-4">
          <Link href="/recipes" className="text-blue-600 hover:underline">
            ← กลับหน้าสูตรอาหาร
          </Link>
          <div className="rounded-lg border border-red-200 bg-red-50 p-4 text-red-700">
            {error || "ไม่พบสูตรอาหาร"}
          </div>
        </div>
      </main>
    );
  }

  return (
    <main className="min-h-screen bg-slate-50 p-6">
      <div className="mx-auto max-w-5xl space-y-6">
        <div>
          <Link
            href="/recipes"
            className="text-sm text-blue-600 hover:underline"
          >
            ← กลับหน้าสูตรอาหาร
          </Link>

          <div className="mt-3 flex flex-wrap items-start justify-between gap-3">
            <div>
              <h1 className="text-2xl font-bold text-slate-900">
                {recipe.name}
              </h1>
              <p className="mt-1 text-sm text-slate-500">
                รหัสสูตร: {recipe.recipe_code || "-"}
              </p>
            </div>

            <span
              className={`rounded-full px-3 py-1 text-sm font-medium ${
                recipe.is_active
                  ? "bg-green-100 text-green-700"
                  : "bg-slate-100 text-slate-600"
              }`}
            >
              {recipe.is_active ? "เปิดใช้งาน" : "ปิดใช้งาน"}
            </span>
          </div>
        </div>

        <section className="grid gap-4 md:grid-cols-3">
          <div className="rounded-xl border bg-white p-5">
            <p className="text-sm text-slate-500">หมวดหมู่</p>
            <p className="mt-2 font-semibold text-slate-900">
              {recipe.category || "-"}
            </p>
          </div>

          <div className="rounded-xl border bg-white p-5">
            <p className="text-sm text-slate-500">จำนวนเสิร์ฟ</p>
            <p className="mt-2 font-semibold text-slate-900">
              {recipe.yield_servings}
            </p>
          </div>

          <div className="rounded-xl border bg-white p-5">
            <p className="text-sm text-slate-500">จำนวนวัตถุดิบ</p>
            <p className="mt-2 font-semibold text-slate-900">
              {items.length} รายการ
            </p>
          </div>
        </section>

        <section className="rounded-xl border bg-white p-6">
          <h2 className="text-lg font-semibold text-slate-900">
            รายละเอียดสูตร
          </h2>
          <p className="mt-3 whitespace-pre-wrap text-sm text-slate-600">
            {recipe.description || "ไม่มีรายละเอียดเพิ่มเติม"}
          </p>
        </section>

        <section className="overflow-hidden rounded-xl border bg-white">
          <div className="border-b p-5">
            <h2 className="text-lg font-semibold text-slate-900">
              รายการวัตถุดิบ
            </h2>
          </div>

          {items.length === 0 ? (
            <p className="p-6 text-center text-slate-500">
              ยังไม่มีรายการวัตถุดิบในสูตรนี้
            </p>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <thead className="bg-slate-50 text-left text-slate-600">
                  <tr>
                    <th className="px-5 py-3">วัตถุดิบ</th>
                    <th className="px-5 py-3 text-right">ปริมาณ</th>
                    <th className="px-5 py-3">หน่วยฐาน</th>
                    <th className="px-5 py-3">หมายเหตุ</th>
                  </tr>
                </thead>
                <tbody className="divide-y">
                  {items.map((item) => (
                    <tr key={item.id}>
                      <td className="px-5 py-4 font-medium text-slate-900">
                        {item.ingredient?.name || "ไม่พบชื่อวัตถุดิบ"}
                      </td>
                      <td className="px-5 py-4 text-right tabular-nums">
                        {Number(item.quantity_base).toLocaleString("th-TH")}
                      </td>
                      <td className="px-5 py-4">
                        {item.base_unit_code}
                      </td>
                      <td className="px-5 py-4 text-slate-500">
                        {item.notes || "-"}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </section>

        <div className="flex justify-end">
          <Link
            href="/recipes"
            className="rounded-lg border bg-white px-5 py-2.5 text-sm font-medium text-slate-700 hover:bg-slate-50"
          >
            กลับหน้ารายการสูตรอาหาร
          </Link>
        </div>
      </div>
    </main>
  );
}
export default function RecipeDetailPage() {
  return (
    <Suspense
      fallback={
        <main className="min-h-screen bg-slate-50 p-6">
          <div className="mx-auto max-w-5xl rounded-xl bg-white p-8 text-center">
            กำลังโหลดรายละเอียดสูตรอาหาร...
          </div>
        </main>
      }
    >
      <RecipeDetailContent />
    </Suspense>
  );
}