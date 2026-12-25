
"use client";

import { useEffect, useMemo, useState } from "react";
import { useRouter } from "next/navigation";
import { keepChoice } from "@/lib/keep-choice";
import { createClient } from "@/lib/supabase/client";

// ==========================================
// TYPES
// ==========================================

type Role = "owner" | "manager" | "purchasing" | "kitchen";

type Ingredient = {
  id: string;
  name: string;
  base_unit_code: string;
};

type Unit = {
  code: string;
  name_th: string;
  symbol: string;
  dimension: "mass" | "volume" | "count";
  factor_to_base: number;
  is_base: boolean;
};

type Conversion = {
  id: string;
  ingredient_id: string;
  unit_code: string;
  factor_to_base: number;
  created_at: string;
};

const BASE_UNIT_LABELS: Record<string, string> = {
  g: "กรัม (g)",
  ml: "มิลลิลิตร (ml)",
  pcs: "ชิ้น (pcs)",
};

// ==========================================
// MAIN PAGE
// ==========================================

export default function UnitConversionsPage() {
  const router = useRouter();
  const supabase = useMemo(() => createClient(), []);

  const [organizationId, setOrganizationId] = useState("");
  const [role, setRole] = useState<Role | null>(null);

  const [ingredients, setIngredients] = useState<Ingredient[]>([]);
  const [units, setUnits] = useState<Unit[]>([]);
  const [conversions, setConversions] = useState<Conversion[]>([]);

  const [selectedIngredientId, setSelectedIngredientId] = useState("");
  const [selectedUnitCode, setSelectedUnitCode] = useState("");

  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [realtimeConnected, setRealtimeConnected] = useState(false);

  const [error, setError] = useState("");
  const [message, setMessage] = useState("");

  const canManage =
    role === "owner" ||
    role === "manager" ||
    role === "purchasing";

  // ========================================
  // LOAD INITIAL DATA
  // ========================================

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
        setError(
          memberError?.message ??
          "ไม่พบข้อมูลร้านอาหารของบัญชีนี้"
        );
        setLoading(false);
        return;
      }

      const orgId = member.organization_id as string;

      setOrganizationId(orgId);
      setRole(member.role as Role);

      const [ingredientResult, unitResult, conversionResult] =
        await Promise.all([
          supabase
            .from("ingredients")
            .select("id, name, base_unit_code")
            .eq("organization_id", orgId)
            .eq("is_active", true)
            .order("name"),

          supabase
            .from("units")
            .select(
              "code, name_th, symbol, dimension, factor_to_base, is_base"
            )
            .order("code"),

          supabase
            .from("ingredient_unit_conversions")
            .select(
              "id, ingredient_id, unit_code, factor_to_base, created_at"
            )
            .eq("organization_id", orgId)
            .order("created_at", { ascending: false }),
        ]);

      if (cancelled) return;

      if (ingredientResult.error) {
        setError(
          "โหลดวัตถุดิบไม่สำเร็จ: " +
          ingredientResult.error.message
        );
      } else {
        const items = (ingredientResult.data ?? []) as Ingredient[];

        setIngredients(items);

        setSelectedIngredientId((current) => keepChoice(current, items));
      }

      if (unitResult.error) {
        setError(
          "โหลดหน่วยไม่สำเร็จ: " + unitResult.error.message
        );
      } else {
        setUnits((unitResult.data ?? []) as Unit[]);
      }

      if (conversionResult.error) {
        setError(
          "โหลดการแปลงหน่วยไม่สำเร็จ: " +
          conversionResult.error.message
        );
      } else {
        setConversions(
          (conversionResult.data ?? []) as Conversion[]
        );
      }

      setLoading(false);
    }

    initialize();

    return () => {
      cancelled = true;
    };
  }, [supabase, router]);

  // ========================================
  // REALTIME
  // ========================================

  useEffect(() => {
    if (!organizationId) return;

    const channel = supabase
      .channel("unit-conversions-" + organizationId)
      .on(
        "postgres_changes",
        {
          event: "*",
          schema: "public",
          table: "ingredient_unit_conversions",
          filter: "organization_id=eq." + organizationId,
        },
        async () => {
          const { data, error } = await supabase
            .from("ingredient_unit_conversions")
            .select(
              "id, ingredient_id, unit_code, factor_to_base, created_at"
            )
            .eq("organization_id", organizationId)
            .order("created_at", { ascending: false });

          if (!error && data) {
            setConversions(data as Conversion[]);
          }
        }
      )
      .subscribe((status) => {
        setRealtimeConnected(status === "SUBSCRIBED");
      });

    return () => {
      void supabase.removeChannel(channel);
    };
  }, [supabase, organizationId]);

  // ========================================
  // SELECTED INGREDIENT
  // ========================================

  const selectedIngredient = ingredients.find(
    (item) => item.id === selectedIngredientId
  );

  const baseUnit = units.find(
    (unit) =>
      unit.code === selectedIngredient?.base_unit_code
  );

  // Show only units with the same dimension
  const compatibleUnits = units.filter(
    (unit) =>
      selectedIngredient &&
      baseUnit &&
      unit.dimension === baseUnit.dimension &&
      unit.code !== selectedIngredient.base_unit_code &&
      !conversions.some(
        (item) =>
          item.ingredient_id === selectedIngredient.id &&
          item.unit_code === unit.code
      )
  );

  const selectedUnit = units.find(
    (unit) => unit.code === selectedUnitCode
  );

  // ========================================
  // ADD CONVERSION
  // ========================================

  async function handleAdd(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();

    setError("");
    setMessage("");

    if (!canManage) {
      setError("คุณไม่มีสิทธิ์จัดการหน่วยแปลง");
      return;
    }

    if (!organizationId || !selectedIngredient || !selectedUnit) {
      setError("กรุณาเลือกวัตถุดิบและหน่วยซื้อ");
      return;
    }

    if (!baseUnit || baseUnit.dimension !== selectedUnit.dimension) {
      setError("ประเภทหน่วยไม่ตรงกัน");
      return;
    }

    const duplicate = conversions.some(
      (item) =>
        item.ingredient_id === selectedIngredient.id &&
        item.unit_code === selectedUnit.code
    );

    if (duplicate) {
      setError("วัตถุดิบนี้มีหน่วยดังกล่าวอยู่แล้ว");
      return;
    }

    setSaving(true);

    const { data, error: insertError } = await supabase
      .from("ingredient_unit_conversions")
      .insert({
        organization_id: organizationId,
        ingredient_id: selectedIngredient.id,
        unit_code: selectedUnit.code,
        factor_to_base: selectedUnit.factor_to_base,
      })
      .select(
        "id, ingredient_id, unit_code, factor_to_base, created_at"
      )
      .single();

    if (insertError) {
      if (insertError.code === "23505") {
        setError("หน่วยนี้ถูกเพิ่มไว้แล้ว");
      } else {
        setError("บันทึกไม่สำเร็จ: " + insertError.message);
      }

      setSaving(false);
      return;
    }

    setConversions((previous) => [
      data as Conversion,
      ...previous,
    ]);

    setMessage(
      "เพิ่มหน่วยแปลงของ " +
      selectedIngredient.name +
      " สำเร็จ"
    );

    setSelectedUnitCode("");
    setSaving(false);
  }

  // ========================================
  // LOADING
  // ========================================

  if (loading) {
    return (
      <main className="min-h-screen lablarr-workspace p-6">
        <div className="rounded-xl bg-white p-8 text-center">
          กำลังโหลดข้อมูล...
        </div>
      </main>
    );
  }

  // ========================================
  // MAIN UI
  // ========================================

  return (
    <main className="min-h-screen lablarr-workspace p-4 sm:p-6">
      <div className="mx-auto max-w-5xl space-y-6">

        {/* HEADER */}
        <header className="lablarr-page-header">
          <p className="text-sm text-slate-500">
            Inventory / Unit Conversion
          </p>

          <h1 className="mt-1 text-2xl font-bold text-emerald-950">
            จัดการหน่วยแปลง
          </h1>

          <p className="mt-2 text-sm text-slate-500">
            กำหนดหน่วยซื้อและหน่วยจัดเก็บของแต่ละวัตถุดิบ
          </p>

          <div className="mt-3 inline-flex items-center gap-2 rounded-full border bg-white px-3 py-2 text-xs">
            <span
              className={
                "h-2 w-2 rounded-full " +
                (realtimeConnected ? "bg-green-500" : "bg-amber-500")
              }
            />
            {realtimeConnected
              ? "อัปเดตสดอยู่"
              : "กำลังเชื่อมต่อ…"}
          </div>
        </header>

        {/* FEEDBACK */}
        {error && (
          <div className="rounded-lg border border-red-200 bg-red-50 p-3 text-sm text-red-700">
            {error}
          </div>
        )}

        {message && (
          <div className="rounded-lg border border-green-200 bg-green-50 p-3 text-sm text-green-700">
            {message}
          </div>
        )}

        {/* CONVERSION FORM */}
        <section className="rounded-xl border bg-white p-5 shadow-sm">
          <h2 className="text-lg font-semibold">
            เพิ่มหน่วยแปลง
          </h2>

          <p className="mt-1 text-sm text-slate-500">
            เลือกวัตถุดิบและหน่วยที่ต้องการใช้ซื้อ
          </p>

          {!canManage && (
            <p className="mt-4 rounded-lg bg-amber-50 p-3 text-sm text-amber-800">
              บัญชีนี้ไม่มีสิทธิ์เพิ่มหน่วยแปลง
            </p>
          )}

          {canManage && (
            <form
              onSubmit={handleAdd}
              className="mt-5 space-y-4"
            >
              <div>
                <label className="mb-1 block text-sm font-medium">
                  เลือกวัตถุดิบ
                </label>

                <select
                  value={selectedIngredientId}
                  onChange={(e) => {
                    setSelectedIngredientId(e.target.value);
                    setSelectedUnitCode("");
                    setMessage("");
                    setError("");
                  }}
                  required
                  className="w-full rounded-lg border border-slate-300 bg-white px-3 py-3"
                >
                  <option value="">เลือกวัตถุดิบ</option>

                  {ingredients.map((item) => (
                    <option key={item.id} value={item.id}>
                      {item.name} (
                      {BASE_UNIT_LABELS[item.base_unit_code]}
                      )
                    </option>
                  ))}
                </select>
              </div>

              {selectedIngredient && baseUnit && (
                <>
                  <div className="rounded-lg bg-emerald-50 p-4">
                    <p className="text-xs text-emerald-800">
                      หน่วยฐานของวัตถุดิบ
                    </p>

                    <p className="mt-1 font-semibold text-emerald-950">
                      {BASE_UNIT_LABELS[
                        selectedIngredient.base_unit_code
                      ]}
                    </p>

                    <p className="mt-1 text-xs text-emerald-800">
                      ระบบจะเก็บจำนวนสต๊อกทั้งหมดด้วยหน่วยนี้
                    </p>
                  </div>

                  <div>
                    <label className="mb-1 block text-sm font-medium">
                      เลือกหน่วยซื้อ
                    </label>

                    <select
                      value={selectedUnitCode}
                      onChange={(e) =>
                        setSelectedUnitCode(e.target.value)
                      }
                      required
                      className="w-full rounded-lg border border-slate-300 bg-white px-3 py-3"
                    >
                      <option value="">เลือกหน่วยซื้อ</option>

                      {compatibleUnits.map((unit) => (
                        <option key={unit.code} value={unit.code}>
                          {unit.name_th} ({unit.symbol})
                        </option>
                      ))}
                    </select>

                    {compatibleUnits.length === 0 && (
                      <p className="mt-2 text-xs text-slate-500">
                        ไม่มีหน่วยเพิ่มเติมที่ใช้ได้ หรือเพิ่มไว้ครบแล้ว
                      </p>
                    )}
                  </div>

                  {selectedUnit && (
                    <div className="rounded-xl border border-green-200 bg-green-50 p-4">
                      <p className="text-sm font-medium text-green-800">
                        ตัวอย่างการแปลงหน่วย
                      </p>

                      <p className="mt-3 text-xl font-bold text-green-900">
                        1 {selectedUnit.symbol}
                        {" = "}
                        {Number(
                          selectedUnit.factor_to_base
                        ).toLocaleString("th-TH")}
                        {" "}
                        {baseUnit.symbol}
                      </p>

                      <p className="mt-2 text-xs text-green-700">
                        {selectedIngredient.name}
                      </p>
                    </div>
                  )}
                </>
              )}

              <button
                type="submit"
                disabled={
                  saving ||
                  !selectedIngredient ||
                  !selectedUnit
                }
                className="w-full rounded-lg bg-emerald-800 px-5 py-3 font-medium text-white hover:bg-emerald-900 disabled:opacity-50 sm:w-auto"
              >
                {saving ? "กำลังบันทึก..." : "+ เพิ่มหน่วยแปลง"}
              </button>
            </form>
          )}
        </section>

        {/* CONVERSION LIST */}
        <section className="rounded-xl border bg-white p-5 shadow-sm">
          <h2 className="text-lg font-semibold">
            หน่วยแปลงทั้งหมด
          </h2>

          <p className="mt-1 text-sm text-slate-500">
            มี {conversions.length} รายการ
          </p>

          {conversions.length === 0 ? (
            <div className="mt-5 rounded-xl border border-dashed py-10 text-center">
              <div className="text-4xl">⚖️</div>
              <p className="mt-3 font-medium">
                ยังไม่มีการกำหนดหน่วยแปลง
              </p>
              <p className="mt-1 text-sm text-slate-500">
                เลือกวัตถุดิบและเพิ่มหน่วยซื้อด้านบน
              </p>
            </div>
          ) : (
            <div className="mt-5 overflow-x-auto">
              <table className="w-full min-w-[550px] text-sm">
                <thead>
                  <tr className="border-b bg-slate-50 text-left text-slate-500">
                    <th className="px-3 py-3">วัตถุดิบ</th>
                    <th className="px-3 py-3">หน่วยซื้อ</th>
                    <th className="px-3 py-3">อัตราแปลง</th>
                    <th className="px-3 py-3">หน่วยฐาน</th>
                  </tr>
                </thead>

                <tbody>
                  {conversions.map((item) => {
                    const ingredient = ingredients.find(
                      (i) => i.id === item.ingredient_id
                    );

                    const unit = units.find(
                      (u) => u.code === item.unit_code
                    );

                    return (
                      <tr key={item.id} className="border-b">
                        <td className="px-3 py-4 font-medium">
                          {ingredient?.name ?? "ไม่พบวัตถุดิบ"}
                        </td>

                        <td className="px-3 py-4">
                          {unit?.name_th ?? item.unit_code}
                        </td>

                        <td className="px-3 py-4 font-semibold">
                          1 {unit?.symbol ?? ""}
                        </td>

                        <td className="px-3 py-4">
                          {Number(
                            item.factor_to_base
                          ).toLocaleString("th-TH")}
                          {" "}
                          {BASE_UNIT_LABELS[
                            ingredient?.base_unit_code ?? ""
                          ] ?? ""}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </section>

        {/* INFORMATION */}
        <section className="rounded-xl bg-amber-50 p-4 text-sm text-amber-900">
          <p className="font-semibold">
            ข้อควรทราบ
          </p>

          <p className="mt-1">
            หน่วยแปลงเป็นข้อมูลมาตรฐานสำหรับคำนวณปริมาณ
            การเพิ่มหน่วยซื้อยังไม่ทำให้สต๊อกเพิ่มขึ้น
            ต้องบันทึกผ่านระบบรับสินค้าเข้าในขั้นตอนถัดไป
          </p>
        </section>

      </div>
    </main>
  );
}
