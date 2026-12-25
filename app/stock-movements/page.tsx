
"use client";

import {
  useCallback,
  useEffect,
  useMemo,
  useState,
} from "react";
import type { FormEvent } from "react";
import { useRouter } from "next/navigation";
import { keepChoice } from "@/lib/keep-choice";
import { createClient } from "@/lib/supabase/client";
import { roundQty } from "@/lib/bulk-price";
import { expiryState, NEAR_EXPIRY_DAYS } from "@/lib/expiry";
import { useBangkokToday } from "@/lib/use-today";

// ==========================================
// TYPES
// ==========================================

type Role = "owner" | "manager" | "purchasing" | "kitchen";

type MovementType = "PRODUCTION_OUT" | "WASTE_OUT";

type Ingredient = {
  id: string;
  name: string;
  base_unit_code: string;
  is_active: boolean;
};

type Warehouse = {
  id: string;
  name: string;
};

type Balance = {
  warehouse_id: string;
  ingredient_id: string;
  on_hand_qty_base: number;
};

type Lot = {
  id: string;
  warehouse_id: string;
  ingredient_id: string;
  lot_code: string;
  expiry_date: string;
  remaining_qty_base: number;
  unit_cost_base: number;
  received_at: string;
};

type Movement = {
  id: string;
  ingredient_id: string;
  warehouse_id: string;
  lot_id: string;
  movement_type: string;
  qty_delta_base: number;
  unit_cost_base: number;
  reference_type: string;
  reference_id: string;
  notes: string | null;
  created_at: string;
  // Read with the movement: the lot itself may be used up and no longer in the stock list.
  inventory_lots: { lot_code: string } | null;
};

type PreviewLot = {
  lot_code: string;
  expiry_date: string;
  allocated_qty: number;
};

const UNIT_LABELS: Record<string, string> = {
  g: "g",
  ml: "ml",
  pcs: "ชิ้น",
};

// ==========================================
// HELPERS
// ==========================================

function numberFormat(value: number) {
  return Number(value).toLocaleString("th-TH", {
    maximumFractionDigits: 3,
  });
}

function moneyFormat(value: number) {
  return new Intl.NumberFormat("th-TH", {
    style: "currency",
    currency: "THB",
    maximumFractionDigits: 2,
  }).format(value);
}

function getMovementLabel(type: string) {
  const labels: Record<string, string> = {
    PURCHASE_IN: "รับสินค้าเข้า",
    PRODUCTION_OUT: "เบิกใช้ผลิตอาหาร",
    WASTE_OUT: "บันทึกของเสีย",
    ADJUSTMENT_IN: "ปรับยอดเพิ่ม",
    ADJUSTMENT_OUT: "ปรับยอดลด",
    RETURN_IN: "รับคืน",
    TRANSFER_IN: "โอนเข้า",
    TRANSFER_OUT: "โอนออก",
  };

  return labels[type] ?? type;
}

// ==========================================
// MAIN PAGE
// ==========================================

