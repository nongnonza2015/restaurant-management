
"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import type { FormEvent } from "react";
import { useRouter } from "next/navigation";
import { confirmAndDelete } from "@/lib/delete-item";
import { bangkokToday, TRUE_COST_MIGRATION_HINT } from "@/lib/finance";
import { baht, formatThaiDate } from "@/lib/format";
import { createClient } from "@/lib/supabase/client";

// ==========================================
// TYPES
// ==========================================

type Role = "owner" | "manager" | "purchasing" | "kitchen";

type Category = {
  id: string;
  name: string;
};

type Ingredient = {
  id: string;
  organization_id: string;
  category_id: string | null;
  name: string;
  sku: string | null;
  base_unit_code: "g" | "ml" | "pcs";
  min_stock_qty: number;
  shelf_life_days: number | null;
  is_active: boolean;
  notes: string | null;
  created_at: string;
  item_type: "food" | "packaging";
  prep_yield_percentage: number;
  // Added by 202612190002. Undefined until that file has been run.
  estimated_unit_cost_base?: number | null;
  estimated_cost_note?: string | null;
};

// ==========================================
// CONSTANTS
// ==========================================

const UNIT_LABELS: Record<string, string> = {
  g: "กรัม (g)",
  ml: "มิลลิลิตร (ml)",
  pcs: "ชิ้น (pcs)",
};

// Estimated prices are typed the way people buy: per kilogram, litre or piece. Stored per gram, millilitre or piece.
const PRICE_UNIT: Record<Ingredient["base_unit_code"], { label: string; size: number }> = {
  g: { label: "กก.", size: 1000 },
  ml: { label: "ลิตร", size: 1000 },
  pcs: { label: "ชิ้น", size: 1 },
};

function estimateText(item: Ingredient) {
  if (item.estimated_unit_cost_base == null) return "";
  return String(Number((Number(item.estimated_unit_cost_base) * PRICE_UNIT[item.base_unit_code].size).toFixed(4)));
}

// ==========================================
// MAIN PAGE
// ==========================================

