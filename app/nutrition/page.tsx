"use client";

import { useEffect, useMemo, useState } from "react";
import type { FormEvent } from "react";
import { useRouter } from "next/navigation";
import { createClient } from "@/lib/supabase/client";

// ==================================================
// TYPES & FIELDS
// ==================================================

type Role = "owner" | "manager" | "purchasing" | "kitchen";

type Ingredient = {
  id: string;
  name: string;
  base_unit_code: "g" | "ml" | "pcs";
};

const NUTRIENT_FIELDS = [
  { key: "calories_kcal", label: "พลังงาน", unit: "kcal", group: "macro" },
  { key: "protein_g", label: "โปรตีน", unit: "g", group: "macro" },
  { key: "carbohydrate_g", label: "คาร์โบไฮเดรต", unit: "g", group: "macro" },
  { key: "fat_g", label: "ไขมัน", unit: "g", group: "macro" },
  { key: "sugar_g", label: "น้ำตาล", unit: "g", group: "micro" },
  { key: "fiber_g", label: "ใยอาหาร", unit: "g", group: "micro" },
  { key: "sodium_mg", label: "โซเดียม", unit: "mg", group: "micro" },
  { key: "calcium_mg", label: "แคลเซียม", unit: "mg", group: "micro" },
  { key: "iron_mg", label: "ธาตุเหล็ก", unit: "mg", group: "micro" },
] as const;

type NutrientKey = (typeof NUTRIENT_FIELDS)[number]["key"];

type NutritionRow = Record<NutrientKey, number | null> & {
  ingredient_id: string;
  grams_per_piece: number | null;
  source_note: string | null;
};

type FormState = Record<NutrientKey | "grams_per_piece" | "source_note", string>;

const EMPTY_FORM: FormState = {
  calories_kcal: "",
  protein_g: "",
  carbohydrate_g: "",
  fat_g: "",
  sugar_g: "",
  fiber_g: "",
  sodium_mg: "",
  calcium_mg: "",
  iron_mg: "",
  grams_per_piece: "",
  source_note: "",
};

const UNIT_TEXT: Record<string, string> = {
  g: "ต่อ 100 กรัม",
  ml: "ต่อ 100 มล.",
  pcs: "ต่อ 100 กรัม",
};

function toForm(row: NutritionRow | undefined): FormState {
  if (!row) return EMPTY_FORM;
  const form = { ...EMPTY_FORM };
  for (const field of NUTRIENT_FIELDS) {
    const value = row[field.key];
    form[field.key] = value === null || value === undefined ? "" : String(value);
  }
  form.grams_per_piece = row.grams_per_piece === null ? "" : String(row.grams_per_piece);
  form.source_note = row.source_note ?? "";
  return form;
}

function toNumberOrNull(value: string): number | null {
  if (value.trim() === "") return null;
  const number = Number(value);
  return Number.isFinite(number) ? number : NaN;
}

// ==================================================
// PAGE
// ==================================================