export default function StockMovementsPage() {
  const router = useRouter();
  const supabase = useMemo(() => createClient(), []);

  // Account
  const [organizationId, setOrganizationId] = useState("");
  const [role, setRole] = useState<Role | null>(null);

  // Master data
  const [ingredients, setIngredients] = useState<Ingredient[]>([]);
  const [warehouses, setWarehouses] = useState<Warehouse[]>([]);

  // Inventory
  const [balances, setBalances] = useState<Balance[]>([]);
  const [lots, setLots] = useState<Lot[]>([]);
  const [movements, setMovements] = useState<Movement[]>([]);

  // Issue form
  const [warehouseId, setWarehouseId] = useState("");
  const [ingredientId, setIngredientId] = useState("");
  const [movementType, setMovementType] =
    useState<MovementType>("PRODUCTION_OUT");

  const [quantity, setQuantity] = useState("");
  const [reason, setReason] = useState("ใช้ประกอบอาหาร");

  // Stable request ID:
  // Reuse it if the server commits but the response is lost.
  const [requestKey, setRequestKey] = useState<string | null>(null);

  // UI
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [realtimeConnected, setRealtimeConnected] = useState(false);

  const [error, setError] = useState("");
  const [message, setMessage] = useState("");
  const [search, setSearch] = useState("");
  const [movementFilter, setMovementFilter] = useState("ALL");
  const today = useBangkokToday();

  const canIssue =
    role === "owner" ||
    role === "manager" ||
    role === "kitchen";

  // ========================================
  // LOAD INVENTORY
  // ========================================

  const refreshData = useCallback(
    async (orgId: string) => {
      const [balanceResult, lotResult, movementResult] =
        await Promise.all([
          supabase
            .from("inventory_balances")
            .select(
              "warehouse_id, ingredient_id, on_hand_qty_base"
            )
            .eq("organization_id", orgId),

          supabase
            .from("inventory_lots")
            .select(
              "id, warehouse_id, ingredient_id, lot_code, expiry_date, remaining_qty_base, unit_cost_base, received_at"
            )
            .eq("organization_id", orgId)
            .gt("remaining_qty_base", 0)
            .order("expiry_date", { ascending: true }),

          supabase
            .from("stock_movements")
            .select(
              "id, ingredient_id, warehouse_id, lot_id, movement_type, qty_delta_base, unit_cost_base, reference_type, reference_id, notes, created_at, inventory_lots(lot_code)"
            )
            .eq("organization_id", orgId)
            .order("created_at", { ascending: false })
            .limit(100),
        ]);

      if (!balanceResult.error) setBalances((balanceResult.data ?? []) as Balance[]);
      if (!lotResult.error) setLots((lotResult.data ?? []) as Lot[]);
      if (!movementResult.error) setMovements((movementResult.data ?? []) as unknown as Movement[]);

      // Only the lists failed. Said that way because this also runs right after an entry was saved.
      const failed = balanceResult.error ?? lotResult.error ?? movementResult.error;
      if (failed) {
        setError(`โหลดยอดล่าสุดไม่สำเร็จ รายการที่บันทึกไปแล้วยังอยู่ ไม่ต้องบันทึกซ้ำ ให้โหลดหน้าใหม่ (${failed.message})`);
      }
    },
    [supabase]
  );

  // ========================================
  // INITIALIZE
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

      const [ingredientResult, warehouseResult] =
        await Promise.all([
          supabase
            .from("ingredients")
            .select("id, name, base_unit_code, is_active")
            .eq("organization_id", orgId)
            .order("name"),

          supabase
            .from("warehouses")
            .select("id, name")
            .eq("organization_id", orgId)
            .eq("is_active", true)
            .order("name"),
        ]);

      if (cancelled) return;

      if (ingredientResult.error) {
        setError(ingredientResult.error.message);
      } else {
        const data = (ingredientResult.data ?? []) as Ingredient[];
        setIngredients(data);

        const active = data.filter((item) => item.is_active);
        setIngredientId((current) => current ? keepChoice(current, data) : keepChoice("", active));
      }

      if (warehouseResult.error) {
        setError(warehouseResult.error.message);
      } else {
        const data = (warehouseResult.data ?? []) as Warehouse[];
        setWarehouses(data);

        setWarehouseId((current) => keepChoice(current, data));
      }

      await refreshData(orgId);

      if (!cancelled) {
        setLoading(false);
      }
    }

    initialize();

    return () => {
      cancelled = true;
    };
  }, [supabase, router, refreshData]);

  // ========================================
  // REALTIME
  // ========================================

  useEffect(() => {
    if (!organizationId) return;

    const refresh = () => {
      void refreshData(organizationId);
    };

    const channel = supabase
      .channel("stock-movements-" + organizationId)
      .on(
        "postgres_changes",
        {
          event: "*",
          schema: "public",
          table: "inventory_balances",
          filter: "organization_id=eq." + organizationId,
        },
        refresh
      )
      .on(
        "postgres_changes",
        {
          event: "*",
          schema: "public",
          table: "inventory_lots",
          filter: "organization_id=eq." + organizationId,
        },
        refresh
      )
      .on(
        "postgres_changes",
        {
          event: "*",
          schema: "public",
          table: "stock_movements",
          filter: "organization_id=eq." + organizationId,
        },
        refresh
      )
      .subscribe((status) => {
        setRealtimeConnected(status === "SUBSCRIBED");
      });

    return () => {
      void supabase.removeChannel(channel);
    };
  }, [supabase, organizationId, refreshData]);

  // ========================================
  // SELECTED DATA
  // ========================================

  const selectedIngredient = ingredients.find(
    (item) => item.id === ingredientId
  );

  const selectedBalance = balances.find(
    (item) =>
      item.warehouse_id === warehouseId &&
      item.ingredient_id === ingredientId
  );

  const onHand = Number(
    selectedBalance?.on_hand_qty_base ?? 0
  );

  const selectedLots = useMemo(() => {
    return lots
      .filter(
        (lot) =>
          lot.warehouse_id === warehouseId &&
          lot.ingredient_id === ingredientId &&
          Number(lot.remaining_qty_base) > 0
      )
      .sort((a, b) => {
        const expiryCompare =
          a.expiry_date.localeCompare(b.expiry_date);

        if (expiryCompare !== 0) return expiryCompare;

        const receivedCompare =
          a.received_at.localeCompare(b.received_at);

        return receivedCompare || a.id.localeCompare(b.id);
      });
  }, [lots, warehouseId, ingredientId]);

  // Exclude expired stock from production.
  // Waste entries can include expired lots.
  const eligibleLots = useMemo(() => {
    if (movementType === "WASTE_OUT") {
      return selectedLots;
    }

    return selectedLots.filter(
      (lot) => lot.expiry_date >= today
    );
  }, [selectedLots, movementType, today]);

  // Rounded to the three decimals the database keeps: 421.053 + 1000 adds up to 1421.0529999999999 here, and the
  // last gram could not be written off.
  const eligibleQty = roundQty(eligibleLots.reduce(
    (sum, lot) => sum + Number(lot.remaining_qty_base),
    0
  ));

  const requestedQty = Number(quantity);

  const validQuantity =
    Number.isFinite(requestedQty) && requestedQty > 0;

  // FEFO preview only.
  // Actual allocations are always calculated and locked in PostgreSQL.
  const preview = useMemo(() => {
    if (!validQuantity) return [];

    let remaining = requestedQty;
    const result: PreviewLot[] = [];

    for (const lot of eligibleLots) {
      if (remaining <= 0) break;

      const take = Math.min(
        remaining,
        Number(lot.remaining_qty_base)
      );

      if (take > 0) {
        result.push({
          lot_code: lot.lot_code,
          expiry_date: lot.expiry_date,
          allocated_qty: take,
        });

        remaining = roundQty(remaining - take);
      }
    }

    return result;
  }, [eligibleLots, requestedQty, validQuantity]);

  const canSubmit =
    canIssue &&
    Boolean(warehouseId) &&
    Boolean(ingredientId) &&
    validQuantity &&
    quantity !== "" &&
    reason.trim().length > 0 &&
    eligibleQty >= requestedQty &&
    !saving;

  // ========================================
  // HANDLE ISSUE REQUEST
  // ========================================

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();

    setError("");
    setMessage("");

    if (!canSubmit) {
      setError("ข้อมูลไม่ครบ หรือวัตถุดิบที่ใช้ได้ไม่เพียงพอ");
      return;
    }

    // Keep the same ID when retrying an uncertain request.
    const idempotencyKey =
      requestKey ?? crypto.randomUUID();

    setRequestKey(idempotencyKey);
    setSaving(true);

    try {
      const { data, error: rpcError } = await supabase.rpc(
        "issue_stock",
        {
          p_warehouse_id: warehouseId,
          p_ingredient_id: ingredientId,
          p_qty_base: requestedQty,
          p_movement_type: movementType,
          p_reason: reason.trim(),
          p_idempotency_key: idempotencyKey,
        }
      );

      if (rpcError) {
        throw new Error(rpcError.message);
      }

      const result = data as {
        issue_id: string;
        duplicate: boolean;
        movement_count?: number;
      };

      setMessage(
        result.duplicate
          ? "รายการนี้ถูกบันทึกไปแล้ว ไม่มีการตัดสต๊อกซ้ำ"
          : `บันทึกสำเร็จ ตัดจาก ${result.movement_count ?? 0} ล็อต`
      );

      setQuantity("");
      setReason(
        movementType === "WASTE_OUT"
          ? ""
          : "ใช้ประกอบอาหาร"
      );

      setRequestKey(null);

      await refreshData(organizationId);

    } catch (err) {
      setError(
        err instanceof Error
          ? "บันทึกไม่สำเร็จ: " + err.message
          : "เกิดข้อผิดพลาดที่ไม่ทราบสาเหตุ"
      );

      // Do not clear requestKey after an uncertain error.
      // Retrying can safely reuse the same key.
    } finally {
      setSaving(false);
    }
  }

  // ========================================
  // MOVEMENT FILTER
  // ========================================

  const filteredMovements = useMemo(() => {
    const keyword = search.trim().toLowerCase();

    return movements.filter((item) => {
      const matchesType =
        movementFilter === "ALL" ||
        item.movement_type === movementFilter;

      const ingredient = ingredients.find(
        (i) => i.id === item.ingredient_id
      );

      const searchText = [
        ingredient?.name ?? "",
        item.inventory_lots?.lot_code ?? "",
        item.notes ?? "",
        item.reference_id,
      ]
        .join(" ")
        .toLowerCase();

      return (
        matchesType &&
        searchText.includes(keyword)
      );
    });
  }, [movements, ingredients, search, movementFilter]);

  const totalIngredientsInStock = balances.filter(
    (item) => Number(item.on_hand_qty_base) > 0
  ).length;

  const nearExpiryLots = lots.filter((lot) => expiryState(lot.expiry_date, today) === "near").length;
  const expiredLots = lots.filter((lot) => expiryState(lot.expiry_date, today) === "expired").length;

  const getIngredient = (id: string) =>
    ingredients.find((item) => item.id === id);

  /** Items with stock left in the chosen warehouse, also switched-off ones: what is left must still be written off. */
  const hasStock = (id: string) => balances.some((item) =>
    item.ingredient_id === id && item.warehouse_id === warehouseId && Number(item.on_hand_qty_base) > 0);

  // ========================================
  // LOADING
  // ========================================

  if (loading) {
    return (
      <main className="min-h-screen bg-[#F5F7FB] p-6 text-slate-800">
        <div className="mx-auto max-w-6xl rounded-xl border border-slate-200 bg-white p-8 text-center">
          กำลังโหลดประวัติสต๊อก...
        </div>
      </main>
    );
  }

  // ========================================
  // UI
  // ========================================

  return (
    <main className="min-h-screen bg-[#F5F7FB] p-4 text-slate-800 sm:p-6">
      <div className="mx-auto max-w-7xl space-y-6">

        {/* HEADER */}
        <header className="lablarr-page-header flex flex-col justify-between gap-4 sm:flex-row sm:items-center">
          <div>
            <p className="text-xs font-medium tracking-wide text-slate-500">
              ลับแล · คลังสินค้า
            </p>

            <h1 className="mt-2 text-2xl font-bold text-emerald-950">
              ประวัติและการเบิกวัตถุดิบ
            </h1>

            <p className="mt-1 text-sm text-slate-500">
              ดูประวัติการเคลื่อนไหวและบันทึกการเบิกตาม FEFO
            </p>
          </div>

          <div className="flex items-center gap-2 self-start rounded-full border border-slate-200 bg-white px-3 py-2 text-xs">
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
              : "กำลังเชื่อมต่อ"}
          </div>
        </header>

        {/* ALERTS */}
        {error && (
          <div
            role="alert"
            className="rounded-lg border border-red-200 bg-red-50 p-4 text-sm text-red-800"
          >
            {error}
          </div>
        )}

        {message && (
          <div
            role="status"
            className="rounded-lg border border-green-200 bg-green-50 p-4 text-sm text-green-800"
          >
            {message}
          </div>
        )}

        {/* SUMMARY */}
        <section className="grid grid-cols-1 gap-4 sm:grid-cols-3">
          <SummaryCard
            title="วัตถุดิบที่มีสต๊อก"
            value={totalIngredientsInStock}
            description="จำนวนคู่คลังและวัตถุดิบที่มียอดมากกว่า 0"
          />

          <SummaryCard
            title="ล็อตใกล้หมดอายุ"
            value={nearExpiryLots}
            description={`ยังมีของเหลือ และจะหมดอายุใน ${NEAR_EXPIRY_DAYS} วัน${expiredLots > 0 ? ` · หมดอายุแล้วอีก ${expiredLots} ล็อต` : ""}`}
            warning={nearExpiryLots + expiredLots > 0}
          />

          <SummaryCard
            title="ประวัติการเคลื่อนไหว"
            value={movements.length}
            description="แสดงรายการล่าสุดไม่เกิน 100 รายการ"
          />
        </section>

        {/* ISSUE FORM */}
        <section className="rounded-xl border border-slate-200 bg-white p-5 shadow-sm">
          <div className="mb-5">
            <h2 className="text-lg font-semibold text-slate-900">
              บันทึกการเบิกวัตถุดิบ
            </h2>

            <p className="mt-1 text-sm text-slate-500">
              ระบบจะเลือกล็อตตามวันหมดอายุโดยอัตโนมัติ
            </p>
          </div>

          {!canIssue ? (
            <div className="rounded-lg bg-amber-50 p-4 text-sm text-amber-800">
              บัญชีนี้สามารถดูประวัติได้ แต่ไม่มีสิทธิ์เบิกวัตถุดิบ
            </div>
          ) : (
            <form
              onSubmit={handleSubmit}
              className="space-y-5"
            >
              {/* TYPE */}
              <div>
                <label className="mb-2 block text-sm font-medium">
                  ประเภทการเบิก
                </label>

                <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                  <button
                    type="button"
                    onClick={() => {
                      setMovementType("PRODUCTION_OUT");
                      setReason("ใช้ประกอบอาหาร");
                      setRequestKey(null);
                      setError("");
                    }}
                    className={
                      "rounded-lg border p-4 text-left transition " +
                      (movementType === "PRODUCTION_OUT"
                        ? "border-emerald-700 bg-emerald-50 ring-1 ring-emerald-700"
                        : "border-slate-200 bg-white hover:bg-slate-50")
                    }
                  >
                    <p className="font-semibold text-slate-900">
                      เบิกใช้ผลิตอาหาร
                    </p>

                    <p className="mt-1 text-xs text-slate-500">
                      ตัดจากล็อตที่ยังไม่หมดอายุ
                    </p>
                  </button>

                  <button
                    type="button"
                    onClick={() => {
                      setMovementType("WASTE_OUT");
                      setReason("");
                      setRequestKey(null);
                      setError("");
                    }}
                    className={
                      "rounded-lg border p-4 text-left transition " +
                      (movementType === "WASTE_OUT"
                        ? "border-amber-500 bg-amber-50 ring-1 ring-amber-500"
                        : "border-slate-200 bg-white hover:bg-slate-50")
                    }
                  >
                    <p className="font-semibold text-slate-900">
                      บันทึกของเสีย
                    </p>

                    <p className="mt-1 text-xs text-slate-500">
                      รองรับของเสียจากล็อตที่หมดอายุแล้วด้วย
                    </p>
                  </button>
                </div>
              </div>

              {/* WAREHOUSE AND INGREDIENT */}
              <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
                <div>
                  <label className="mb-1.5 block text-sm font-medium">
                    คลังสินค้า
                  </label>

                  <select
                    required
                    value={warehouseId}
                    onChange={(e) => {
                      setWarehouseId(e.target.value);
                      setRequestKey(null);
                    }}
                    className="w-full rounded-lg border border-slate-300 bg-white px-3 py-3 text-sm"
                  >
                    <option value="">เลือกคลัง</option>

                    {warehouses.map((item) => (
                      <option key={item.id} value={item.id}>
                        {item.name}
                      </option>
                    ))}
                  </select>
                </div>

                <div>
                  <label className="mb-1.5 block text-sm font-medium">
                    วัตถุดิบ
                  </label>

                  <select
                    required
                    value={ingredientId}
                    onChange={(e) => {
                      setIngredientId(e.target.value);
                      setQuantity("");
                      setRequestKey(null);
                    }}
                    className="w-full rounded-lg border border-slate-300 bg-white px-3 py-3 text-sm"
                  >
                    <option value="">เลือกวัตถุดิบ</option>

                    {ingredients.map((item) => (
                      <option
                        key={item.id}
                        value={item.id}
                        disabled={!item.is_active && !hasStock(item.id)}
                      >
                        {item.name}
                        {!item.is_active ? " (ปิดใช้งาน)" : ""}
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              {/* STOCK SUMMARY */}
              {selectedIngredient && (
                <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                  <div className="rounded-lg border border-slate-200 bg-slate-50 p-4">
                    <p className="text-xs text-slate-500">
                      ยอดคงเหลือทั้งหมด
                    </p>

                    <p className="mt-1 text-2xl font-bold text-slate-900">
                      {numberFormat(onHand)}{" "}
                      {UNIT_LABELS[selectedIngredient.base_unit_code]}
                    </p>
                  </div>

                  <div className="rounded-lg border border-slate-200 bg-emerald-50 p-4">
                    <p className="text-xs text-emerald-800">
                      ปริมาณที่เบิกได้ตามประเภท
                    </p>

                    <p className="mt-1 text-2xl font-bold text-emerald-950">
                      {numberFormat(eligibleQty)}{" "}
                      {UNIT_LABELS[selectedIngredient.base_unit_code]}
                    </p>
                  </div>
                </div>
              )}

              {/* QUANTITY */}
              <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
                <div>
                  <label className="mb-1.5 block text-sm font-medium">
                    จำนวนที่ต้องการเบิก
                  </label>

                  <input
                    type="number"
                    min="0.001"
                    step="0.001"
                    required
                    value={quantity}
                    onChange={(e) => {
                      setQuantity(e.target.value);
                      setRequestKey(null);
                    }}
                    placeholder="เช่น 500"
                    className="w-full rounded-lg border border-slate-300 px-3 py-3 text-sm"
                  />

                  {selectedIngredient && (
                    <p className="mt-1 text-xs text-slate-500">
                      หน่วย: {UNIT_LABELS[selectedIngredient.base_unit_code]}
                    </p>
                  )}
                </div>

                <div>
                  <label className="mb-1.5 block text-sm font-medium">
                    เหตุผล / รายละเอียด
                  </label>

                  <input
                    required
                    maxLength={500}
                    value={reason}
                    onChange={(e) => {
                      setReason(e.target.value);
                      setRequestKey(null);
                    }}
                    placeholder={
                      movementType === "WASTE_OUT"
                        ? "เช่น วัตถุดิบเสียจากอุณหภูมิไม่เหมาะสม"
                        : "เช่น ใช้ประกอบอาหาร"
                    }
                    className="w-full rounded-lg border border-slate-300 px-3 py-3 text-sm"
                  />
                </div>
              </div>

              {/* FEFO PREVIEW */}
              {validQuantity && (
                <div className="rounded-xl border border-slate-200 p-4">
                  <h3 className="font-semibold text-slate-900">
                    ตัวอย่างการจัดสรรล็อตตาม FEFO
                  </h3>

                  <p className="mt-1 text-xs text-slate-500">
                    เป็นตัวอย่างจากยอดที่โหลดมา การจัดสรรจริงจะตรวจสอบและล็อกล็อตในฐานข้อมูลอีกครั้ง
                  </p>

                  {eligibleQty < requestedQty ? (
                    <p className="mt-3 rounded-lg bg-red-50 p-3 text-sm text-red-700">
                      วัตถุดิบที่ใช้ได้ไม่เพียงพอ ขาด{" "}
                      {numberFormat(requestedQty - eligibleQty)}{" "}
                      {selectedIngredient
                        ? UNIT_LABELS[selectedIngredient.base_unit_code]
                        : ""}
                    </p>
                  ) : (
                    <div className="mt-3 space-y-2">
                      {preview.map((item, index) => (
                        <div
                          key={index}
                          className="flex flex-col justify-between gap-1 rounded-lg bg-slate-50 p-3 sm:flex-row sm:items-center"
                        >
                          <div>
                            <p className="font-medium text-slate-900">
                              {item.lot_code}
                            </p>

                            <p className="text-xs text-slate-500">
                              หมดอายุ{" "}
                              {new Date(
                                item.expiry_date + "T00:00:00"
                              ).toLocaleDateString("th-TH")}
                            </p>
                          </div>

                          <p className="font-semibold text-slate-900">
                            −{numberFormat(item.allocated_qty)}
                          </p>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              )}

              {/* SUBMIT */}
              <button
                type="submit"
                disabled={!canSubmit}
                className="w-full rounded-lg bg-emerald-800 px-6 py-3 font-semibold text-white hover:bg-emerald-900 disabled:cursor-not-allowed disabled:opacity-50 sm:w-auto"
              >
                {saving
                  ? "กำลังบันทึก..."
                  : movementType === "WASTE_OUT"
                  ? "ยืนยันบันทึกของเสีย"
                  : "ยืนยันเบิกวัตถุดิบ"}
              </button>
            </form>
          )}
        </section>

        {/* CURRENT STOCK */}
        <section className="rounded-xl border border-slate-200 bg-white p-5 shadow-sm">
          <h2 className="text-lg font-semibold text-slate-900">
            สต๊อกคงเหลือ
          </h2>

          <p className="mt-1 text-sm text-slate-500">
            แสดงยอดแยกตามคลังและวัตถุดิบ
          </p>

          {balances.length === 0 ? (
            <div className="mt-5 rounded-lg border border-dashed border-slate-300 p-8 text-center text-sm text-slate-500">
              ยังไม่มีข้อมูลสต๊อก
            </div>
          ) : (
            <div className="mt-4 overflow-x-auto">
              <table className="w-full min-w-[550px] text-left text-sm">
                <thead>
                  <tr className="border-b bg-slate-50 text-slate-500">
                    <th className="px-3 py-3">คลัง</th>
                    <th className="px-3 py-3">วัตถุดิบ</th>
                    <th className="px-3 py-3">คงเหลือ</th>
                    <th className="px-3 py-3">หน่วย</th>
                  </tr>
                </thead>

                <tbody>
                  {balances.map((item) => {
                    const ingredient = getIngredient(item.ingredient_id);

                    return (
                      <tr
                        key={item.warehouse_id + item.ingredient_id}
                        className="border-b last:border-0"
                      >
                        <td className="px-3 py-3">
                          {warehouses.find(
                            (w) => w.id === item.warehouse_id
                          )?.name ?? "-"}
                        </td>

                        <td className="px-3 py-3 font-medium">
                          {ingredient?.name ?? "ไม่พบวัตถุดิบ"}
                        </td>

                        <td className="px-3 py-3 font-semibold">
                          {numberFormat(
                            Number(item.on_hand_qty_base)
                          )}
                        </td>

                        <td className="px-3 py-3 text-slate-500">
                          {ingredient
                            ? UNIT_LABELS[ingredient.base_unit_code]
                            : ""}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </section>

        {/* MOVEMENT HISTORY */}
        <section className="rounded-xl border border-slate-200 bg-white p-5 shadow-sm">
          <div className="mb-5">
            <h2 className="text-lg font-semibold text-slate-900">
              ประวัติ Stock Movement
            </h2>

            <p className="mt-1 text-sm text-slate-500">
              แสดงรายการเคลื่อนไหวล่าสุดไม่เกิน 100 รายการ
            </p>
          </div>

          <div className="mb-4 grid grid-cols-1 gap-3 sm:grid-cols-2">
            <input
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="ค้นหาวัตถุดิบ Lot หรือเหตุผล..."
              className="w-full rounded-lg border border-slate-300 px-3 py-2.5 text-sm"
            />

            <select
              value={movementFilter}
              onChange={(e) => setMovementFilter(e.target.value)}
              className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2.5 text-sm"
            >
              <option value="ALL">ทุกประเภท</option>
              <option value="PURCHASE_IN">รับสินค้าเข้า</option>
              <option value="PRODUCTION_OUT">เบิกใช้ผลิตอาหาร</option>
              <option value="WASTE_OUT">ของเสีย</option>
              <option value="ADJUSTMENT_IN">ปรับยอดเพิ่ม</option>
              <option value="ADJUSTMENT_OUT">ปรับยอดลด</option>
            </select>
          </div>

          {filteredMovements.length === 0 ? (
            <div className="rounded-lg border border-dashed border-slate-300 p-8 text-center text-sm text-slate-500">
              ไม่พบประวัติการเคลื่อนไหว
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full min-w-[780px] text-left text-sm">
                <thead>
                  <tr className="border-b bg-slate-50 text-slate-500">
                    <th className="px-3 py-3">วันที่</th>
                    <th className="px-3 py-3">วัตถุดิบ</th>
                    <th className="px-3 py-3">Lot</th>
                    <th className="px-3 py-3">ประเภท</th>
                    <th className="px-3 py-3">จำนวน</th>
                    <th className="px-3 py-3">ต้นทุน</th>
                    <th className="px-3 py-3">เหตุผล</th>
                  </tr>
                </thead>

                <tbody>
                  {filteredMovements.map((item) => {
                    const ingredient = getIngredient(item.ingredient_id);
                    const isIncoming =
                      Number(item.qty_delta_base) > 0;

                    return (
                      <tr
                        key={item.id}
                        className="border-b last:border-0 hover:bg-slate-50"
                      >
                        <td className="px-3 py-3 whitespace-nowrap">
                          {new Date(item.created_at).toLocaleString("th-TH", {
                            dateStyle: "short",
                            timeStyle: "short",
                            timeZone: "Asia/Bangkok",
                          })}
                        </td>

                        <td className="px-3 py-3 font-medium">
                          {ingredient?.name ?? "-"}
                        </td>

                        <td className="px-3 py-3">
                          {item.inventory_lots?.lot_code ?? "-"}
                        </td>

                        <td className="px-3 py-3">
                          {getMovementLabel(item.movement_type)}
                        </td>

                        <td
                          className={
                            "px-3 py-3 font-semibold " +
                            (isIncoming
                              ? "text-green-700"
                              : "text-red-700")
                          }
                        >
                          {isIncoming ? "+" : ""}
                          {numberFormat(Number(item.qty_delta_base))}
                        </td>

                        <td className="px-3 py-3">
                          {moneyFormat(
                            Math.abs(Number(item.qty_delta_base)) *
                              Number(item.unit_cost_base)
                          )}
                        </td>

                        <td className="px-3 py-3 max-w-[200px] truncate">
                          {item.notes || "-"}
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
// SUMMARY CARD
// ==========================================

function SummaryCard({
  title,
  value,
  description,
  warning = false,
}: {
  title: string;
  value: number;
  description: string;
  warning?: boolean;
}) {
  return (
    <div className="rounded-xl border border-slate-200 bg-white p-5 shadow-sm">
      <p className="text-sm font-medium text-slate-500">
        {title}
      </p>

      <p
        className={
          "mt-2 text-3xl font-bold " +
          (warning ? "text-amber-600" : "text-slate-900")
        }
      >
        {value.toLocaleString("th-TH")}
      </p>

      <p className="mt-1 text-xs text-slate-400">
        {description}
      </p>
    </div>
  );
}