export default function IngredientsPage() {
  const router = useRouter();

  const supabase = useMemo(() => createClient(), []);

  // Account / Organization
  const [userId, setUserId] = useState("");
  const [organizationId, setOrganizationId] = useState("");
  const [role, setRole] = useState<Role | null>(null);

  // Data
  const [categories, setCategories] = useState<Category[]>([]);
  const [ingredients, setIngredients] = useState<Ingredient[]>([]);

  // UI
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [realtimeConnected, setRealtimeConnected] = useState(false);
  const [pageError, setPageError] = useState("");
  const [message, setMessage] = useState("");
  const [search, setSearch] = useState("");

  // Form
  const [editingId, setEditingId] = useState<string | null>(null);
  const [name, setName] = useState("");
  const [sku, setSku] = useState("");
  const [categoryId, setCategoryId] = useState("");
  const [unitCode, setUnitCode] = useState<"g" | "ml" | "pcs">("g");
  // Once stock exists, quantities are stored in this unit, so it must not change.
  const [unitLocked, setUnitLocked] = useState(false);
  const lockCheckFor = useRef<string | null>(null);
  const [minStock, setMinStock] = useState("0");
  const [shelfLife, setShelfLife] = useState("");
  const [notes, setNotes] = useState("");
  const [itemType, setItemType] = useState<"food" | "packaging">("food");
  const [prepYield, setPrepYield] = useState("100");
  const [estimate, setEstimate] = useState("");
  const [savedEstimate, setSavedEstimate] = useState<Ingredient | null>(null);

  const canManage =
    role === "owner" ||
    role === "manager" ||
    role === "purchasing";
  const canDelete = role === "owner" || role === "manager";
  const [deletingId, setDeletingId] = useState("");

  // ========================================
  // 1. LOAD LOGGED-IN USER AND RESTAURANT
  // ========================================

  useEffect(() => {
    let cancelled = false;

    async function initialize() {
      setLoading(true);
      setPageError("");

      const {
        data: { user },
        error: authError,
      } = await supabase.auth.getUser();

      if (cancelled) return;

      if (authError || !user) {
        router.replace("/auth/login");
        return;
      }

      setUserId(user.id);

      const { data: member, error: memberError } = await supabase
        .from("organization_members")
        .select("organization_id, role")
        .eq("user_id", user.id)
        .limit(1)
        .maybeSingle();

      if (cancelled) return;

      if (memberError) {
        setPageError("ไม่สามารถตรวจสอบสิทธิ์ร้านอาหารได้: " + memberError.message);
        setLoading(false);
        return;
      }

      if (!member) {
        setPageError(
          "บัญชีนี้ยังไม่ได้เชื่อมต่อกับร้านอาหาร กรุณาตรวจสอบการสร้าง Organization"
        );
        setLoading(false);
        return;
      }

      const orgId = member.organization_id as string;

      setOrganizationId(orgId);
      setRole(member.role as Role);

      // Load categories and ingredients together
      const [categoryResult, ingredientResult] = await Promise.all([
        supabase
          .from("ingredient_categories")
          .select("id, name")
          .eq("organization_id", orgId)
          .eq("is_active", true)
          .order("name"),

        supabase
          .from("ingredients")
          .select("*")
          .eq("organization_id", orgId)
          .order("created_at", { ascending: false }),
      ]);

      if (cancelled) return;

      if (categoryResult.error) {
        setPageError(
          "โหลดหมวดหมู่ไม่สำเร็จ: " + categoryResult.error.message
        );
      } else {
        setCategories((categoryResult.data ?? []) as Category[]);
      }

      if (ingredientResult.error) {
        setPageError(
          "โหลดวัตถุดิบไม่สำเร็จ: " + ingredientResult.error.message
        );
      } else {
        setIngredients((ingredientResult.data ?? []) as Ingredient[]);
      }

      setLoading(false);
    }

    initialize();

    return () => {
      cancelled = true;
    };
  }, [supabase, router]);

  // ========================================
  // 2. REALTIME SUBSCRIPTION
  // ========================================

  useEffect(() => {
    if (!organizationId) return;

    const channel = supabase
      .channel("ingredients-" + organizationId)
      .on(
        "postgres_changes",
        {
          event: "*",
          schema: "public",
          table: "ingredients",
          filter: "organization_id=eq." + organizationId,
        },
        async () => {
          const { data, error } = await supabase
            .from("ingredients")
            .select("*")
            .eq("organization_id", organizationId)
            .order("created_at", { ascending: false });

          if (!error && data) {
            setIngredients(data as Ingredient[]);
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
  // 3. RESET FORM
  // ========================================

  function resetForm() {
    setEditingId(null);
    lockCheckFor.current = null;
    setUnitLocked(false);
    setName("");
    setSku("");
    setCategoryId("");
    setUnitCode("g");
    setMinStock("0");
    setShelfLife("");
    setNotes("");
    setItemType("food");
    setPrepYield("100");
    setEstimate("");
    setSavedEstimate(null);
  }

  // ========================================
  // 4. CREATE / UPDATE INGREDIENT
  // ========================================

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();

    setMessage("");
    setPageError("");

    if (!organizationId || !userId) {
      setPageError("ไม่พบข้อมูลร้านอาหารหรือบัญชีผู้ใช้");
      return;
    }

    if (!canManage) {
      setPageError("บัญชีของคุณไม่มีสิทธิ์จัดการวัตถุดิบ");
      return;
    }

    const quantity = Number(minStock);
    const shelfDays = shelfLife === "" ? null : Number(shelfLife);

    if (!name.trim()) {
      setPageError("กรุณากรอกชื่อวัตถุดิบ");
      return;
    }

    if (!Number.isFinite(quantity) || quantity < 0) {
      setPageError("จำนวนสต๊อกขั้นต่ำไม่ถูกต้อง");
      return;
    }

    if (
      shelfDays !== null &&
      (!Number.isInteger(shelfDays) || shelfDays <= 0)
    ) {
      setPageError("อายุสินค้าเป็นวันต้องเป็นจำนวนเต็มมากกว่า 0");
      return;
    }

    const yieldPercent = itemType === "packaging" ? 100 : Number(prepYield);

    if (!Number.isFinite(yieldPercent) || yieldPercent <= 0 || yieldPercent > 100) {
      setPageError("Yield % ต้องมากกว่า 0 และไม่เกิน 100");
      return;
    }

    // Sent only when it changed: the rest of the form keeps working before 202612190002 is run, and the note
    // about where the price came from stays with the price it describes.
    const estimateUnit = PRICE_UNIT[unitCode];
    const estimateChanged = savedEstimate
      ? estimate !== estimateText(savedEstimate) || unitCode !== savedEstimate.base_unit_code
      : estimate !== "";
    const unitCost = estimate === "" ? null : Number((Number(estimate) / estimateUnit.size).toFixed(6));

    if (unitCost !== null && !(unitCost > 0 && unitCost < 1000000)) {
      setPageError("ราคาประเมินต้องมากกว่า 0");
      return;
    }

    setSaving(true);

    const payload = {
      ...(estimateChanged && {
        estimated_unit_cost_base: unitCost,
        estimated_cost_note: unitCost === null ? null : `กรอกเองเมื่อ ${formatThaiDate(bangkokToday())}`,
      }),
      item_type: itemType,
      prep_yield_percentage: yieldPercent,
      name: name.trim(),
      sku: sku.trim() || null,
      category_id: categoryId || null,
      base_unit_code: unitCode,
      min_stock_qty: quantity,
      shelf_life_days: shelfDays,
      notes: notes.trim() || null,
    };

    const result = editingId
      ? await supabase
          .from("ingredients")
          .update(payload)
          .eq("id", editingId)
          .eq("organization_id", organizationId)
          .select()
          .single()
      : await supabase
          .from("ingredients")
          .insert({
            ...payload,
            organization_id: organizationId,
            created_by: userId,
          })
          .select()
          .single();

    if (result.error) {
      if (result.error.code === "23505") {
        setPageError(
          "ชื่อวัตถุดิบหรือรหัส SKU นี้มีอยู่แล้ว กรุณาตรวจสอบอีกครั้ง"
        );
      } else if (/base unit cannot change/i.test(result.error.message)) {
        setPageError(
          "เปลี่ยนหน่วยหลักไม่ได้ เพราะวัตถุดิบนี้มีสต็อก อยู่ในสูตร หรืออยู่ในใบสั่งซื้อที่ยังไม่ปิด ถ้าหน่วยผิดให้สร้างวัตถุดิบใหม่ด้วยหน่วยที่ถูกต้อง"
        );
      } else if (/estimated_(unit_)?cost/.test(result.error.message)) {
        setPageError("ยังใช้ราคาประเมินไม่ได้ " + TRUE_COST_MIGRATION_HINT);
      } else {
        setPageError("บันทึกไม่สำเร็จ: " + result.error.message);
      }

      setSaving(false);
      return;
    }

    const saved = result.data as Ingredient;

    setIngredients((previous) => {
      if (editingId) {
        return previous.map((item) =>
          item.id === editingId ? saved : item
        );
      }

      return [saved, ...previous];
    });

    setMessage(
      editingId
        ? "แก้ไขวัตถุดิบสำเร็จ"
        : "เพิ่มวัตถุดิบสำเร็จ"
    );

    resetForm();
    setSaving(false);
  }

  // ========================================
  // 5. EDIT INGREDIENT
  // ========================================

  async function checkUnitLocked(ingredientId: string) {
    lockCheckFor.current = ingredientId;
    setUnitLocked(true); // stay locked until we know nothing uses the unit
    // The same places the database checks (ingredients_keep_base_unit): all of them store amounts in this unit.
    const [lots, recipes, orders] = await Promise.all([
      supabase.from("inventory_lots").select("id", { count: "exact", head: true })
        .eq("organization_id", organizationId).eq("ingredient_id", ingredientId),
      supabase.from("menu_recipe_items").select("ingredient_id", { count: "exact", head: true })
        .eq("organization_id", organizationId).eq("ingredient_id", ingredientId),
      supabase.from("purchase_order_items").select("id, purchase_orders!inner(status)", { count: "exact", head: true })
        .eq("organization_id", organizationId).eq("ingredient_id", ingredientId)
        .in("purchase_orders.status", ["draft", "submitted", "approved", "partially_received"]),
    ]);
    if (lockCheckFor.current !== ingredientId) return;
    setUnitLocked([lots, recipes, orders].some(({ count, error }) => Boolean(error) || (count ?? 0) > 0));
  }

  function handleEdit(item: Ingredient) {
    setEditingId(item.id);
    void checkUnitLocked(item.id);
    setName(item.name);
    setSku(item.sku ?? "");
    setCategoryId(item.category_id ?? "");
    setUnitCode(item.base_unit_code);
    setMinStock(String(item.min_stock_qty));
    setShelfLife(
      item.shelf_life_days === null
        ? ""
        : String(item.shelf_life_days)
    );
    setNotes(item.notes ?? "");
    setItemType(item.item_type ?? "food");
    setPrepYield(String(item.prep_yield_percentage ?? 100));
    setEstimate(estimateText(item));
    setSavedEstimate(item);

    setMessage("");
    setPageError("");

    window.scrollTo({ top: 0, behavior: "smooth" });
  }

  // ========================================
  // 6. ACTIVATE / DEACTIVATE
  // ========================================

  async function toggleActive(item: Ingredient) {
    if (!canManage || !organizationId) return;

    setMessage("");
    setPageError("");

    const { error } = await supabase
      .from("ingredients")
      .update({ is_active: !item.is_active })
      .eq("id", item.id)
      .eq("organization_id", organizationId);

    if (error) {
      setPageError("เปลี่ยนสถานะไม่สำเร็จ: " + error.message);
      return;
    }

    setIngredients((previous) =>
      previous.map((ingredient) =>
        ingredient.id === item.id
          ? { ...ingredient, is_active: !item.is_active }
          : ingredient
      )
    );

    setMessage(
      item.is_active
        ? "ปิดใช้งานวัตถุดิบแล้ว"
        : "เปิดใช้งานวัตถุดิบแล้ว"
    );
  }

  async function handleDelete(item: Ingredient) {
    if (!canDelete || !organizationId || deletingId) return;

    setMessage("");
    setPageError("");
    setDeletingId(item.id);
    const result = await confirmAndDelete(supabase, organizationId, "ingredient", item);
    setDeletingId("");
    if (!result) return;

    if (result.error) {
      setPageError(result.error);
    } else {
      setIngredients((previous) => previous.filter((ingredient) => ingredient.id !== item.id));
      if (editingId === item.id) resetForm();
      setMessage(`ลบวัตถุดิบ "${item.name}" แล้ว`);
    }
    window.scrollTo({ top: 0, behavior: "smooth" }); // the message is at the top of a long list
  }

  // ========================================
  // 7. SEARCH AND SUMMARY
  // ========================================

  const filteredIngredients = useMemo(() => {
    const keyword = search.trim().toLowerCase();

    if (!keyword) return ingredients;

    return ingredients.filter((item) => {
      const category = categories.find(
        (cat) => cat.id === item.category_id
      )?.name ?? "";

      return (
        item.name.toLowerCase().includes(keyword) ||
        (item.sku ?? "").toLowerCase().includes(keyword) ||
        category.toLowerCase().includes(keyword)
      );
    });
  }, [ingredients, categories, search]);

  const activeCount = ingredients.filter(
    (item) => item.is_active
  ).length;

  const inactiveCount = ingredients.length - activeCount;

  // ========================================
  // 8. LOADING
  // ========================================

  if (loading) {
    return (
      <main className="min-h-screen lablarr-workspace p-6">
        <div className="mx-auto max-w-6xl rounded-xl bg-white p-8 text-center shadow-sm">
          กำลังโหลดข้อมูลร้านอาหาร...
        </div>
      </main>
    );
  }

  // ========================================
  // 9. MAIN UI
  // ========================================

  return (
    <main className="min-h-screen lablarr-workspace p-4 text-slate-800 sm:p-6">
      <div className="mx-auto max-w-6xl space-y-6">

        {/* HEADER */}
        <header className="lablarr-page-header flex flex-col justify-between gap-3 sm:flex-row sm:items-center">
          <div>
            <p className="text-sm text-slate-500">
              ลับแล · คลังสินค้า
            </p>

            <h1 className="mt-1 text-2xl font-bold text-emerald-950">
              จัดการวัตถุดิบ
            </h1>

            <p className="mt-1 text-sm text-slate-500">
              เพิ่ม แก้ไข และจัดการวัตถุดิบของร้าน
            </p>
          </div>

          <div className="flex items-center gap-2 rounded-full border bg-white px-3 py-2 text-xs">
            <span
              className={
                "h-2 w-2 rounded-full " +
                (realtimeConnected
                  ? "bg-green-500"
                  : "bg-amber-500")
              }
            />
            {realtimeConnected
              ? "อัปเดตสดอยู่"
              : "กำลังเชื่อมต่อ…"}
          </div>
        </header>

        {/* ERROR */}
        {pageError && (
          <div
            role="alert"
            className="rounded-lg border border-red-200 bg-red-50 p-4 text-sm text-red-700"
          >
            {pageError}
          </div>
        )}

        {/* SUCCESS */}
        {message && (
          <div
            role="status"
            className="rounded-lg border border-green-200 bg-green-50 p-4 text-sm text-green-700"
          >
            {message}
          </div>
        )}

        {/* SUMMARY */}
        <section className="grid grid-cols-1 gap-4 sm:grid-cols-3">
          <SummaryCard
            title="วัตถุดิบทั้งหมด"
            value={ingredients.length}
            description="รายการที่เคยเพิ่มเข้าระบบ"
          />

          <SummaryCard
            title="เปิดใช้งาน"
            value={activeCount}
            description="วัตถุดิบที่ยังใช้งานได้"
          />

          <SummaryCard
            title="ปิดใช้งาน"
            value={inactiveCount}
            description="รายการที่ถูกพักการใช้งาน"
          />
        </section>

        {/* INGREDIENT FORM */}
        <section className="rounded-xl border border-slate-200 bg-white p-5 shadow-sm">
          <div className="mb-5 flex items-center justify-between gap-3">
            <div>
              <h2 className="text-lg font-semibold">
                {editingId
                  ? "แก้ไขวัตถุดิบ"
                  : "เพิ่มวัตถุดิบใหม่"}
              </h2>

              <p className="mt-1 text-sm text-slate-500">
                กรอกข้อมูลพื้นฐานของวัตถุดิบ
              </p>
            </div>

            {editingId && (
              <button
                type="button"
                onClick={resetForm}
                className="rounded-lg border px-3 py-2 text-sm hover:bg-slate-50"
              >
                ยกเลิกแก้ไข
              </button>
            )}
          </div>

          {!canManage ? (
            <p className="rounded-lg bg-amber-50 p-4 text-sm text-amber-800">
              บัญชีพนักงานครัวสามารถดูรายการวัตถุดิบได้
              แต่ไม่มีสิทธิ์เพิ่มหรือแก้ไขข้อมูล
            </p>
          ) : (
            <form
              onSubmit={handleSubmit}
              className="grid grid-cols-1 gap-4 md:grid-cols-2"
            >
              {/* NAME */}
              <div>
                <label className="mb-1 block text-sm font-medium">
                  ชื่อวัตถุดิบ <span className="text-red-500">*</span>
                </label>

                <input
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  required
                  placeholder="เช่น หมูสับ"
                  className="w-full rounded-lg border border-slate-300 px-3 py-2.5 outline-none focus:border-emerald-600 focus:ring-2 focus:ring-emerald-100"
                />
              </div>

              {/* SKU */}
              <div>
                <label className="mb-1 block text-sm font-medium">
                  รหัสวัตถุดิบ (SKU)
                </label>

                <input
                  value={sku}
                  onChange={(e) => setSku(e.target.value)}
                  placeholder="เช่น MEAT-001"
                  className="w-full rounded-lg border border-slate-300 px-3 py-2.5 outline-none focus:border-emerald-600 focus:ring-2 focus:ring-emerald-100"
                />
              </div>

              {/* CATEGORY */}
              <div>
                <label className="mb-1 block text-sm font-medium">
                  หมวดหมู่
                </label>

                <select
                  value={categoryId}
                  onChange={(e) => setCategoryId(e.target.value)}
                  className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2.5"
                >
                  <option value="">ไม่ระบุหมวดหมู่</option>

                  {categories.map((category) => (
                    <option key={category.id} value={category.id}>
                      {category.name}
                    </option>
                  ))}
                </select>
              </div>

              {/* ITEM TYPE */}
              <div>
                <label className="mb-1 block text-sm font-medium">
                  ประเภท <span className="text-red-500">*</span>
                </label>

                <select
                  value={itemType}
                  onChange={(e) => {
                    const next = e.target.value as "food" | "packaging";
                    setItemType(next);
                    if (next === "packaging") {
                      if (!unitLocked) setUnitCode("pcs");
                      setPrepYield("100");
                    }
                  }}
                  className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2.5"
                >
                  <option value="food">วัตถุดิบอาหาร</option>
                  <option value="packaging">บรรจุภัณฑ์ / อุปกรณ์ (กล่อง ช้อน ถุง)</option>
                </select>

                <p className="mt-1 text-xs text-slate-500">
                  บรรจุภัณฑ์จะคิดต้นทุนและตัดสต็อกเหมือนวัตถุดิบ แต่ไม่นับโภชนาการ
                </p>
              </div>

              {/* PREP YIELD */}
              {itemType === "food" && (
                <div>
                  <label className="mb-1 block text-sm font-medium">
                    Yield % (ส่วนที่ใช้ได้จริงหลังตัดแต่ง)
                  </label>

                  <input
                    type="number"
                    min="0.01"
                    max="100"
                    step="0.01"
                    value={prepYield}
                    onChange={(e) => setPrepYield(e.target.value)}
                    className="w-full rounded-lg border border-slate-300 px-3 py-2.5"
                  />

                  <p className="mt-1 text-xs text-slate-500">
                    เช่น กะหล่ำปลีลอกใบนอกทิ้ง ใช้ได้ 85% → ใส่ 85 (ของที่ไม่ต้องตัดแต่ง ใส่ 100)
                  </p>
                </div>
              )}

              {/* UNIT */}
              <div>
                <label className="mb-1 block text-sm font-medium">
                  หน่วยฐาน <span className="text-red-500">*</span>
                </label>

                <select
                  value={unitCode}
                  onChange={(e) =>
                    setUnitCode(e.target.value as "g" | "ml" | "pcs")
                  }
                  disabled={unitLocked}
                  className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2.5 disabled:bg-slate-100 disabled:text-slate-500"
                >
                  <option value="g">กรัม (g)</option>
                  <option value="ml">มิลลิลิตร (ml)</option>
                  <option value="pcs">ชิ้น (pcs)</option>
                </select>
                {unitLocked && (
                  <p className="mt-1 text-xs text-slate-600">
                    เปลี่ยนหน่วยฐานไม่ได้ เพราะวัตถุดิบนี้มีสต็อก อยู่ในสูตร หรืออยู่ในใบสั่งซื้อที่ยังไม่ปิด (ตัวเลขเดิมบันทึกเป็นหน่วยนี้) ถ้าหน่วยผิดให้สร้างวัตถุดิบใหม่
                  </p>
                )}
              </div>

              {/* MIN STOCK */}
              <div>
                <label className="mb-1 block text-sm font-medium">
                  สต๊อกขั้นต่ำ
                </label>

                <input
                  type="number"
                  min="0"
                  step="0.001"
                  value={minStock}
                  onChange={(e) => setMinStock(e.target.value)}
                  className="w-full rounded-lg border border-slate-300 px-3 py-2.5"
                />

                <p className="mt-1 text-xs text-slate-500">
                  ใช้หน่วยฐานที่เลือก เช่น กรัม หรือ ชิ้น
                </p>
              </div>

              {/* SHELF LIFE */}
              <div>
                <label htmlFor="shelf-life-days" className="mb-1 block text-sm font-medium">
                  อายุสินค้าเริ่มต้น (วัน)
                </label>

                <input
                  id="shelf-life-days"
                  aria-describedby="shelf-life-help"
                  type="number"
                  min="1"
                  step="1"
                  value={shelfLife}
                  onChange={(e) => setShelfLife(e.target.value)}
                  placeholder="เช่น 7"
                  className="w-full rounded-lg border border-slate-300 px-3 py-2.5"
                />
                <p id="shelf-life-help" className="mt-1 text-xs text-slate-500">
                  ตอนรับเข้า ระบบบวกจำนวนวันนี้จากวันผลิตเพื่อเติมวันหมดอายุ แก้แยกแต่ละล็อตได้
                  {itemType === "packaging" ? " ถ้าเว้นว่างจะใช้ 5 ปีจากวันรับเข้า" : " ถ้าเว้นว่างให้กรอกตามฉลากตอนรับเข้า"}
                </p>
              </div>

              {/* ESTIMATED PRICE */}
              <div>
                <label htmlFor="estimated-price" className="mb-1 block text-sm font-medium">
                  ราคาประเมิน (บาทต่อ{PRICE_UNIT[unitCode].label})
                </label>

                <input
                  id="estimated-price"
                  aria-describedby="estimated-price-help"
                  type="number"
                  min="0"
                  step="any"
                  inputMode="decimal"
                  value={estimate}
                  onChange={(e) => setEstimate(e.target.value)}
                  placeholder="เว้นว่างได้"
                  className="w-full rounded-lg border border-slate-300 px-3 py-2.5"
                />
                <p id="estimated-price-help" className="mt-1 text-xs text-slate-500">
                  ใช้คิดต้นทุนเมนูเฉพาะช่วงที่ยังไม่เคยรับเข้าคลัง รับเข้าแล้วระบบใช้ราคาจริงเอง
                  {savedEstimate?.estimated_cost_note && ` · ที่มา: ${savedEstimate.estimated_cost_note}`}
                </p>
              </div>

              {/* NOTES */}
              <div className="md:col-span-2">
                <label className="mb-1 block text-sm font-medium">
                  หมายเหตุ
                </label>

                <textarea
                  value={notes}
                  onChange={(e) => setNotes(e.target.value)}
                  rows={2}
                  placeholder="รายละเอียดเพิ่มเติม..."
                  className="w-full rounded-lg border border-slate-300 px-3 py-2.5"
                />
              </div>

              {/* BUTTON */}
              <div className="flex flex-wrap gap-2 md:col-span-2">
                <button
                  type="submit"
                  disabled={saving}
                  className="rounded-lg bg-emerald-800 px-5 py-2.5 text-sm font-medium text-white hover:bg-emerald-900 disabled:cursor-not-allowed disabled:opacity-50"
                >
                  {saving
                    ? "กำลังบันทึก..."
                    : editingId
                    ? "บันทึกการแก้ไข"
                    : "+ เพิ่มวัตถุดิบ"}
                </button>

                <button
                  type="button"
                  onClick={resetForm}
                  disabled={saving}
                  className="rounded-lg border border-slate-300 px-5 py-2.5 text-sm hover:bg-slate-50"
                >
                  ล้างข้อมูล
                </button>
              </div>
            </form>
          )}

          <div className="mt-4 rounded-lg bg-emerald-50 p-3 text-xs text-emerald-900">
            หมายเหตุ: หน่วยฐานของระบบคือ g, ml และ pcs
            ส่วนกิโลกรัม ลิตร หรือแพ็ก จะตั้งค่าอัตราแปลงหน่วยในขั้นตอนถัดไป
          </div>
        </section>

        {/* INGREDIENT LIST */}
        <section className="rounded-xl border border-slate-200 bg-white p-5 shadow-sm">
          <div className="mb-4 flex flex-col justify-between gap-3 sm:flex-row sm:items-center">
            <div>
              <h2 className="text-lg font-semibold">
                รายการวัตถุดิบ
              </h2>

              <p className="text-sm text-slate-500">
                พบ {filteredIngredients.length} รายการ
              </p>
            </div>

            <input
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="ค้นหาชื่อ / SKU / หมวดหมู่..."
              className="w-full rounded-lg border border-slate-300 px-3 py-2.5 text-sm sm:max-w-xs"
            />
          </div>

          {filteredIngredients.length === 0 ? (
            <div className="rounded-xl border border-dashed border-slate-300 py-12 text-center">
              <div className="text-4xl">📦</div>

              <p className="mt-3 font-medium">
                {ingredients.length === 0
                  ? "ยังไม่มีวัตถุดิบ"
                  : "ไม่พบวัตถุดิบที่ค้นหา"}
              </p>

              <p className="mt-1 text-sm text-slate-500">
                เริ่มเพิ่มวัตถุดิบของร้านจากแบบฟอร์มด้านบน
              </p>
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full min-w-[750px] text-left text-sm">
                <thead>
                  <tr className="border-b bg-slate-50 text-slate-500">
                    <th className="px-3 py-3 font-medium">วัตถุดิบ</th>
                    <th className="px-3 py-3 font-medium">หมวดหมู่</th>
                    <th className="px-3 py-3 font-medium">หน่วยฐาน</th>
                    <th className="px-3 py-3 font-medium">Yield %</th>
                    <th className="px-3 py-3 font-medium">ขั้นต่ำ</th>
                    <th className="px-3 py-3 font-medium">อายุสินค้า</th>
                    <th className="px-3 py-3 font-medium">สถานะ</th>
                    <th className="px-3 py-3 text-right font-medium">จัดการ</th>
                  </tr>
                </thead>

                <tbody>
                  {filteredIngredients.map((item) => {
                    const categoryName =
                      categories.find(
                        (category) => category.id === item.category_id
                      )?.name ?? "-";

                    return (
                      <tr
                        key={item.id}
                        className="border-b last:border-b-0 hover:bg-slate-50"
                      >
                        <td className="px-3 py-3">
                          <div className="font-medium text-slate-900">
                            {item.name}
                          </div>

                          <div className="text-xs text-slate-500">
                            {item.sku || "ไม่มี SKU"}
                            {item.estimated_unit_cost_base != null &&
                              ` · ประเมิน ${baht.format(Number(estimateText(item)))}/${PRICE_UNIT[item.base_unit_code].label}`}
                          </div>
                        </td>

                        <td className="px-3 py-3">
                          {categoryName}
                        </td>

                        <td className="px-3 py-3">
                          {UNIT_LABELS[item.base_unit_code]}
                        </td>

                        <td className="px-3 py-3">
                          {item.item_type === "packaging" ? (
                            <span className="rounded-full bg-violet-100 px-2.5 py-1 text-xs text-violet-700">
                              บรรจุภัณฑ์
                            </span>
                          ) : (
                            Number(item.prep_yield_percentage ?? 100).toLocaleString("th-TH") + "%"
                          )}
                        </td>

                        <td className="px-3 py-3">
                          {Number(item.min_stock_qty).toLocaleString("th-TH")}
                        </td>

                        <td className="px-3 py-3">
                          {item.shelf_life_days === null
                            ? "-"
                            : item.shelf_life_days + " วัน"}
                        </td>

                        <td className="px-3 py-3">
                          <span
                            className={
                              "rounded-full px-2.5 py-1 text-xs " +
                              (item.is_active
                                ? "bg-green-100 text-green-700"
                                : "bg-slate-100 text-slate-500")
                            }
                          >
                            {item.is_active
                              ? "ใช้งาน"
                              : "ปิดใช้งาน"}
                          </span>
                        </td>

                        <td className="px-3 py-3">
                          <div className="flex justify-end gap-2">
                            {canManage && (
                              <>
                                <button
                                  onClick={() => handleEdit(item)}
                                  className="rounded-md border px-2.5 py-1.5 text-xs hover:bg-slate-100"
                                >
                                  แก้ไข
                                </button>

                                <button
                                  onClick={() => toggleActive(item)}
                                  className={
                                    "rounded-md border px-2.5 py-1.5 text-xs " +
                                    (item.is_active
                                      ? "border-red-200 text-red-600 hover:bg-red-50"
                                      : "border-green-200 text-green-600 hover:bg-green-50")
                                  }
                                >
                                  {item.is_active
                                    ? "ปิดใช้งาน"
                                    : "เปิดใช้งาน"}
                                </button>

                                {canDelete && (
                                  <button
                                    type="button"
                                    onClick={() => handleDelete(item)}
                                    disabled={deletingId !== ""}
                                    aria-label={`ลบ ${item.name}`}
                                    className="rounded-md bg-red-700 px-2.5 py-1.5 text-xs font-medium text-white hover:bg-red-800 disabled:opacity-50"
                                  >
                                    ลบ
                                  </button>
                                )}
                              </>
                            )}
                          </div>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </section>

        <footer className="pb-6 text-center text-xs text-slate-400">
          ลับแล lablarr · ระบบจัดการร้าน
        </footer>
      </div>
    </main>
  );
}

// ==========================================
// SUMMARY CARD COMPONENT
// ==========================================

function SummaryCard({
  title,
  value,
  description,
}: {
  title: string;
  value: number;
  description: string;
}) {
  return (
    <div className="rounded-xl border border-slate-200 bg-white p-5 shadow-sm">
      <p className="text-sm text-slate-500">{title}</p>

      <p className="mt-2 text-3xl font-bold text-slate-900">
        {value.toLocaleString("th-TH")}
      </p>

      <p className="mt-1 text-xs text-slate-400">
        {description}
      </p>
    </div>
  );
}
