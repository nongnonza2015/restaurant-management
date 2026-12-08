
"use client";

import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { createClient } from "@/lib/supabase/client";
import { StockCountForm } from "./stock-count-form";

// =====================================================
// TYPES
// =====================================================

type Role = "owner" | "manager" | "purchasing" | "kitchen";

type Ingredient = {
  id: string;
  name: string;
  sku: string | null;
  category_id: string | null;
  base_unit_code: string;
  min_stock_qty: number;
  is_active: boolean;
};

type Category = {
  id: string;
  name: string;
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
  received_qty_base: number;
  remaining_qty_base: number;
  unit_cost_base: number;
  received_at: string;
};

type Movement = {
  id: string;
  warehouse_id: string;
  ingredient_id: string;
  lot_id: string;
  movement_type: string;
  qty_delta_base: number;
  unit_cost_base: number;
  notes: string | null;
  created_at: string;
};

type InventoryRow = {
  key: string;
  ingredient: Ingredient;
  warehouse: Warehouse;
  onHand: number;
  usable: number;
  expired: number;
  minimum: number;
  usableValue: number;
  isLow: boolean;
  isMismatch: boolean;
};

// =====================================================
// HELPERS
// =====================================================

const UNIT_LABELS: Record<string, string> = {
  g: "g",
  ml: "ml",
  pcs: "ชิ้น",
};

function formatQty(value: number) {
  return Number(value).toLocaleString("th-TH", {
    maximumFractionDigits: 3,
  });
}

function formatTHB(value: number) {
  return new Intl.NumberFormat("th-TH", {
    style: "currency",
    currency: "THB",
    maximumFractionDigits: 2,
  }).format(value);
}

function getBangkokToday() {
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Bangkok",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",

  }).format(new Date());
}

function addDays(dateString: string, days: number) {
  const [year, month, day] = dateString.split("-").map(Number);

  return new Date(
    Date.UTC(year, month - 1, day + days)
  )
    .toISOString()
    .slice(0, 10);
}

function formatDate(dateString: string) {
  return new Date(dateString + "T00:00:00").toLocaleDateString(
    "th-TH",
    {
      day: "numeric",
      month: "short",
      year: "numeric",
    }
  );
}

function formatDateTime(value: string) {
  return new Date(value).toLocaleString("th-TH", {
    dateStyle: "short",
    timeStyle: "short",
    timeZone: "Asia/Bangkok",
  });
}

function movementLabel(type: string) {
  const labels: Record<string, string> = {
    PURCHASE_IN: "รับสินค้าเข้า",
    PRODUCTION_OUT: "เบิกผลิต",
    WASTE_OUT: "ของเสีย",
    ADJUSTMENT_IN: "ปรับยอดเพิ่ม",
    ADJUSTMENT_OUT: "ปรับยอดลด",
    RETURN_IN: "รับคืน",
    TRANSFER_IN: "โอนเข้า",
    TRANSFER_OUT: "โอนออก",
  };

  return labels[type] ?? type;
}

// =====================================================
// MAIN PAGE
// =====================================================

