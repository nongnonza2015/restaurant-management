"use client";

import { useCallback, useEffect, useState, type ReactNode } from "react";
import Link from "next/link";
import { MenusChangedContext } from "@/components/menu-set-card";
import { RECIPE_UNIT_LABELS, type RecipeUnit } from "@/lib/recipe-units";
import { confirmAndDelete } from "@/lib/delete-item";
import { createClient } from "@/lib/supabase/client";

type Recipe = {
  id: string;
  name: string;
  recipe_code: string | null;
  category: string | null;
  description: string | null;
  yield_servings: number;
  yield_unit_code: RecipeUnit;
  is_active: boolean;
  created_at: string;
  item_count: number;
};

/** `offer` is shown above the list to a shop that can still add the ready-made menus. */
export function RecipeList({ offer }: { offer: ReactNode }) {
  const supabase = createClient();

  const [recipes, setRecipes] = useState<Recipe[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [search, setSearch] = useState("");
  const [organizationId, setOrganizationId] = useState("");
  const [canEdit, setCanEdit] = useState(false);
  const [deletingId, setDeletingId] = useState("");
  const [deleteError, setDeleteError] = useState("");
  const [message, setMessage] = useState("");

  const loadRecipes = useCallback(async (orgId: string) => {
    setLoading(true);
    setError("");

    try {
      const [recipeResult, itemResult, componentResult] = await Promise.all([
        supabase
          .from("menu_recipes")
          .select(
            "id, name, recipe_code, category, description, yield_servings, yield_unit_code, is_active, created_at"
          )
          .eq("organization_id", orgId)
          .order("name"),

        supabase
          .from("menu_recipe_items")
          .select("recipe_id")
          .eq("organization_id", orgId),

        supabase
          .from("menu_recipe_components")
          .select("recipe_id")
          .eq("organization_id", orgId),
      ]);

      if (recipeResult.error) {
        if (recipeResult.error.code === "42703") {
          throw new Error("กรุณารันไฟล์ 202612080009_subrecipes.sql ใน Supabase ก่อนใช้งานสูตรอาหาร");
        }
        throw new Error(recipeResult.error.message);
      }

      if (itemResult.error) {
        throw new Error(itemResult.error.message);
      }

      if (componentResult.error) {
        throw new Error(componentResult.error.message);
      }

      const itemCounts = new Map<string, number>();

      for (const item of [...(itemResult.data ?? []), ...(componentResult.data ?? [])]) {
        itemCounts.set(
          item.recipe_id,
          (itemCounts.get(item.recipe_id) ?? 0) + 1
        );
      }

      const rows: Recipe[] = (recipeResult.data ?? []).map((recipe) => ({
        ...recipe,
        yield_servings: Number(recipe.yield_servings),
        item_count: itemCounts.get(recipe.id) ?? 0,
      }));

      setRecipes(rows);
    } catch (err) {
      setError(
        err instanceof Error
          ? err.message
          : "ไม่สามารถโหลดข้อมูลสูตรอาหารได้"
      );
    } finally {
      setLoading(false);
    }
  }, [supabase]);

  useEffect(() => {
    let cancelled = false;

    async function initialize() {
      setLoading(true);
      setError("");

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

      const { data: member, error: memberError } = await supabase
        .from("organization_members")
        .select("organization_id, role")
        .eq("user_id", user.id)
        .limit(1)
        .maybeSingle();

      if (cancelled) return;

      if (memberError || !member) {
        setError(memberError?.message ?? "ไม่พบข้อมูลร้านอาหาร");
        setLoading(false);
        return;
      }

      setOrganizationId(member.organization_id);
      setCanEdit(member.role === "owner" || member.role === "manager");
      await loadRecipes(member.organization_id);
    }

    void initialize();

    return () => {
      cancelled = true;
    };
  }, [supabase, loadRecipes]);

  async function handleDelete(recipe: Recipe) {
    if (!canEdit || !organizationId || deletingId) return;

    setDeleteError("");
    setMessage("");
    setDeletingId(recipe.id);
    const result = await confirmAndDelete(supabase, organizationId, "recipe", recipe);
    setDeletingId("");
    if (!result) return;

    if (result.error) {
      setDeleteError(result.error);
    } else {
      setRecipes((previous) => previous.filter((item) => item.id !== recipe.id));
      setMessage(`ลบสูตร "${recipe.name}" แล้ว`);
    }
    window.scrollTo({ top: 0, behavior: "smooth" }); // the message is at the top of a long list
  }

  const filteredRecipes = recipes.filter((recipe) => {
    const keyword = search.trim().toLowerCase();

    if (!keyword) return true;

    return (
      recipe.name.toLowerCase().includes(keyword) ||
      (recipe.recipe_code ?? "").toLowerCase().includes(keyword) ||
      (recipe.category ?? "").toLowerCase().includes(keyword)
    );
  });

  const activeCount = recipes.filter((recipe) => recipe.is_active).length;
  const inactiveCount = recipes.length - activeCount;

  return (
    <main className="min-h-screen lablarr-workspace p-4 md:p-8">
      <div className="mx-auto max-w-7xl space-y-6">
        <header className="lablarr-page-header flex flex-col justify-between gap-4 sm:flex-row sm:items-center">
          <div>
            <h1 className="text-2xl font-bold text-emerald-950">
              สูตรอาหาร (Recipes)
            </h1>
            <p className="mt-1 text-sm text-slate-500">
              จัดการสูตรอาหารและรายการวัตถุดิบสำหรับคำนวณต้นทุน
            </p>
          </div>

          <Link
            href="/recipes/new"
            className="inline-flex items-center justify-center rounded-lg bg-emerald-800 px-5 py-3 text-sm font-semibold text-white hover:bg-emerald-900"
          >
            + สร้างสูตรอาหาร
          </Link>
        </header>

        {error && (
          <div className="rounded-lg border border-red-200 bg-red-50 p-4 text-sm text-red-700">
            {error}
            {organizationId && (
              <button
                type="button"
                onClick={() => void loadRecipes(organizationId)}
                className="ml-3 font-semibold underline"
              >
                ลองอีกครั้ง
              </button>
            )}
          </div>
        )}

        {deleteError && (
          <div role="alert" className="rounded-lg border border-red-200 bg-red-50 p-4 text-sm text-red-700">
            {deleteError} (ปิดใช้งานได้ที่ &quot;แก้ไขสูตร&quot;)
          </div>
        )}

        {message && (
          <div role="status" className="rounded-lg border border-green-200 bg-green-50 p-4 text-sm text-green-800">
            {message}
          </div>
        )}

        <MenusChangedContext value={() => void loadRecipes(organizationId)}>{offer}</MenusChangedContext>

        <section className="grid grid-cols-1 gap-4 sm:grid-cols-3">
          <div className="rounded-xl border border-slate-200 bg-white p-5 shadow-sm">
            <p className="text-sm text-slate-500">สูตรอาหารทั้งหมด</p>
            <p className="mt-2 text-3xl font-bold text-slate-900">
              {recipes.length}
            </p>
          </div>

          <div className="rounded-xl border border-slate-200 bg-white p-5 shadow-sm">
            <p className="text-sm text-slate-500">สูตรที่เปิดใช้งาน</p>
            <p className="mt-2 text-3xl font-bold text-green-600">
              {activeCount}
            </p>
          </div>

          <div className="rounded-xl border border-slate-200 bg-white p-5 shadow-sm">
            <p className="text-sm text-slate-500">สูตรที่ปิดใช้งาน</p>
            <p className="mt-2 text-3xl font-bold text-slate-500">
              {inactiveCount}
            </p>
          </div>
        </section>

        <section className="rounded-xl border border-slate-200 bg-white p-5 shadow-sm">
          <div className="mb-5 flex flex-col justify-between gap-3 sm:flex-row sm:items-center">
            <div>
              <h2 className="text-lg font-semibold text-slate-900">
                รายการสูตรอาหาร
              </h2>
              <p className="mt-1 text-sm text-slate-500">
                แสดงสูตรอาหารของร้านที่เข้าสู่ระบบ
              </p>
            </div>

            <input
              type="text"
              value={search}
              onChange={(event) => setSearch(event.target.value)}
              placeholder="ค้นหาชื่อสูตร / รหัส / หมวดหมู่"
              className="w-full rounded-lg border border-slate-300 px-4 py-2 text-sm outline-none focus:border-emerald-600 sm:max-w-sm"
            />
          </div>

          {loading ? (
            <div className="py-12 text-center text-sm text-slate-500">
              กำลังโหลดข้อมูลสูตรอาหาร...
            </div>
          ) : filteredRecipes.length === 0 ? (
            <div className="rounded-lg border border-dashed border-slate-300 px-4 py-12 text-center">
              <p className="font-medium text-slate-700">
                {recipes.length === 0
                  ? "ยังไม่มีสูตรอาหารในระบบ"
                  : "ไม่พบสูตรอาหารที่ค้นหา"}
              </p>
              <p className="mt-2 text-sm text-slate-500">
                {recipes.length === 0
                  ? "เริ่มต้นด้วยการสร้างสูตรอาหารรายการแรก"
                  : "ลองเปลี่ยนคำค้นหา"}
              </p>
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full min-w-[700px] text-left text-sm">
                <thead>
                  <tr className="border-b border-slate-200 bg-slate-50 text-slate-500">
                    <th className="px-4 py-3 font-medium">ชื่อสูตรอาหาร</th>
                    <th className="px-4 py-3 font-medium">รหัสสูตร</th>
                    <th className="px-4 py-3 font-medium">หมวดหมู่</th>
                    <th className="px-4 py-3 text-center font-medium">
                      ส่วนประกอบ
                    </th>
                    <th className="px-4 py-3 text-center font-medium">
                      ผลิตได้
                    </th>
                    <th className="px-4 py-3 text-center font-medium">
                      สถานะ
                    </th>
                  </tr>
                </thead>

                <tbody>
                  {filteredRecipes.map((recipe) => (
                    <tr
                      key={recipe.id}
                      className="border-b border-slate-100 hover:bg-slate-50"
                    >
                      <td className="px-4 py-4">
                        <Link
                          href={`/recipes/${recipe.id}`}
                          className="font-semibold text-emerald-800 underline hover:text-emerald-950"
                        >
                          {recipe.name}
                        </Link>
                        {canEdit && (
                          <div className="mt-1 flex items-center gap-4 text-xs font-medium">
                            <Link
                              href={`/recipes/${recipe.id}/edit`}
                              aria-label={`แก้ไขสูตร ${recipe.name}`}
                              className="py-1 text-emerald-800 underline hover:text-emerald-950"
                            >
                              แก้ไขสูตร
                            </Link>
                            <button
                              type="button"
                              onClick={() => handleDelete(recipe)}
                              disabled={deletingId !== ""}
                              aria-label={`ลบสูตร ${recipe.name}`}
                              className="py-1 text-red-700 underline hover:text-red-900 disabled:opacity-50"
                            >
                              ลบสูตร
                            </button>
                          </div>
                        )}
                        {recipe.description && (
                          <p className="mt-1 max-w-xs truncate text-xs text-slate-500">
                            {recipe.description}
                          </p>
                        )}
                      </td>

                      <td className="px-4 py-4 text-slate-600">
                        {recipe.recipe_code || "-"}
                      </td>

                      <td className="px-4 py-4 text-slate-600">
                        {recipe.category || "-"}
                      </td>

                      <td className="px-4 py-4 text-center text-slate-700">
                        {recipe.item_count} รายการ
                      </td>

                      <td className="px-4 py-4 text-center text-slate-700">
                        {recipe.yield_servings} {RECIPE_UNIT_LABELS[recipe.yield_unit_code]}
                      </td>

                      <td className="px-4 py-4 text-center">
                        <span
                          className={
                            "inline-block rounded-full px-3 py-1 text-xs font-medium " +
                            (recipe.is_active
                              ? "bg-green-100 text-green-700"
                              : "bg-slate-100 text-slate-600")
                          }
                        >
                          {recipe.is_active ? "เปิดใช้งาน" : "ปิดใช้งาน"}
                        </span>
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