export default function NutritionPage() {
  const router = useRouter();
  const supabase = useMemo(() => createClient(), []);

  const [organizationId, setOrganizationId] = useState("");
  const [role, setRole] = useState<Role | null>(null);

  const [ingredients, setIngredients] = useState<Ingredient[]>([]);
  const [nutrition, setNutrition] = useState<Record<string, NutritionRow>>({});

  const [selectedId, setSelectedId] = useState("");
  const [form, setForm] = useState<FormState>(EMPTY_FORM);
  const [search, setSearch] = useState("");

  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const [message, setMessage] = useState("");

  const canEdit = role === "owner" || role === "manager" || role === "purchasing";

  useEffect(() => {
    let cancelled = false;

    async function initialize() {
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

      const [ingredientResult, nutritionResult] = await Promise.all([
        supabase
          .from("ingredients")
          .select("id, name, base_unit_code")
          .eq("organization_id", orgId)
          .eq("is_active", true)
          .eq("item_type", "food")
          .order("name"),
        supabase
          .from("ingredient_nutrition")
          .select(
            "ingredient_id, calories_kcal, protein_g, carbohydrate_g, fat_g, sugar_g, fiber_g, sodium_mg, calcium_mg, iron_mg, grams_per_piece, source_note"
          )
          .eq("organization_id", orgId),
      ]);

      if (cancelled) return;

      if (ingredientResult.error) setError(ingredientResult.error.message);
      if (nutritionResult.error) setError(nutritionResult.error.message);

      setIngredients((ingredientResult.data ?? []) as Ingredient[]);

      const map: Record<string, NutritionRow> = {};
      for (const row of (nutritionResult.data ?? []) as NutritionRow[]) {
        map[row.ingredient_id] = row;
      }
      setNutrition(map);

      setLoading(false);
    }

    initialize();
    return () => {
      cancelled = true;
    };
  }, [supabase, router]);

  const selected = ingredients.find((item) => item.id === selectedId);

  function selectIngredient(id: string) {
    setSelectedId(id);
    setForm(toForm(nutrition[id]));
    setMessage("");
    setError("");
  }

  async function handleSave(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!selected || !canEdit) return;

    setError("");
    setMessage("");

    const payload: Record<string, unknown> = {
      organization_id: organizationId,
      ingredient_id: selected.id,
      source_note: form.source_note.trim() || null,
      updated_at: new Date().toISOString(),
    };

    for (const field of NUTRIENT_FIELDS) {
      const value = toNumberOrNull(form[field.key]);
      if (Number.isNaN(value) || (value !== null && value < 0)) {
        setError(`ค่า "${field.label}" ไม่ถูกต้อง`);
        return;
      }
      payload[field.key] = value;
    }

    const gramsPerPiece = toNumberOrNull(form.grams_per_piece);
    if (Number.isNaN(gramsPerPiece) || (gramsPerPiece !== null && gramsPerPiece <= 0)) {
      setError("น้ำหนักต่อชิ้นต้องมากกว่า 0");
      return;
    }
    payload.grams_per_piece = selected.base_unit_code === "pcs" ? gramsPerPiece : null;

    setSaving(true);

    const { data, error: saveError } = await supabase
      .from("ingredient_nutrition")
      .upsert(payload, { onConflict: "ingredient_id" })
      .select(
        "ingredient_id, calories_kcal, protein_g, carbohydrate_g, fat_g, sugar_g, fiber_g, sodium_mg, calcium_mg, iron_mg, grams_per_piece, source_note"
      )
      .single();

    setSaving(false);

    if (saveError) {
      setError(
        /row-level security|permission denied/i.test(saveError.message)
          ? "ไม่มีสิทธิ์บันทึก (ต้องเป็น owner / manager / purchasing และต้องรันไฟล์ 202612080003 แล้ว)"
          : "บันทึกไม่สำเร็จ: " + saveError.message
      );
      return;
    }

    setNutrition((prev) => ({ ...prev, [selected.id]: data as NutritionRow }));
    setMessage(`บันทึกโภชนาการของ "${selected.name}" แล้ว`);
  }

  const filtered = ingredients.filter((item) =>
    item.name.toLowerCase().includes(search.trim().toLowerCase())
  );

  const filledCount = ingredients.filter((item) => nutrition[item.id]).length;

  if (loading) {
    return (
      <main className="min-h-screen bg-[#F5F7FB] p-6 text-slate-800">
        <p className="text-sm text-slate-500">กำลังโหลด...</p>
      </main>
    );
  }

  return (
    <main className="min-h-screen bg-[#F5F7FB] p-4 text-slate-800 sm:p-6">
      <div className="mx-auto max-w-6xl space-y-6">
        <header className="lablarr-page-header">
          <h1 className="text-2xl font-bold text-emerald-950">ข้อมูลโภชนาการ</h1>
          <p className="mt-1 text-sm text-slate-500">
            กรอกค่าโภชนาการของวัตถุดิบ (ของดิบ ต่อ 100 กรัม หรือ 100 มล.) เช่น จากฉลากสินค้า หรือตาราง
            คุณค่าทางโภชนาการของอาหารไทย (กรมอนามัย) — ระบบจะคำนวณโภชนาการต่อจานในหน้าสูตรอาหารให้
          </p>
          <p className="mt-2 text-sm font-medium text-slate-700">
            กรอกแล้ว {filledCount} / {ingredients.length} รายการ
          </p>
        </header>

        {error && (
          <div className="rounded-lg border border-red-200 bg-red-50 p-4 text-sm text-red-700">{error}</div>
        )}
        {message && (
          <div className="rounded-lg border border-green-200 bg-green-50 p-4 text-sm text-green-800">
            {message}
          </div>
        )}

        <div className="grid gap-6 lg:grid-cols-[320px_1fr]">
          {/* LIST */}
          <section className="rounded-xl border border-slate-200 bg-white p-4 shadow-sm">
            <input
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="ค้นหาวัตถุดิบ..."
              className="mb-3 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
            />

            {filtered.length === 0 ? (
              <p className="p-4 text-center text-sm text-slate-500">ไม่พบวัตถุดิบ</p>
            ) : (
              <ul className="max-h-[60vh] space-y-1 overflow-y-auto">
                {filtered.map((item) => {
                  const done = Boolean(nutrition[item.id]);
                  const active = item.id === selectedId;
                  return (
                    <li key={item.id}>
                      <button
                        type="button"
                        onClick={() => selectIngredient(item.id)}
                        className={
                          "flex w-full items-center justify-between rounded-lg px-3 py-2 text-left text-sm " +
                          (active ? "bg-emerald-50 text-emerald-800" : "hover:bg-slate-50")
                        }
                      >
                        <span>{item.name}</span>
                        <span
                          className={
                            "rounded-full px-2 py-0.5 text-xs " +
                            (done ? "bg-green-100 text-green-700" : "bg-slate-100 text-slate-500")
                          }
                        >
                          {done ? "กรอกแล้ว" : "ยังไม่กรอก"}
                        </span>
                      </button>
                    </li>
                  );
                })}
              </ul>
            )}
          </section>

          {/* FORM */}
          <section className="rounded-xl border border-slate-200 bg-white p-5 shadow-sm">
            {!selected ? (
              <p className="py-12 text-center text-sm text-slate-500">
                เลือกวัตถุดิบทางซ้ายเพื่อกรอกหรือแก้ไขค่าโภชนาการ
              </p>
            ) : (
              <form onSubmit={handleSave} className="space-y-6">
                <div>
                  <h2 className="text-lg font-semibold text-slate-900">{selected.name}</h2>
                  <p className="text-sm text-slate-500">
                    ค่า{UNIT_TEXT[selected.base_unit_code]} ของดิบ — ช่องที่ไม่ทราบเว้นว่างได้
                  </p>
                </div>

                {selected.base_unit_code === "pcs" && (
                  <div className="rounded-lg bg-emerald-50 p-4">
                    <label className="mb-1 block text-sm font-medium text-emerald-950">
                      น้ำหนักเฉลี่ยต่อ 1 ชิ้น (กรัม) *
                    </label>
                    <input
                      type="number"
                      min="0.01"
                      step="any"
                      required
                      disabled={!canEdit}
                      value={form.grams_per_piece}
                      onChange={(e) => setForm({ ...form, grams_per_piece: e.target.value })}
                      placeholder="เช่น ไข่ไก่ 1 ฟอง ≈ 50"
                      className="w-full max-w-xs rounded-lg border border-emerald-200 bg-white px-3 py-2 text-sm"
                    />
                    <p className="mt-1 text-xs text-emerald-900">
                      วัตถุดิบนี้นับเป็นชิ้น ระบบต้องรู้น้ำหนักจึงจะคิดโภชนาการได้
                    </p>
                  </div>
                )}

                {(["macro", "micro"] as const).map((group) => (
                  <fieldset key={group}>
                    <legend className="mb-3 text-sm font-semibold text-slate-700">
                      {group === "macro" ? "สารอาหารหลัก (Macronutrients)" : "สารอาหารรอง (Micronutrients)"}
                    </legend>
                    <div className="grid grid-cols-2 gap-4 md:grid-cols-4">
                      {NUTRIENT_FIELDS.filter((field) => field.group === group).map((field) => (
                        <div key={field.key}>
                          <label className="mb-1 block text-sm font-medium">
                            {field.label} <span className="font-normal text-slate-500">({field.unit})</span>
                          </label>
                          <input
                            type="number"
                            min="0"
                            step="any"
                            disabled={!canEdit}
                            value={form[field.key]}
                            onChange={(e) => setForm({ ...form, [field.key]: e.target.value })}
                            className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm disabled:bg-slate-100"
                          />
                        </div>
                      ))}
                    </div>
                  </fieldset>
                ))}

                <div>
                  <label className="mb-1 block text-sm font-medium">แหล่งที่มาของข้อมูล</label>
                  <input
                    disabled={!canEdit}
                    value={form.source_note}
                    onChange={(e) => setForm({ ...form, source_note: e.target.value })}
                    placeholder="เช่น ฉลากสินค้า / ตารางโภชนาการกรมอนามัย"
                    className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm disabled:bg-slate-100"
                  />
                </div>

                {canEdit ? (
                  <button
                    type="submit"
                    disabled={saving}
                    className="rounded-lg bg-emerald-800 px-6 py-2.5 text-sm font-semibold text-white hover:bg-emerald-900 disabled:opacity-50"
                  >
                    {saving ? "กำลังบันทึก..." : "บันทึก"}
                  </button>
                ) : (
                  <p className="text-sm text-amber-700">
                    บัญชีนี้ดูได้อย่างเดียว (แก้ไขได้เฉพาะ owner / manager / purchasing)
                  </p>
                )}
              </form>
            )}
          </section>
        </div>
      </div>
    </main>
  );
}