export default function InventoryDashboardPage() {
  const router = useRouter();

  const supabase = useMemo(() => createClient(), []);

  // Account
  const [organizationId, setOrganizationId] = useState("");
  const [role, setRole] = useState<Role | null>(null);
  const [countRow, setCountRow] = useState<InventoryRow | null>(null);
  const [countMessage, setCountMessage] = useState("");
  const countTrigger = useRef<HTMLButtonElement>(null);
  const countUnit = countRow?.ingredient.base_unit_code ?? "";

  // Master data
  const [ingredients, setIngredients] = useState<Ingredient[]>([]);
  const [categories, setCategories] = useState<Category[]>([]);
  const [warehouses, setWarehouses] = useState<Warehouse[]>([]);

  // Inventory data
  const [balances, setBalances] = useState<Balance[]>([]);
  const [lots, setLots] = useState<Lot[]>([]);
  const [movements, setMovements] = useState<Movement[]>([]);

  // UI
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [realtimeConnected, setRealtimeConnected] = useState(false);

  const [error, setError] = useState("");
  const [lastUpdated, setLastUpdated] = useState("");
  const [today, setToday] = useState("");
  

  // Filters
  const [search, setSearch] = useState("");
  const [warehouseFilter, setWarehouseFilter] = useState("ALL");
  const [statusFilter, setStatusFilter] = useState("ALL");

  // Permission
  const isOwnerOrManager =
    role === "owner" || role === "manager";
    // Get current Bangkok date after client mount.
// This avoids unstable Date reads during prerendering.
useEffect(() => {
  setToday(getBangkokToday());
}, []);

  // ===================================================
  // LOAD DASHBOARD
  // ===================================================

  const loadDashboard = useCallback(
    async (orgId: string, showLoading = false) => {
      if (showLoading) {
        setRefreshing(true);
      }

      setError("");

      const [
        ingredientResult,
        categoryResult,
        warehouseResult,
        balanceResult,
        lotResult,
        movementResult,
      ] = await Promise.all([
        supabase
          .from("ingredients")
          .select(
            "id, name, sku, category_id, base_unit_code, min_stock_qty, is_active"
          )
          .eq("organization_id", orgId)
          .order("name"),

        supabase
          .from("ingredient_categories")
          .select("id, name")
          .eq("organization_id", orgId)
          .eq("is_active", true)
          .order("name"),

        supabase
          .from("warehouses")
          .select("id, name")
          .eq("organization_id", orgId)
          .eq("is_active", true)
          .order("name"),

        supabase
          .from("inventory_balances")
          .select(
            "warehouse_id, ingredient_id, on_hand_qty_base"
          )
          .eq("organization_id", orgId),

        supabase
          .from("inventory_lots")
          .select(
            "id, warehouse_id, ingredient_id, lot_code, expiry_date, received_qty_base, remaining_qty_base, unit_cost_base, received_at"
          )
          .eq("organization_id", orgId)
          .gt("remaining_qty_base", 0)
          .order("expiry_date", { ascending: true }),

        supabase
          .from("stock_movements")
          .select(
            "id, warehouse_id, ingredient_id, lot_id, movement_type, qty_delta_base, unit_cost_base, notes, created_at"
          )
          .eq("organization_id", orgId)
          .order("created_at", { ascending: false })
          .limit(20),
      ]);

      const firstError =
        ingredientResult.error ??
        categoryResult.error ??
        warehouseResult.error ??
        balanceResult.error ??
        lotResult.error ??
        movementResult.error;

      if (firstError) {
        setError("โหลดข้อมูล Dashboard ไม่สำเร็จ: " + firstError.message);
      } else {
        setIngredients((ingredientResult.data ?? []) as Ingredient[]);
        setCategories((categoryResult.data ?? []) as Category[]);
        setWarehouses((warehouseResult.data ?? []) as Warehouse[]);
        setBalances((balanceResult.data ?? []) as Balance[]);
        setLots((lotResult.data ?? []) as Lot[]);
        setMovements((movementResult.data ?? []) as Movement[]);
        setLastUpdated(new Date().toISOString());
      }

      setRefreshing(false);
    },
    [supabase]
  );

  // ===================================================
  // INITIALIZE
  // ===================================================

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

      await loadDashboard(orgId);

      if (!cancelled) {
        setLoading(false);
      }
    }

    initialize();

    return () => {
      cancelled = true;
    };
  }, [supabase, router, loadDashboard]);

  // ===================================================
  // REALTIME
  // ===================================================

  useEffect(() => {
    if (!organizationId) return;

    const channel = supabase
      .channel("inventory-dashboard-" + organizationId)
      .on(
        "postgres_changes",
        {
          event: "*",
          schema: "public",
          table: "inventory_balances",
          filter: "organization_id=eq." + organizationId,
        },
        () => {
          void loadDashboard(organizationId);
        }
      )
      .on(
        "postgres_changes",
        {
          event: "*",
          schema: "public",
          table: "inventory_lots",
          filter: "organization_id=eq." + organizationId,
        },
        () => {
          void loadDashboard(organizationId);
        }
      )
      .on(
        "postgres_changes",
        {
          event: "*",
          schema: "public",
          table: "stock_movements",
          filter: "organization_id=eq." + organizationId,
        },
        () => {
          void loadDashboard(organizationId);
        }
      )
      .subscribe((status) => {
        setRealtimeConnected(status === "SUBSCRIBED");
      });

    return () => {
      void supabase.removeChannel(channel);
    };
  }, [supabase, organizationId, loadDashboard]);

  // ===================================================
  // DERIVED INVENTORY DATA
  // ===================================================

  const expiryLimit = today
  ? addDays(today, 7)
  : "";

  const inventoryRows = useMemo(() => {
    const rows: InventoryRow[] = [];

    for (const warehouse of warehouses) {
      for (const ingredient of ingredients) {
        if (!ingredient.is_active) continue;

        const balance = balances.find(
          (item) =>
            item.warehouse_id === warehouse.id &&
            item.ingredient_id === ingredient.id
        );

        const ingredientLots = lots.filter(
          (lot) =>
            lot.warehouse_id === warehouse.id &&
            lot.ingredient_id === ingredient.id
        );

        const onHand = Number(
          balance?.on_hand_qty_base ?? 0
        );

        const usable = ingredientLots
          .filter((lot) => lot.expiry_date >= today)
          .reduce(
            (sum, lot) =>
              sum + Number(lot.remaining_qty_base),
            0
          );

        const expired = ingredientLots
          .filter((lot) => lot.expiry_date < today)
          .reduce(
            (sum, lot) =>
              sum + Number(lot.remaining_qty_base),
            0
          );

        const totalLotRemaining =
          usable + expired;

        const minimum = Number(
          ingredient.min_stock_qty ?? 0
        );

        const usableValue = ingredientLots
          .filter((lot) => lot.expiry_date >= today)
          .reduce(
            (sum, lot) =>
              sum +
              Number(lot.remaining_qty_base) *
                Number(lot.unit_cost_base),
            0
          );

        rows.push({
          key: warehouse.id + "-" + ingredient.id,
          ingredient,
          warehouse,
          onHand,
          usable,
          expired,
          minimum,
          usableValue,
          isLow: minimum > 0 && usable <= minimum,
          isMismatch:
            Math.abs(onHand - totalLotRemaining) > 0.001,
        });
      }
    }

    return rows;
  }, [
    warehouses,
    ingredients,
    balances,
    lots,
    today,
  ]);

  // ===================================================
  // ALERTS
  // ===================================================

  const expiredLots = useMemo(
    () =>
      lots.filter(
        (lot) =>
          lot.remaining_qty_base > 0 &&
          lot.expiry_date < today
      ),
    [lots, today]
  );

  const expiringLots = useMemo(
    () =>
      lots.filter(
        (lot) =>
          lot.remaining_qty_base > 0 &&
          lot.expiry_date >= today &&
          lot.expiry_date <= expiryLimit
      ),
    [lots, today, expiryLimit]
  );

  const lowStockRows = inventoryRows.filter(
    (row) => row.isLow
  );

  const mismatchRows = inventoryRows.filter(
    (row) => row.isMismatch
  );

  const usableStockValue = inventoryRows.reduce(
    (sum, row) => sum + row.usableValue,
    0
  );

  const activeIngredientCount = ingredients.filter(
    (item) => item.is_active
  ).length;

  // ===================================================
  // FILTER INVENTORY TABLE
  // ===================================================

  const filteredRows = useMemo(() => {
    const keyword = search.trim().toLowerCase();

    return inventoryRows.filter((row) => {
      const matchesSearch = [
        row.ingredient.name,
        row.ingredient.sku ?? "",
        row.warehouse.name,
        categories.find(
          (cat) => cat.id === row.ingredient.category_id
        )?.name ?? "",
      ]
        .join(" ")
        .toLowerCase()
        .includes(keyword);

      const matchesWarehouse =
        warehouseFilter === "ALL" ||
        row.warehouse.id === warehouseFilter;

      let matchesStatus = true;

      if (statusFilter === "LOW") {
        matchesStatus = row.isLow;
      } else if (statusFilter === "EXPIRED") {
        matchesStatus = row.expired > 0;
      } else if (statusFilter === "HEALTHY") {
        matchesStatus =
          !row.isLow &&
          row.expired === 0 &&
          !row.isMismatch;
      }

      return (
        matchesSearch &&
        matchesWarehouse &&
        matchesStatus
      );
    });
  }, [
    inventoryRows,
    categories,
    search,
    warehouseFilter,
    statusFilter,
  ]);

  // ===================================================
  // HELPERS
  // ===================================================

  function getLotIngredientName(ingredientId: string) {
    return (
      ingredients.find(
        (item) => item.id === ingredientId
      )?.name ?? "ไม่พบวัตถุดิบ"
    );
  }

  function getLotWarehouseName(warehouseId: string) {
    return (
      warehouses.find(
        (item) => item.id === warehouseId
      )?.name ?? "ไม่พบคลัง"
    );
  }

  function closeStockCount() {
    setCountRow(null);
    requestAnimationFrame(() => countTrigger.current?.focus());
  }

  // ===================================================
  // LOADING
  // ===================================================

  if (loading || !today) {
  return (
      <main className="min-h-screen bg-[#F5F7FB] p-6 text-slate-800">
        <div className="mx-auto max-w-7xl rounded-xl border border-slate-200 bg-white p-8 text-center">
          กำลังโหลด Inventory Dashboard...
        </div>
      </main>
    );
  }

  // ===================================================
  // MAIN UI
  // ===================================================

  return (
    <main className="min-h-screen bg-[#F5F7FB] p-4 text-slate-800 sm:p-6">
      <div className="mx-auto max-w-7xl space-y-6">

        {/* HEADER */}
        <header className="flex flex-col justify-between gap-4 sm:flex-row sm:items-center">
          <div>
            <p className="text-xs font-medium tracking-wide text-slate-500">
              RESTAURANT MANAGEMENT / INVENTORY
            </p>

            <h1 className="mt-2 text-2xl font-bold text-slate-900">
              ภาพรวมคลังวัตถุดิบ
            </h1>

            <p className="mt-1 text-sm text-slate-500">
              ตรวจสอบยอดคงเหลือ ล็อต และการแจ้งเตือน
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <span className="inline-flex items-center gap-2 rounded-full border border-slate-200 bg-white px-3 py-2 text-xs">
              <span
                className={
                  "h-2 w-2 rounded-full " +
                  (realtimeConnected
                    ? "bg-green-500"
                    : "bg-amber-500")
                }
              />
              {realtimeConnected
                ? "Realtime Connected"
                : "กำลังเชื่อมต่อ"}
            </span>

            <button
              type="button"
              onClick={() =>
                organizationId &&
                void loadDashboard(organizationId, true)
              }
              disabled={refreshing}
              className="rounded-lg border border-slate-300 bg-white px-4 py-2 text-sm font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-50"
            >
              {refreshing ? "กำลังโหลด..." : "รีเฟรชข้อมูล"}
            </button>
          </div>
        </header>

        {/* ERROR */}
        {error && (
          <div
            role="alert"
            className="rounded-lg border border-red-200 bg-red-50 p-4 text-sm text-red-800"
          >
            {error}
          </div>
        )}

        {/* KPI CARDS */}
        <section className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-5">
          <SummaryCard
            title="วัตถุดิบที่เปิดใช้งาน"
            value={activeIngredientCount.toLocaleString("th-TH")}
            description="รายการทั้งหมดในร้าน"
          />

          <SummaryCard
            title="ต่ำกว่าขั้นต่ำ"
            value={lowStockRows.length.toLocaleString("th-TH")}
            description="ถึงระดับที่ควรพิจารณาสั่งซื้อ"
            color="amber"
          />

          <SummaryCard
            title="ล็อตใกล้หมดอายุ"
            value={expiringLots.length.toLocaleString("th-TH")}
            description="ภายใน 7 วัน"
            color="amber"
          />

          <SummaryCard
            title="ล็อตหมดอายุ"
            value={expiredLots.length.toLocaleString("th-TH")}
            description="ยังมีวัตถุดิบเหลือในล็อต"
            color="red"
          />

          <SummaryCard
            title="มูลค่าสต๊อกที่ยังใช้ได้"
            value={formatTHB(usableStockValue)}
            description="ประมาณการจากต้นทุนรายล็อต"
            color="blue"
          />
        </section>

        {/* QUICK LINKS */}
        <section className="grid grid-cols-1 gap-3 sm:grid-cols-3">
          <QuickLink
            href="/ingredients"
            title="จัดการวัตถุดิบ"
            description="เพิ่มและแก้ไขรายการวัตถุดิบ"
          />

          <QuickLink
            href="/stock-receiving"
            title="รับสินค้าเข้า"
            description="บันทึกรับซื้อและสร้างล็อตใหม่"
          />

          <QuickLink
            href="/stock-movements"
            title="เบิกวัตถุดิบ"
            description="เบิกใช้และตรวจสอบประวัติ"
          />
        </section>

        {/* ALERTS */}
        <section className="grid grid-cols-1 gap-4 xl:grid-cols-2">

          {/* EXPIRED */}
          <div className="rounded-xl border border-red-200 bg-white p-5 shadow-sm">
            <div className="flex items-center justify-between gap-2">
              <div>
                <h2 className="font-semibold text-slate-900">
                  ล็อตหมดอายุ
                </h2>
                <p className="mt-1 text-xs text-slate-500">
                  ต้องแยกออกจากวัตถุดิบที่พร้อมผลิต
                </p>
              </div>

              <span className="rounded-full bg-red-50 px-3 py-1 text-xs font-semibold text-red-700">
                {expiredLots.length} ล็อต
              </span>
            </div>

            {expiredLots.length === 0 ? (
              <p className="mt-5 rounded-lg bg-green-50 p-4 text-sm text-green-700">
                ไม่พบล็อตหมดอายุที่ยังมีสินค้าเหลือ
              </p>
            ) : (
              <div className="mt-4 space-y-3">
                {expiredLots.slice(0, 6).map((lot) => (
                  <div
                    key={lot.id}
                    className="flex flex-col justify-between gap-2 rounded-lg bg-red-50 p-3 sm:flex-row sm:items-center"
                  >
                    <div>
                      <p className="text-sm font-semibold text-slate-900">
                        {getLotIngredientName(lot.ingredient_id)}
                      </p>

                      <p className="mt-1 text-xs text-slate-600">
                        {lot.lot_code} · {getLotWarehouseName(lot.warehouse_id)}
                      </p>

                      <p className="mt-1 text-xs text-red-700">
                        หมดอายุ {formatDate(lot.expiry_date)}
                      </p>
                    </div>

                    <div className="text-left sm:text-right">
                      <p className="font-bold text-red-800">
                        {formatQty(Number(lot.remaining_qty_base))}
                      </p>

                      <p className="text-xs text-slate-500">
                        {UNIT_LABELS[
                          ingredients.find(
                            (i) => i.id === lot.ingredient_id
                          )?.base_unit_code ?? ""
                        ]}
                      </p>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>

          {/* EXPIRING */}
          <div className="rounded-xl border border-amber-200 bg-white p-5 shadow-sm">
            <div className="flex items-center justify-between gap-2">
              <div>
                <h2 className="font-semibold text-slate-900">
                  ล็อตใกล้หมดอายุ
                </h2>
                <p className="mt-1 text-xs text-slate-500">
                  หมดอายุภายในวันนี้ถึง 7 วันข้างหน้า
                </p>
              </div>

              <span className="rounded-full bg-amber-50 px-3 py-1 text-xs font-semibold text-amber-800">
                {expiringLots.length} ล็อต
              </span>
            </div>

            {expiringLots.length === 0 ? (
              <p className="mt-5 rounded-lg bg-green-50 p-4 text-sm text-green-700">
                ไม่พบล็อตใกล้หมดอายุ
              </p>
            ) : (
              <div className="mt-4 space-y-3">
                {expiringLots.slice(0, 6).map((lot) => (
                  <div
                    key={lot.id}
                    className="flex flex-col justify-between gap-2 rounded-lg bg-amber-50 p-3 sm:flex-row sm:items-center"
                  >
                    <div>
                      <p className="text-sm font-semibold text-slate-900">
                        {getLotIngredientName(lot.ingredient_id)}
                      </p>

                      <p className="mt-1 text-xs text-slate-600">
                        {lot.lot_code} · {getLotWarehouseName(lot.warehouse_id)}
                      </p>

                      <p className="mt-1 text-xs text-amber-800">
                        หมดอายุ {formatDate(lot.expiry_date)}
                      </p>
                    </div>

                    <div className="text-left sm:text-right">
                      <p className="font-bold text-amber-900">
                        {formatQty(Number(lot.remaining_qty_base))}
                      </p>

                      <p className="text-xs text-slate-500">
                        {UNIT_LABELS[
                          ingredients.find(
                            (i) => i.id === lot.ingredient_id
                          )?.base_unit_code ?? ""
                        ]}
                      </p>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>

        </section>

        {/* LOW STOCK */}
        <section className="rounded-xl border border-slate-200 bg-white p-5 shadow-sm">
          <div className="flex flex-col justify-between gap-3 sm:flex-row sm:items-center">
            <div>
              <h2 className="font-semibold text-slate-900">
                รายการวัตถุดิบต่ำกว่าสต๊อกขั้นต่ำ
              </h2>

              <p className="mt-1 text-xs text-slate-500">
                คำนวณจากวัตถุดิบที่ยังไม่หมดอายุและเปรียบเทียบกับระดับขั้นต่ำ
              </p>
            </div>

            <span className="rounded-full bg-amber-50 px-3 py-1 text-xs font-semibold text-amber-800">
              {lowStockRows.length} รายการ
            </span>
          </div>

          {lowStockRows.length === 0 ? (
            <p className="mt-5 rounded-lg bg-green-50 p-4 text-sm text-green-700">
              ไม่มีวัตถุดิบต่ำกว่าสต๊อกขั้นต่ำ
            </p>
          ) : (
            <div className="mt-4 overflow-x-auto">
              <table className="w-full min-w-[650px] text-left text-sm">
                <thead>
                  <tr className="border-b bg-slate-50 text-slate-500">
                    <th className="px-3 py-3">วัตถุดิบ</th>
                    <th className="px-3 py-3">คลัง</th>
                    <th className="px-3 py-3">ใช้ได้</th>
                    <th className="px-3 py-3">ขั้นต่ำ</th>
                    <th className="px-3 py-3">ขาดจากขั้นต่ำ</th>
                  </tr>
                </thead>

                <tbody>
                  {lowStockRows.map((row) => (
                    <tr key={row.key} className="border-b last:border-0">
                      <td className="px-3 py-3 font-medium text-slate-900">
                        {row.ingredient.name}
                      </td>

                      <td className="px-3 py-3">
                        {row.warehouse.name}
                      </td>

                      <td className="px-3 py-3 font-semibold text-amber-800">
                        {formatQty(row.usable)}{" "}
                        {UNIT_LABELS[row.ingredient.base_unit_code]}
                      </td>

                      <td className="px-3 py-3">
                        {formatQty(row.minimum)}
                      </td>

                      <td className="px-3 py-3 font-semibold text-red-700">
                        {formatQty(
                          Math.max(0, row.minimum - row.usable)
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </section>

        {/* DATA QUALITY */}
        {mismatchRows.length > 0 && (
          <section className="rounded-xl border border-red-200 bg-red-50 p-5">
            <h2 className="font-semibold text-red-800">
              พบข้อมูลสต๊อกไม่ตรงกัน
            </h2>

            <p className="mt-1 text-sm text-red-700">
              ยอด Balance ไม่เท่ากับผลรวมคงเหลือของทุก Lot
              กรุณาตรวจสอบก่อนรับหรือเบิกสินค้าเพิ่มเติม
            </p>

            <div className="mt-3 space-y-2">
              {mismatchRows.map((row) => (
                <p key={row.key} className="text-sm text-red-800">
                  {row.ingredient.name} — {row.warehouse.name}
                </p>
              ))}
            </div>
          </section>
        )}

        {/* INVENTORY TABLE */}
        <section className="rounded-xl border border-slate-200 bg-white p-5 shadow-sm">
          <div className="mb-5">
            <h2 className="text-lg font-semibold text-slate-900">
              ภาพรวมวัตถุดิบในคลัง
            </h2>

            <p className="mt-1 text-sm text-slate-500">
              แสดงยอดจริง ยอดที่ใช้ได้ และมูลค่าตามต้นทุนล็อต
            </p>
          </div>

          <div className="mb-4 grid grid-cols-1 gap-3 md:grid-cols-3">
            <input
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="ค้นหาวัตถุดิบ SKU หรือคลัง..."
              className="w-full rounded-lg border border-slate-300 px-3 py-2.5 text-sm"
            />

            <select
              value={warehouseFilter}
              onChange={(e) => setWarehouseFilter(e.target.value)}
              className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2.5 text-sm"
            >
              <option value="ALL">ทุกคลัง</option>

              {warehouses.map((warehouse) => (
                <option key={warehouse.id} value={warehouse.id}>
                  {warehouse.name}
                </option>
              ))}
            </select>

            <select
              value={statusFilter}
              onChange={(e) => setStatusFilter(e.target.value)}
              className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2.5 text-sm"
            >
              <option value="ALL">ทุกสถานะ</option>
              <option value="LOW">ต่ำกว่าขั้นต่ำ</option>
              <option value="EXPIRED">มีของหมดอายุ</option>
              <option value="HEALTHY">ปกติ</option>
            </select>
          </div>

          {countMessage && (
            <p role="status" className="mb-4 rounded-lg bg-green-50 p-3 text-sm text-green-800">
              {countMessage}
            </p>
          )}
          {isOwnerOrManager && countRow && (
            <StockCountForm
              organizationId={organizationId}
              warehouseId={countRow.warehouse.id}
              ingredientId={countRow.ingredient.id}
              label={countRow.ingredient.name + " · " + countRow.warehouse.name}
              unit={UNIT_LABELS[countUnit] ?? countUnit}
              onClose={closeStockCount}
              onSaved={(delta) => {
                const quantity = formatQty(Math.abs(delta)) + " " + (UNIT_LABELS[countUnit] ?? countUnit);
                setCountMessage(
                  delta === 0
                    ? "บันทึกยอดนับจริงแล้ว · ยอดตรงกับระบบ"
                    : "บันทึกยอดนับจริงแล้ว · " + (delta > 0 ? "ปรับเพิ่ม " : "ปรับลด ") + quantity
                );
                closeStockCount();
                void loadDashboard(organizationId);
              }}
            />
          )}
          {filteredRows.length === 0 ? (
            <div className="rounded-lg border border-dashed border-slate-300 p-10 text-center">
              <p className="font-medium text-slate-700">
                ไม่พบรายการวัตถุดิบ
              </p>

              <p className="mt-1 text-sm text-slate-500">
                ลองเปลี่ยนเงื่อนไขการค้นหา หรือเพิ่มวัตถุดิบก่อน
              </p>
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full min-w-[950px] text-left text-sm">
                <thead>
                  <tr className="border-b bg-slate-50 text-slate-500">
                    <th className="px-3 py-3">วัตถุดิบ</th>
                    <th className="px-3 py-3">คลัง</th>
                    <th className="px-3 py-3">มีจริง</th>
                    <th className="px-3 py-3">ใช้ได้</th>
                    <th className="px-3 py-3">หมดอายุ</th>
                    <th className="px-3 py-3">ขั้นต่ำ</th>
                    <th className="px-3 py-3">มูลค่าที่ใช้ได้</th>
                    <th className="px-3 py-3">สถานะ</th>
                  </tr>
                </thead>

                <tbody>
                  {filteredRows.map((row) => {
                    const category = categories.find(
                      (item) =>
                        item.id === row.ingredient.category_id
                    );

                    return (
                      <tr
                        key={row.key}
                        className="border-b last:border-0 hover:bg-slate-50"
                      >
                        <td className="px-3 py-3">
                          <p className="font-semibold text-slate-900">
                            {row.ingredient.name}
                          </p>

                          <p className="mt-1 text-xs text-slate-400">
                            {category?.name ?? "ไม่ระบุหมวดหมู่"}
                            {" · "}
                            {row.ingredient.sku ?? "ไม่มี SKU"}
                          </p>
                          {isOwnerOrManager && (
                            <button
                              type="button"
                              disabled={countRow !== null}
                              aria-expanded={countRow?.key === row.key}
                              onClick={(event) => {
                                countTrigger.current = event.currentTarget;
                                setCountMessage("");
                                setCountRow(row);
                              }}
                              className="mt-1 text-xs font-semibold text-blue-700 underline disabled:opacity-50"
                            >
                              นับสต็อกจริง
                            </button>
                          )}
                        </td>

                        <td className="px-3 py-3">
                          {row.warehouse.name}
                        </td>

                        <td className="px-3 py-3 font-medium">
                          {formatQty(row.onHand)}{" "}
                          {UNIT_LABELS[row.ingredient.base_unit_code]}
                        </td>

                        <td className="px-3 py-3 font-semibold text-green-700">
                          {formatQty(row.usable)}
                        </td>

                        <td className="px-3 py-3 text-red-700">
                          {formatQty(row.expired)}
                        </td>

                        <td className="px-3 py-3">
                          {formatQty(row.minimum)}
                        </td>

                        <td className="px-3 py-3">
                          {formatTHB(row.usableValue)}
                        </td>

                        <td className="px-3 py-3">
                          {row.isMismatch ? (
                            <span className="rounded-full bg-red-50 px-2 py-1 text-xs font-medium text-red-700">
                              ข้อมูลไม่ตรง
                            </span>
                          ) : row.expired > 0 ? (
                            <span className="rounded-full bg-red-50 px-2 py-1 text-xs font-medium text-red-700">
                              มีของหมดอายุ
                            </span>
                          ) : row.isLow ? (
                            <span className="rounded-full bg-amber-50 px-2 py-1 text-xs font-medium text-amber-800">
                              ต่ำกว่าขั้นต่ำ
                            </span>
                          ) : (
                            <span className="rounded-full bg-green-50 px-2 py-1 text-xs font-medium text-green-700">
                              ปกติ
                            </span>
                          )}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}

          <p className="mt-3 text-xs text-slate-400">
            แสดง {filteredRows.length} รายการ · ยอดในตารางแยกตามคลังและวัตถุดิบ
          </p>
        </section>

        {/* RECENT MOVEMENTS */}
        <section className="rounded-xl border border-slate-200 bg-white p-5 shadow-sm">
          <div className="flex items-center justify-between gap-3">
            <div>
              <h2 className="text-lg font-semibold text-slate-900">
                การเคลื่อนไหวล่าสุด
              </h2>

              <p className="mt-1 text-sm text-slate-500">
                แสดงประวัติ 20 รายการล่าสุด
              </p>
            </div>

            <Link
              href="/stock-movements"
              className="text-sm font-medium text-blue-700 hover:underline"
            >
              ดูทั้งหมด →
            </Link>
          </div>

          {movements.length === 0 ? (
            <p className="mt-5 rounded-lg bg-slate-50 p-5 text-center text-sm text-slate-500">
              ยังไม่มีประวัติการเคลื่อนไหว
            </p>
          ) : (
            <div className="mt-4 overflow-x-auto">
              <table className="w-full min-w-[700px] text-left text-sm">
                <thead>
                  <tr className="border-b bg-slate-50 text-slate-500">
                    <th className="px-3 py-3">วันเวลา</th>
                    <th className="px-3 py-3">วัตถุดิบ</th>
                    <th className="px-3 py-3">ล็อต</th>
                    <th className="px-3 py-3">ประเภท</th>
                    <th className="px-3 py-3">จำนวน</th>
                    <th className="px-3 py-3">เหตุผล</th>
                  </tr>
                </thead>

                <tbody>
                  {movements.map((movement) => {
                    const ingredient = ingredients.find(
                      (item) =>
                        item.id === movement.ingredient_id
                    );

                    const lot = lots.find(
                      (item) => item.id === movement.lot_id
                    );

                    const incoming =
                      Number(movement.qty_delta_base) > 0;

                    return (
                      <tr
                        key={movement.id}
                        className="border-b last:border-0"
                      >
                        <td className="px-3 py-3 whitespace-nowrap">
                          {formatDateTime(movement.created_at)}
                        </td>

                        <td className="px-3 py-3 font-medium">
                          {ingredient?.name ?? "ไม่พบวัตถุดิบ"}
                        </td>

                        <td className="px-3 py-3">
                          {lot?.lot_code ?? "ดูรายละเอียด"}
                        </td>

                        <td className="px-3 py-3">
                          {movementLabel(movement.movement_type)}
                        </td>

                        <td
                          className={
                            "px-3 py-3 font-semibold " +
                            (incoming
                              ? "text-green-700"
                              : "text-red-700")
                          }
                        >
                          {incoming ? "+" : ""}
                          {formatQty(
                            Number(movement.qty_delta_base)
                          )}{" "}
                          {UNIT_LABELS[
                            ingredient?.base_unit_code ?? ""
                          ]}
                        </td>

                        <td className="px-3 py-3 max-w-[200px] truncate">
                          {movement.notes ?? "-"}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </section>

        {/* FOOTER */}
        <footer className="space-y-2 pb-6 text-center text-xs text-slate-400">
          {lastUpdated && (
            <p>
              อัปเดตล่าสุด: {formatDateTime(lastUpdated)}
            </p>
          )}

          <p>
            Restaurant Management System · Inventory Dashboard
          </p>
        </footer>

      </div>
    </main>
  );
}

// =====================================================
// SUMMARY CARD
// =====================================================

function SummaryCard({
  title,
  value,
  description,
  color = "default",
}: {
  title: string;
  value: string;
  description: string;
  color?: "default" | "amber" | "red" | "blue";
}) {
  const valueColors = {
    default: "text-slate-900",
    amber: "text-amber-700",
    red: "text-red-700",
    blue: "text-blue-700",
  };

  return (
    <div className="rounded-xl border border-slate-200 bg-white p-5 shadow-sm">
      <p className="text-sm font-medium text-slate-500">
        {title}
      </p>

      <p className={`mt-2 text-2xl font-bold ${valueColors[color]}`}>
        {value}
      </p>

      <p className="mt-2 text-xs text-slate-400">
        {description}
      </p>
    </div>
  );
}

// =====================================================
// QUICK LINK
// =====================================================

function QuickLink({
  href,
  title,
  description,
}: {
  href: string;
  title: string;
  description: string;
}) {
  return (
    <Link
      href={href}
      className="rounded-xl border border-slate-200 bg-white p-4 shadow-sm transition hover:border-blue-300 hover:bg-blue-50"
    >
      <p className="font-semibold text-slate-900">
        {title}
      </p>

      <p className="mt-1 text-sm text-slate-500">
        {description}
      </p>
    </Link>
  );
}
