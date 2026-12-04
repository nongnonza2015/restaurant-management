"use client";

import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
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
  item_count: number;
};

export default function RecipesPage() {
  const supabase = createClient();

  const [recipes, setRecipes] = useState<Recipe[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [search, setSearch] = useState("");
  const [organizationId, setOrganizationId] = useState("");

  const loadRecipes = useCallback(async (orgId: string) => {
    setLoading(true);
    setError("");

    try {
      const [recipeResult, itemResult] = await Promise.all([
        supabase
          .from("menu_recipes")
          .select(
            "id, name, recipe_code, category, description, yield_servings, is_active, created_at"
          )
          .eq("organization_id", orgId)
          .order("name"),

        supabase
          .from("menu_recipe_items")
          .select("recipe_id")
          .eq("organization_id", orgId),
      ]);

      if (recipeResult.error) {
        throw new Error(recipeResult.error.message);
      }

      if (itemResult.error) {
        throw new Error(itemResult.error.message);
      }

      const itemCounts = new Map<string, number>();

      for (const item of itemResult.data ?? []) {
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
          : "เนเธกเนเธชเธฒเธกเธฒเธฃเธ–เนเธซเธฅเธ”เธเนเธญเธกเธนเธฅเธชเธนเธ•เธฃเธญเธฒเธซเธฒเธฃเนเธ”เน"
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
        setError("เธเธฃเธธเธ“เธฒเน€เธเนเธฒเธชเธนเนเธฃเธฐเธเธเธเนเธญเธเนเธเนเธเธฒเธ");
        setLoading(false);
        return;
      }

      const { data: member, error: memberError } = await supabase
        .from("organization_members")
        .select("organization_id")
        .eq("user_id", user.id)
        .limit(1)
        .maybeSingle();

      if (cancelled) return;

      if (memberError || !member) {
        setError(memberError?.message ?? "เนเธกเนเธเธเธเนเธญเธกเธนเธฅเธฃเนเธฒเธเธญเธฒเธซเธฒเธฃ");
        setLoading(false);
        return;
      }

      setOrganizationId(member.organization_id);
      await loadRecipes(member.organization_id);
    }

    void initialize();

    return () => {
      cancelled = true;
    };
  }, [supabase, loadRecipes]);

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
    <main className="min-h-screen bg-slate-50 p-4 md:p-8">
      <div className="mx-auto max-w-7xl space-y-6">
        <header className="flex flex-col justify-between gap-4 sm:flex-row sm:items-center">
          <div>
            <h1 className="text-2xl font-bold text-slate-900">
              เธชเธนเธ•เธฃเธญเธฒเธซเธฒเธฃ (Recipes)
            </h1>
            <p className="mt-1 text-sm text-slate-500">
              เธเธฑเธ”เธเธฒเธฃเธชเธนเธ•เธฃเธญเธฒเธซเธฒเธฃเนเธฅเธฐเธฃเธฒเธขเธเธฒเธฃเธงเธฑเธ•เธ–เธธเธ”เธดเธเธชเธณเธซเธฃเธฑเธเธเธณเธเธงเธ“เธ•เนเธเธ—เธธเธ
            </p>
          </div>

          <Link
            href="/recipes/new"
            className="inline-flex items-center justify-center rounded-lg bg-blue-600 px-5 py-3 text-sm font-semibold text-white hover:bg-blue-700"
          >
            + เธชเธฃเนเธฒเธเธชเธนเธ•เธฃเธญเธฒเธซเธฒเธฃ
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
                เธฅเธญเธเธญเธตเธเธเธฃเธฑเนเธ
              </button>
            )}
          </div>
        )}

        <section className="grid grid-cols-1 gap-4 sm:grid-cols-3">
          <div className="rounded-xl border border-slate-200 bg-white p-5 shadow-sm">
            <p className="text-sm text-slate-500">เธชเธนเธ•เธฃเธญเธฒเธซเธฒเธฃเธ—เธฑเนเธเธซเธกเธ”</p>
            <p className="mt-2 text-3xl font-bold text-slate-900">
              {recipes.length}
            </p>
          </div>

          <div className="rounded-xl border border-slate-200 bg-white p-5 shadow-sm">
            <p className="text-sm text-slate-500">เธชเธนเธ•เธฃเธ—เธตเนเน€เธเธดเธ”เนเธเนเธเธฒเธ</p>
            <p className="mt-2 text-3xl font-bold text-green-600">
              {activeCount}
            </p>
          </div>

          <div className="rounded-xl border border-slate-200 bg-white p-5 shadow-sm">
            <p className="text-sm text-slate-500">เธชเธนเธ•เธฃเธ—เธตเนเธเธดเธ”เนเธเนเธเธฒเธ</p>
            <p className="mt-2 text-3xl font-bold text-slate-500">
              {inactiveCount}
            </p>
          </div>
        </section>

        <section className="rounded-xl border border-slate-200 bg-white p-5 shadow-sm">
          <div className="mb-5 flex flex-col justify-between gap-3 sm:flex-row sm:items-center">
            <div>
              <h2 className="text-lg font-semibold text-slate-900">
                เธฃเธฒเธขเธเธฒเธฃเธชเธนเธ•เธฃเธญเธฒเธซเธฒเธฃ
              </h2>
              <p className="mt-1 text-sm text-slate-500">
                เนเธชเธ”เธเธชเธนเธ•เธฃเธญเธฒเธซเธฒเธฃเธเธญเธเธฃเนเธฒเธเธ—เธตเนเน€เธเนเธฒเธชเธนเนเธฃเธฐเธเธ
              </p>
            </div>

            <input
              type="text"
              value={search}
              onChange={(event) => setSearch(event.target.value)}
              placeholder="เธเนเธเธซเธฒเธเธทเนเธญเธชเธนเธ•เธฃ / เธฃเธซเธฑเธช / เธซเธกเธงเธ”เธซเธกเธนเน"
              className="w-full rounded-lg border border-slate-300 px-4 py-2 text-sm outline-none focus:border-blue-500 sm:max-w-sm"
            />
          </div>

          {loading ? (
            <div className="py-12 text-center text-sm text-slate-500">
              เธเธณเธฅเธฑเธเนเธซเธฅเธ”เธเนเธญเธกเธนเธฅเธชเธนเธ•เธฃเธญเธฒเธซเธฒเธฃ...
            </div>
          ) : filteredRecipes.length === 0 ? (
            <div className="rounded-lg border border-dashed border-slate-300 px-4 py-12 text-center">
              <p className="font-medium text-slate-700">
                {recipes.length === 0
                  ? "เธขเธฑเธเนเธกเนเธกเธตเธชเธนเธ•เธฃเธญเธฒเธซเธฒเธฃเนเธเธฃเธฐเธเธ"
                  : "เนเธกเนเธเธเธชเธนเธ•เธฃเธญเธฒเธซเธฒเธฃเธ—เธตเนเธเนเธเธซเธฒ"}
              </p>
              <p className="mt-2 text-sm text-slate-500">
                {recipes.length === 0
                  ? "เน€เธฃเธดเนเธกเธ•เนเธเธ”เนเธงเธขเธเธฒเธฃเธชเธฃเนเธฒเธเธชเธนเธ•เธฃเธญเธฒเธซเธฒเธฃเธฃเธฒเธขเธเธฒเธฃเนเธฃเธ"
                  : "เธฅเธญเธเน€เธเธฅเธตเนเธขเธเธเธณเธเนเธเธซเธฒ"}
              </p>
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full min-w-[700px] text-left text-sm">
                <thead>
                  <tr className="border-b border-slate-200 bg-slate-50 text-slate-500">
                    <th className="px-4 py-3 font-medium">เธเธทเนเธญเธชเธนเธ•เธฃเธญเธฒเธซเธฒเธฃ</th>
                    <th className="px-4 py-3 font-medium">เธฃเธซเธฑเธชเธชเธนเธ•เธฃ</th>
                    <th className="px-4 py-3 font-medium">เธซเธกเธงเธ”เธซเธกเธนเน</th>
                    <th className="px-4 py-3 text-center font-medium">
                      เธงเธฑเธ•เธ–เธธเธ”เธดเธ
                    </th>
                    <th className="px-4 py-3 text-center font-medium">
                      เธเธฅเธดเธ•เนเธ”เน
                    </th>
                    <th className="px-4 py-3 text-center font-medium">
                      เธชเธ–เธฒเธเธฐ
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
                        <p className="font-semibold text-slate-900">
                          {recipe.name}
                        </p>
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
                        {recipe.item_count} เธฃเธฒเธขเธเธฒเธฃ
                      </td>

                      <td className="px-4 py-4 text-center text-slate-700">
                        {recipe.yield_servings} เธซเธเนเธงเธข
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
                          {recipe.is_active ? "เน€เธเธดเธ”เนเธเนเธเธฒเธ" : "เธเธดเธ”เนเธเนเธเธฒเธ"}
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
