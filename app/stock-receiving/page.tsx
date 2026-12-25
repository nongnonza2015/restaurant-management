
"use client";

import {
  useCallback,
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
} from "react";
import type { FormEvent } from "react";
import { useRouter } from "next/navigation";
import { keepChoice } from "@/lib/keep-choice";
import { createClient } from "@/lib/supabase/client";
import { ThaiDateInput } from "@/components/thai-date-input";
import { comparisonPerPurchaseUnit, PER_UNIT, purchaseUnitPrice, roundQty, supplierTiers } from "@/lib/bulk-price";
import { readFolderPrices, type FolderPriceQuote } from "@/lib/price-quotes";
import { bangkokToday } from "@/lib/finance";
import { useBangkokToday } from "@/lib/use-today";
import {
  autoLotDates, editLotDates, lotDates, lotDateView, MAX_SHELF_DAYS, type LotDateDraft, type LotDateField,
} from "@/lib/receipt-dates";
import { addDays, formatThaiDate } from "@/lib/format";
import { expiryLabel, expiryState, NEAR_EXPIRY_DAYS } from "@/lib/expiry";
import { startingPurchaseUnit, zeroPriceQuestion } from "@/lib/purchase";

// ==================================================
// TYPES
// ==================================================

type Role = "owner" | "manager" | "purchasing" | "kitchen";

// Known errors raised by receive_stock / receive_purchase_order_stock,
// explained in plain Thai. The original text is kept for troubleshooting.
const RPC_ERROR_HINTS: Array<[RegExp, string]> = [
  [/Authentication required/i, "หมดเวลาเข้าสู่ระบบ กรุณาออกจากระบบแล้วเข้าใหม่"],
  [/Warehouse not found/i, "ไม่พบคลังสินค้าที่เลือก หรือคลังถูกปิดใช้งาน"],
  [/permission to receive stock/i, "บัญชีนี้ไม่มีสิทธิ์รับสินค้า (ต้องเป็น owner / manager / purchasing)"],
  [/Supplier not found/i, "ไม่พบผู้จำหน่ายที่เลือก หรือถูกปิดใช้งาน"],
  [/Every item needs/i, "กรอกข้อมูลไม่ครบ (วัตถุดิบ หน่วย จำนวน ราคา Lot และวันหมดอายุ)"],
  [/Ingredient not found/i, "ไม่พบวัตถุดิบ หรือวัตถุดิบถูกปิดใช้งาน — เปิดใช้งานที่หน้าวัตถุดิบก่อน"],
  // Before 202612230001 the database refused equal lot codes for different ingredients too.
  [/Lot codes must be unique within/i, "ใบรับเดียวกันใช้เลขล็อตซ้ำกันไม่ได้ เติมอะไรต่อท้ายให้ต่างกัน เช่น 2312-ไก่ กับ 2312-ไข่"],
  [/Lot codes must be unique/i, "วัตถุดิบเดียวกันในใบรับเดียวใช้เลขล็อตซ้ำกันไม่ได้ เติมอะไรต่อท้ายให้ต่างกัน เช่น 2312-1 กับ 2312-2"],
  [/incompatible with ingredient base unit/i, "หน่วยที่ซื้อเข้ากับหน่วยหลักของวัตถุดิบไม่ได้ (เช่น ลิตร กับ กรัม)"],
  [/Unit conversion is not configured/i, "ยังไม่ได้ตั้งค่าการแปลงหน่วยของวัตถุดิบนี้ — ไปตั้งที่หน้า Unit Conversions หรือเลือกหน่วยหลักแทน"],
  [/Expired inventory/i, "วันหมดอายุเลยมาแล้ว"],
  [/Manufacture date is invalid/i, "วันผลิตไม่ถูกต้อง (อยู่ในอนาคต หรือหลังวันหมดอายุ) — ถ้าไม่ทราบให้เว้นว่าง"],
  [/function .* does not exist|Could not find the function/i, "ไม่พบคำสั่งรับสินค้าในฐานข้อมูล (migration อาจยังไม่ได้รัน)"],
  [/row-level security|permission denied/i, "ฐานข้อมูลไม่อนุญาตให้บันทึก (ปัญหาเรื่องสิทธิ์)"],
];

function describeRpcError(error: {
  message: string;
  details?: string | null;
  hint?: string | null;
  code?: string | null;
}): string {
  const raw = [error.message, error.details, error.hint]
    .filter(Boolean)
    .join(" | ");

  const match = RPC_ERROR_HINTS.find(([pattern]) => pattern.test(raw));

  const code = error.code ? ` [${error.code}]` : "";

  return match
    ? `${match[1]} (รายละเอียด: ${raw}${code})`
    : `${raw}${code}`;
}

type Ingredient = {
  id: string;
  name: string;
  base_unit_code: string;
  item_type?: "food" | "packaging";
  shelf_life_days: number | null;
  is_active: boolean;
};

// Manufacture date + shelf life = expiry: change one and the others follow (lib/receipt-dates.ts).
function LotDateFields({ receivedOn, ingredient, draft, required, onChange }: {
  receivedOn: string;
  ingredient?: Ingredient;
  draft: LotDateDraft;
  required: boolean;
  onChange: (dates: LotDateDraft) => void;
}) {
  const daysId = useId();
  const view = lotDateView(receivedOn, ingredient, draft);
  const edit = (field: LotDateField, value: string) => onChange(editLotDates(draft, field, value));
  const noManufacture = !view.manufacture_date;

  let daysHint = view.defaultDays === null
    ? "ยังไม่ได้ตั้งที่หน้าวัตถุดิบ"
    : `ค่าเริ่มต้นของวัตถุดิบ ${view.defaultDays} วัน`;
  if (view.daysInvalid) daysHint = `ใส่เป็นจำนวนวันเต็ม 0–${MAX_SHELF_DAYS}`;
  else if (noManufacture) daysHint = "ไม่ทราบวันผลิต จึงคิดอายุไม่ได้";
  else if (view.basis === "label") daysHint = "คิดจากวันหมดอายุที่กรอก";

  let expiryHint = "กรอกตามฉลาก หรือใส่อายุสินค้าเป็นจำนวนวัน";
  if (view.expiryBeforeManufacture) expiryHint = "อยู่ก่อนวันผลิต ตรวจฉลากอีกครั้ง";
  else if (view.basis === "days") expiryHint = `= วันผลิต + ${view.days} วัน · แก้ตามฉลากได้`;
  else if (view.basis === "label") expiryHint = "ตามฉลากที่กรอก · เปลี่ยนวันผลิตแล้ววันนี้ไม่เลื่อน";
  else if (view.basis === "packaging") expiryHint = "บรรจุภัณฑ์ · วันรับเข้า + 5 ปี · แก้ตามฉลากได้";
  else if (noManufacture) expiryHint = "กรอกตามฉลาก";

  return (
    <div className="grid grid-cols-1 gap-3 md:col-span-2 md:grid-cols-[minmax(0,1fr)_9rem_minmax(0,1fr)]">
      <div>
        <label className="mb-1.5 block text-sm font-medium">วันผลิต</label>
        <ThaiDateInput
          label="วันผลิต" value={view.manufacture_date} yearsForward={0} max={receivedOn} showToday
          onChange={(date) => edit("manufacture_date", date)}
        />
        <p className="mt-1 text-xs text-slate-600">
          เริ่มจากวันรับเข้า แก้ตามฉลาก หรือกดล้างถ้าไม่ทราบ
        </p>
      </div>
      <div>
        <label htmlFor={daysId} className="mb-1.5 block text-sm font-medium">อายุสินค้า (วัน)</label>
        <input
          id={daysId} inputMode="numeric" autoComplete="off" value={noManufacture ? "" : view.daysText}
          disabled={noManufacture} aria-invalid={view.daysInvalid}
          onChange={(e) => edit("shelf_days", e.target.value)}
          placeholder={noManufacture ? "—" : "เช่น 7"}
          className={`w-full rounded-lg border bg-white px-3 py-2.5 text-sm disabled:bg-slate-100 ${
            view.daysInvalid ? "border-red-500" : "border-slate-300"
          }`}
        />
        <p className={`mt-1 text-xs ${view.daysInvalid ? "font-medium text-red-700" : "text-slate-600"}`}>
          {daysHint}
        </p>
      </div>
      <div>
        <label className="mb-1.5 block text-sm font-medium">วันหมดอายุ{required && " *"}</label>
        <ThaiDateInput
          label="วันหมดอายุ" value={view.expiry_date} required={required} yearsBack={0} yearsForward={10}
          onChange={(date) => edit("expiry_date", date)}
        />
        <p className={`mt-1.5 text-xs ${
          view.expiryBeforeManufacture ? "font-medium text-red-700"
            : view.basis === "days" || view.basis === "packaging" ? "text-emerald-800" : "text-slate-600"
        }`}>
          {expiryHint}
        </p>
      </div>
      {view.edited && (
        <p className="text-xs md:col-span-3">
          <button type="button" className="font-medium text-emerald-800 underline"
            onClick={() => onChange(autoLotDates)}>
            กลับไปใช้ค่าเริ่มต้น (วันผลิต = วันรับเข้า
            {view.defaultDays === null ? "" : ` · อายุ ${view.defaultDays} วัน`})
          </button>
        </p>
      )}
    </div>
  );
}

type Supplier = {
  id: string;
  name: string;
};

type Warehouse = {
  id: string;
  name: string;
};

type Unit = {
  code: string;
  name_th: string;
  symbol: string;
  dimension: string;
  factor_to_base: number;
  is_base: boolean;
};

type Conversion = {
  ingredient_id: string;
  unit_code: string;
  factor_to_base: number;
};

type Balance = {
  organization_id: string;
  warehouse_id: string;
  ingredient_id: string;
  on_hand_qty_base: number;
};

type Lot = {
  id: string;
  ingredient_id: string;
  lot_code: string;
  expiry_date: string;
  received_qty_base: number;
  remaining_qty_base: number;
  unit_cost_base: number;
  received_at: string;
};

type ReceiptLine = LotDateDraft & {
  rowKey: string;
  ingredient_id: string;
  purchase_unit_code: string;
  purchase_qty: string;
  total_cost: string;
  // auto = follow the supplier's price in the price folders (bulk price once the amount reaches it); manual = typed.
  cost_mode: "auto" | "manual";
  lot_code: string;
};

type SaveResult = {
  receipt_id: string;
  receipt_number: string;
  items_count: number;
  duplicate: boolean;
};

type PurchaseOrder = {
  id: string;
  po_number: string;
  supplier_id: string;
  warehouse_id: string;
  status:
    | "draft"
    | "submitted"
    | "approved"
    | "partially_received"
    | "received"
    | "cancelled";
  expected_delivery_date: string | null;
};

type PurchaseOrderItem = {
  id: string;
  purchase_order_id: string;
  ingredient_id: string;
  purchase_unit_code: string;
  ordered_qty: number;
  conversion_factor: number;
  ordered_qty_base: number;
  received_qty_base: number;
  unit_price: number;
};

type PurchaseOrderReceiptInput = LotDateDraft & {
  purchase_qty: string;
  lot_code: string;
};


type ReceivingMode = "normal" | "purchase_order";
// ==================================================
// CONSTANTS
// ==================================================

const BASE_LABELS: Record<string, string> = {
  g: "g",
  ml: "ml",
  pcs: "ชิ้น",
};

const PO_STATUS_LABELS: Record<string, string> = { approved: "รอรับของ", partially_received: "รับแล้วบางส่วน" };

function makeEmptyLine(
  rowKey: string,
  ingredientId = "",
  unitCode = ""
): ReceiptLine {
  return {
    rowKey,
    ingredient_id: ingredientId,
    purchase_unit_code: unitCode,
    purchase_qty: "",
    total_cost: "",
    cost_mode: "auto",
    lot_code: "",
    ...autoLotDates,
  };
}

function formatNumber(value: number) {
  return Number(value).toLocaleString("th-TH", {
    maximumFractionDigits: 3,
  });
}

function formatCurrency(value: number) {
  return new Intl.NumberFormat("th-TH", {
    style: "currency",
    currency: "THB",
  }).format(value);
}

const EXPIRY_STYLES = {
  expired: "bg-red-50 text-red-700",
  near: "bg-amber-50 text-amber-800",
  ok: "bg-green-50 text-green-700",
};

// ==================================================
// MAIN PAGE
// ==================================================

export default function StockReceivingPage() {
  const router = useRouter();
  const supabase = useMemo(() => createClient(), []);
  const today = useBangkokToday();

  // User / Restaurant
  const [organizationId, setOrganizationId] = useState("");
  const [role, setRole] = useState<Role | null>(null);

  // Master data. Items that were switched off keep their stock and orders, so they are read too, for their names.
  const [allIngredients, setAllIngredients] = useState<Ingredient[]>([]);
  const ingredients = useMemo(() => allIngredients.filter((item) => item.is_active), [allIngredients]);
  const [suppliers, setSuppliers] = useState<Supplier[]>([]);
  const [warehouses, setWarehouses] = useState<Warehouse[]>([]);
  const [units, setUnits] = useState<Unit[]>([]);
  const [conversions, setConversions] = useState<Conversion[]>([]);
  // Prices recorded in /price-compare, newest first; null when they could not be read.
  const [folderPrices, setFolderPrices] = useState<{
    folderIngredient: Record<string, string>;
    quotes: FolderPriceQuote[];
  } | null>(null);

  // Inventory
  const [balances, setBalances] = useState<Balance[]>([]);
  const [lots, setLots] = useState<Lot[]>([]);
  // Lots with something left that expired or will within a week, over the whole stock (the list shows 30 lots).
  const [lotsToCheck, setLotsToCheck] = useState(0);

  // Form header
  const [warehouseId, setWarehouseId] = useState("");
  const [supplierId, setSupplierId] = useState("");
  const [invoiceNo, setInvoiceNo] = useState("");
  const [receiptNotes, setReceiptNotes] = useState("");
  // Purchase Order Receiving
const [receivingMode, setReceivingMode] =
  useState<ReceivingMode>("normal");

const [purchaseOrders, setPurchaseOrders] =
  useState<PurchaseOrder[]>([]);

const [selectedPurchaseOrderId, setSelectedPurchaseOrderId] =
  useState("");

const [purchaseOrderItems, setPurchaseOrderItems] =
  useState<PurchaseOrderItem[]>([]);

const [poReceiptInputs, setPoReceiptInputs] = useState<
  Record<string, PurchaseOrderReceiptInput>
>({});


const [loadingPurchaseOrder, setLoadingPurchaseOrder] =
  useState(false);

// Bumped to read the open orders again: one may have been approved since, or was just received in full.
const [orderReload, setOrderReload] = useState(0);

  // Form items: one receipt can contain multiple lots
  const [lines, setLines] = useState<ReceiptLine[]>([
    makeEmptyLine("line-1"),
  ]);

  // UI
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [realtimeConnected, setRealtimeConnected] = useState(false);
  const [error, setError] = useState("");
  const [message, setMessage] = useState("");

  const canManage =
    role === "owner" ||
    role === "manager" ||
    role === "purchasing";

  // ==================================================
  // REFRESH INVENTORY DATA
  // ==================================================

  const refreshInventory = useCallback(
    async (orgId: string) => {
      const checkUntil = addDays(bangkokToday(), NEAR_EXPIRY_DAYS);
      const [balanceResult, lotResult, checkResult] = await Promise.all([
        supabase
          .from("inventory_balances")
          .select(
            "organization_id, warehouse_id, ingredient_id, on_hand_qty_base"
          )
          .eq("organization_id", orgId),

        supabase
          .from("inventory_lots")
          .select(
            "id, ingredient_id, lot_code, expiry_date, received_qty_base, remaining_qty_base, unit_cost_base, received_at"
          )
          .eq("organization_id", orgId)
          .order("received_at", { ascending: false })
          .limit(30),

        supabase
          .from("inventory_lots")
          .select("id", { count: "exact", head: true })
          .eq("organization_id", orgId)
          .gt("remaining_qty_base", 0)
          .lte("expiry_date", checkUntil),
      ]);

      if (!balanceResult.error) setBalances((balanceResult.data ?? []) as Balance[]);
      if (!lotResult.error) setLots((lotResult.data ?? []) as Lot[]);
      if (!checkResult.error) setLotsToCheck(checkResult.count ?? 0);

      // Only the lists below failed. Said that way because this also runs right after a receipt was saved.
      const failed = balanceResult.error ?? lotResult.error ?? checkResult.error;
      if (failed) {
        setError(`โหลดยอดล่าสุดไม่สำเร็จ ของที่บันทึกรับไปแล้วยังอยู่ ไม่ต้องบันทึกซ้ำ ให้โหลดหน้าใหม่ (${failed.message})`);
      }
    },
    [supabase]
  );

  // ==================================================
  // INITIALIZE
  // ==================================================
useEffect(() => {
  if (!organizationId || receivingMode !== "purchase_order") return;

  let cancelled = false;

  async function loadOpenPurchaseOrders() {
    setLoadingPurchaseOrder(true);

    const { data, error } = await supabase
      .from("purchase_orders")
      .select(
        "id, po_number, supplier_id, warehouse_id, status, expected_delivery_date"
      )
      .eq("organization_id", organizationId)
      .in("status", ["approved", "partially_received"])
      .order("created_at", { ascending: false });

    if (cancelled) return;

    if (error) {
      setError("โหลดใบสั่งซื้อไม่สำเร็จ: " + error.message);
      setPurchaseOrders([]);
    } else {
      setPurchaseOrders((data ?? []) as PurchaseOrder[]);
    }

    setLoadingPurchaseOrder(false);
  }

  void loadOpenPurchaseOrders();

  return () => {
    cancelled = true;
  };
}, [organizationId, supabase, receivingMode, orderReload]);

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
            "ไม่พบร้านอาหารของบัญชีนี้"
        );
        setLoading(false);
        return;
      }

      const orgId = member.organization_id as string;

      setOrganizationId(orgId);
      setRole(member.role as Role);

      const [
        ingredientResult,
        supplierResult,
        warehouseResult,
        unitResult,
        conversionResult,
        folderPriceResult,
      ] = await Promise.all([
        supabase
          .from("ingredients")
          .select("id, name, base_unit_code, item_type, shelf_life_days, is_active")
          .eq("organization_id", orgId)
          .order("name"),

        supabase
          .from("suppliers")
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
          .from("units")
          .select(
            "code, name_th, symbol, dimension, factor_to_base, is_base"
          )
          .order("code"),

        supabase
          .from("ingredient_unit_conversions")
          .select("ingredient_id, unit_code, factor_to_base")
          .eq("organization_id", orgId),

        // Optional: without folder prices every cost is typed by hand.
        readFolderPrices(supabase, orgId),
      ]);

      if (cancelled) return;

      setFolderPrices(folderPriceResult);

      if (ingredientResult.error) {
        setError(ingredientResult.error.message);
      } else {
        setAllIngredients((ingredientResult.data ?? []) as Ingredient[]);
      }

      if (supplierResult.error) {
        setError(supplierResult.error.message);
      } else {
        setSuppliers((supplierResult.data ?? []) as Supplier[]);
      }

      if (warehouseResult.error) {
        setError(warehouseResult.error.message);
      } else {
        const data = (warehouseResult.data ?? []) as Warehouse[];
        setWarehouses(data);

        setWarehouseId((current) => keepChoice(current, data));
      }

      if (unitResult.error) {
        setError(unitResult.error.message);
      } else {
        setUnits((unitResult.data ?? []) as Unit[]);
      }

      if (conversionResult.error) {
        setError(conversionResult.error.message);
      } else {
        setConversions(
          (conversionResult.data ?? []) as Conversion[]
        );
      }

      await refreshInventory(orgId);

      if (!cancelled) {
        setLoading(false);
      }
    }

    initialize();

    return () => {
      cancelled = true;
    };
  }, [supabase, router, refreshInventory]);


  async function handlePurchaseOrderChange(poId: string) {
    setSelectedPurchaseOrderId(poId);
    setPurchaseOrderItems([]);
    setPoReceiptInputs({});
    setError("");

    if (!poId) {
      setSupplierId("");
      return;
    }

    const selectedPO = purchaseOrders.find(
      (po) => po.id === poId
    );

    if (!selectedPO) {
      setError("ไม่พบใบสั่งซื้อที่เลือก");
      return;
    }

    // ใช้ Supplier และ Warehouse ตามใบสั่งซื้อ
    setSupplierId(selectedPO.supplier_id);
    setWarehouseId(selectedPO.warehouse_id);

    setLoadingPurchaseOrder(true);

    try {
      const { data, error: queryError } = await supabase
        .from("purchase_order_items")
        .select(
          "id, purchase_order_id, ingredient_id, purchase_unit_code, ordered_qty, conversion_factor, ordered_qty_base, received_qty_base, unit_price"
        )
        .eq("organization_id", organizationId)
        .eq("purchase_order_id", poId)

      if (queryError) {
        throw new Error(queryError.message);
      }

      const items = (data ?? []) as PurchaseOrderItem[];

      // แสดงเฉพาะรายการที่ยังมีจำนวนค้างรับ
      const outstandingItems = items.filter(
        (item) =>
          Number(item.ordered_qty_base) -
            Number(item.received_qty_base) >
          0
      );

      setPurchaseOrderItems(outstandingItems);
      setPoReceiptInputs(
  Object.fromEntries(
    outstandingItems.map((item) => [
      item.id,
      {
        purchase_qty: "",
        lot_code: "",
        ...autoLotDates,
      },
    ])
  )
);

      if (outstandingItems.length === 0) {
        setMessage("ใบสั่งซื้อนี้รับสินค้าครบแล้ว");
      }
    } catch (err) {
      setError(
        err instanceof Error
          ? err.message
          : "โหลดรายการใบสั่งซื้อไม่สำเร็จ"
      );
    } finally {
      setLoadingPurchaseOrder(false);
    }
  }

  // ==================================================
  // REALTIME
  // ==================================================

  useEffect(() => {
    if (!organizationId) return;

    const channel = supabase
      .channel("stock-receiving-" + organizationId)
      .on(
        "postgres_changes",
        {
          event: "*",
          schema: "public",
          table: "inventory_balances",
          filter: "organization_id=eq." + organizationId,
        },
        () => {
          void refreshInventory(organizationId);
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
          void refreshInventory(organizationId);
        }
      )
      .subscribe((status) => {
        setRealtimeConnected(status === "SUBSCRIBED");
      });

    return () => {
      void supabase.removeChannel(channel);
    };
  }, [supabase, organizationId, refreshInventory]);

  // ==================================================
  // UNIT OPTIONS
  // ==================================================

  function getUnitOptions(ingredientId: string): Unit[] {
    const ingredient = ingredients.find(
      (item) => item.id === ingredientId
    );

    if (!ingredient) return [];

    const base = units.find(
      (unit) => unit.code === ingredient.base_unit_code
    );

    if (!base) return [];

    const allowedConversions = conversions
      .filter((item) => item.ingredient_id === ingredientId)
      .map((conversion) =>
        units.find((unit) => unit.code === conversion.unit_code)
      )
      .filter((unit): unit is Unit => Boolean(unit));

    return [base, ...allowedConversions];
  }

  // Must match receive_stock(): base unit = 1, otherwise the
  // ingredient-specific factor from ingredient_unit_conversions.
  function getLineFactor(line: ReceiptLine) {
    const ingredient = ingredients.find((item) => item.id === line.ingredient_id);
    if (!ingredient || !line.purchase_unit_code) return undefined;
    if (line.purchase_unit_code === ingredient.base_unit_code) return 1;
    return conversions.find(
      (item) => item.ingredient_id === ingredient.id && item.unit_code === line.purchase_unit_code
    )?.factor_to_base;
  }

  // ==================================================
  // PRICES FROM THE PRICE FOLDERS (/price-compare)
  // ==================================================

  const unitByCode = useMemo(
    () => Object.fromEntries(units.map((unit) => [unit.code, unit])) as Record<string, Unit | undefined>,
    [units]
  );

  const tiersByIngredient = useMemo(() => supplierTiers(
    suppliers.find((item) => item.id === supplierId)?.name ?? "",
    folderPrices?.quotes ?? [],
    folderPrices?.folderIngredient ?? {},
    (ingredientId) => unitByCode[ingredients.find((item) => item.id === ingredientId)?.base_unit_code ?? ""],
    (code) => unitByCode[code],
    today, // supplier promotions count only on the days they run
  ), [suppliers, supplierId, folderPrices, ingredients, unitByCode, today]);

  const ingredientsWithPrices = useMemo(
    () => new Set((folderPrices?.quotes ?? []).map((quote) => folderPrices?.folderIngredient[quote.folder_id])),
    [folderPrices]
  );

  function getLineBaseUnit(line: ReceiptLine) {
    return unitByCode[ingredients.find((item) => item.id === line.ingredient_id)?.base_unit_code ?? ""];
  }

  /** What the folders say this line costs from the selected supplier, or null when they say nothing. */
  function getPriceHint(line: ReceiptLine) {
    const tiers = tiersByIngredient.get(line.ingredient_id);
    const baseUnit = getLineBaseUnit(line);
    const per = comparisonPerPurchaseUnit(baseUnit, getLineFactor(line));
    if (!tiers || !baseUnit || !per) return null;

    // Two lots of the same ingredient are one purchase, so they reach a bulk minimum together.
    const purchaseQty = lines
      .filter((item) => item.ingredient_id === line.ingredient_id)
      .reduce((sum, item) => sum + Math.max(0, Number(item.purchase_qty) || 0)
        * (comparisonPerPurchaseUnit(baseUnit, getLineFactor(item)) ?? 0), 0);

    return {
      ...purchaseUnitPrice(tiers, Number(line.purchase_qty), per, purchaseQty),
      label: PER_UNIT[baseUnit.dimension].label,
    };
  }

  const priceHints = new Map(lines.map((line) => [line.rowKey, getPriceHint(line)]));

  /** The cost the line is saved with: the folder price while in auto mode and one exists, else the typed cost. */
  function getLineCost(line: ReceiptLine) {
    const suggested = priceHints.get(line.rowKey)?.total ?? null;
    return line.cost_mode === "auto" && suggested !== null ? String(suggested) : line.total_cost;
  }

  function getLineEstimate(line: ReceiptLine) {
    const ingredient = ingredients.find(
      (item) => item.id === line.ingredient_id
    );

    const options = getUnitOptions(line.ingredient_id);

    const unit = options.find(
      (item) => item.code === line.purchase_unit_code
    );

    if (!ingredient || !unit) {
      return null;
    }

    const purchaseQty = Number(line.purchase_qty);
    const totalCost = Number(getLineCost(line));

    if (
      !Number.isFinite(purchaseQty) ||
      purchaseQty <= 0 ||
      !Number.isFinite(totalCost) ||
      totalCost < 0
    ) {
      return null;
    }

    const factor = Number(getLineFactor(line) ?? 0);

    const baseQty = purchaseQty * factor;

    if (baseQty <= 0) return null;

    return {
      baseQty,
      unitCost: totalCost / baseQty,
      baseUnit: BASE_LABELS[ingredient.base_unit_code],
    };
  }

  // ==================================================
  // FORM LINE OPERATIONS
  // ==================================================

  function updateLine(
    rowKey: string,
    patch: Partial<ReceiptLine>
  ) {
    setLines((previous) =>
      previous.map((line) =>
        line.rowKey === rowKey
          ? { ...line, ...patch }
          : line
      )
    );
  }

  /** A new ingredient: its usual purchase unit, and nothing typed for the previous one that no longer fits. */
  function changeIngredient(line: ReceiptLine, ingredientId: string) {
    const unitCode = startingPurchaseUnit(
      getUnitOptions(ingredientId).map((unit) => ({
        code: unit.code, factor: Number(getLineFactor({ ...line, ingredient_id: ingredientId, purchase_unit_code: unit.code }) ?? 0),
      })),
      line.purchase_unit_code
    );

    updateLine(line.rowKey, {
      ingredient_id: ingredientId,
      purchase_unit_code: unitCode,
      // 5 kg must not turn into 5 g.
      ...(line.ingredient_id && unitCode !== line.purchase_unit_code ? { purchase_qty: "" } : {}),
      // A new ingredient follows the price folders again.
      total_cost: "",
      cost_mode: "auto",
      ...autoLotDates,
    });
  }

  function addLine() {
    if (lines.length >= 30) {
      setError("ใบรับหนึ่งใบเพิ่มได้สูงสุด 30 รายการ");
      return;
    }

    setError("");

    // Nothing preselected: the first name in the list is easily the wrong ingredient.
    setLines((previous) => [
      ...previous,
      makeEmptyLine(crypto.randomUUID()),
    ]);
  }

  function removeLine(rowKey: string) {
    if (lines.length === 1) {
      setError("ต้องมีรายการสินค้าอย่างน้อยหนึ่งรายการ");
      return;
    }

    setLines((previous) =>
      previous.filter((line) => line.rowKey !== rowKey)
    );

    setError("");
  }

  // ==================================================
  // SAVE RECEIPT
  // ==================================================

  
  const pendingReceipt = useRef<{ payload: string; requestId: string } | null>(null);

  function receiptRequestId(payload: unknown) {
    const signature = JSON.stringify(payload);
    if (pendingReceipt.current?.payload !== signature) {
      pendingReceipt.current = { payload: signature, requestId: crypto.randomUUID() };
    }
    return pendingReceipt.current.requestId;
  }

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();

    setError("");
    setMessage("");

    if (!canManage) {
      setError("บัญชีนี้ไม่มีสิทธิ์รับวัตถุดิบเข้าคลัง");
      return;
    }

    if (!organizationId || !warehouseId) {
      setError("กรุณาเลือกคลังสินค้า");
      return;
    }

    if (ingredients.length === 0) {
      setError("กรุณาเพิ่มวัตถุดิบก่อนรับสินค้า");
      return;
    }

    if (today !== bangkokToday()) {
      setError("วันรับเข้าเปลี่ยนแล้ว กรุณาตรวจวันผลิตและวันหมดอายุอีกครั้งก่อนบันทึก");
      return;
    }

    // Resolve the same defaults shown by LotDateFields, without changing the drafts.
    const receiptLines = lines.map(line => ({
      ...line,
      ...lotDates(today, ingredients.find(i => i.id === line.ingredient_id), line),
    }));
    const poLines = purchaseOrderItems.flatMap(item => {
      const draft = poReceiptInputs[item.id];
      if (!draft || Number(draft.purchase_qty) === 0) return [];
      const dates = lotDates(today, ingredients.find(i => i.id === item.ingredient_id), draft);
      return [{ item, input: { ...draft, ...dates } }];
    });

    // ================================================
    // VALIDATE NORMAL RECEIVING
    // ================================================

    if (receivingMode === "normal") {
      if (lines.length === 0 || lines.length > 30) {
        setError("จำนวนรายการไม่ถูกต้อง");
        return;
      }

      for (let index = 0; index < receiptLines.length; index++) {
        const line = receiptLines[index];

        if (lotDateView(today, ingredients.find(i => i.id === line.ingredient_id), lines[index]).daysInvalid) {
          setError(`อายุสินค้าของรายการที่ ${index + 1} ต้องเป็นจำนวนวันเต็ม 0–${MAX_SHELF_DAYS}`);
          return;
        }

        if (
          !line.ingredient_id ||
          !line.purchase_unit_code ||
          !line.purchase_qty ||
          !getLineCost(line) ||
          !line.lot_code.trim() ||
          !line.expiry_date
        ) {
          setError(
            `กรุณากรอกข้อมูลรายการที่ ${index + 1} ให้ครบ`
          );
          return;
        }

        const qty = Number(line.purchase_qty);
        const cost = Number(getLineCost(line));
        const estimate = getLineEstimate(line);

        if (
          !Number.isFinite(qty) ||
          qty <= 0 ||
          !Number.isFinite(cost) ||
          cost < 0 ||
          !estimate
        ) {
          setError(
            `จำนวนหรือราคาของรายการที่ ${index + 1} ไม่ถูกต้อง`
          );
          return;
        }

        if (line.expiry_date < today) {
          setError(
            `วันหมดอายุของรายการที่ ${index + 1} อยู่ในอดีต`
          );
          return;
        }

        if (line.manufacture_date && line.manufacture_date > today) {
          setError(
            `วันผลิตของรายการที่ ${index + 1} (${formatThaiDate(line.manufacture_date)}) อยู่หลังวันนี้ (${formatThaiDate(today)}) — ถ้าไม่ทราบวันผลิต เว้นว่างไว้ได้`
          );
          return;
        }

        if (
          line.manufacture_date &&
          line.manufacture_date > line.expiry_date
        ) {
          setError(
            `วันผลิตของรายการที่ ${index + 1} ต้องไม่เกินวันหมดอายุ`
          );
          return;
        }
      }
    }

    // ================================================
    // VALIDATE PURCHASE ORDER RECEIVING
    // ================================================

    if (receivingMode === "purchase_order") {
      if (!selectedPurchaseOrderId) {
        setError("กรุณาเลือก Purchase Order");
        return;
      }

      if (
        purchaseOrderItems.length === 0 ||
        purchaseOrderItems.length > 30
      ) {
        setError("ไม่มีรายการ PO ที่ยังรับสินค้าได้");
        return;
      }

      for (const { item, input } of poLines) {
        const purchaseQty = Number(input.purchase_qty);
        const conversionFactor = Number(item.conversion_factor);

        if (
          !Number.isFinite(purchaseQty) ||
          purchaseQty <= 0 ||
          !Number.isFinite(conversionFactor) ||
          conversionFactor <= 0
        ) {
          setError("จำนวนรับหรือ Conversion Factor ไม่ถูกต้อง");
          return;
        }

        const outstandingBase =
          Number(item.ordered_qty_base) -
          Number(item.received_qty_base);

        const receivingBase = purchaseQty * conversionFactor;

        if (receivingBase > outstandingBase + 0.000001) {
          setError(
            `รายการ ${getIngredientName(item.ingredient_id)} รับเกินยอดค้าง`
          );
          return;
        }

        const draft = poReceiptInputs[item.id];
        if (draft && lotDateView(today, ingredients.find(i => i.id === item.ingredient_id), draft).daysInvalid) {
          setError(
            `อายุสินค้าของ ${getIngredientName(item.ingredient_id)} ต้องเป็นจำนวนวันเต็ม 0–${MAX_SHELF_DAYS}`
          );
          return;
        }

        if (!input.lot_code.trim() || !input.expiry_date) {
          setError(
            `กรุณากรอก Lot และวันหมดอายุของ ${getIngredientName(item.ingredient_id)}`
          );
          return;
        }

        if (input.expiry_date < today) {
          setError("วันหมดอายุของสินค้าอยู่ในอดีต");
          return;
        }

        if (input.manufacture_date > today) {
          setError(`วันผลิตของ ${getIngredientName(item.ingredient_id)} ต้องไม่เกินวันนี้`);
          return;
        }

        if (
          input.manufacture_date &&
          input.manufacture_date > input.expiry_date
        ) {
          setError("วันผลิตต้องไม่เกินวันหมดอายุ");
          return;
        }
      }
    }

    const free = receivingMode === "normal"
      ? receiptLines.filter((line) => Number(getLineCost(line)) === 0).map((line) => getIngredientName(line.ingredient_id))
      : poLines.filter(({ item }) => Number(item.unit_price) === 0).map(({ item }) => getIngredientName(item.ingredient_id));
    if (free.length && !window.confirm(zeroPriceQuestion(free))) return;

    setSaving(true);

    try {
      // ================================================
      // PURCHASE ORDER RPC
      // ================================================

      if (receivingMode === "purchase_order") {
        const poPayload = poLines.map(({ item, input }) => ({
          purchase_order_item_id: item.id,
          purchase_qty: Number(input.purchase_qty),
          lot_code: input.lot_code.trim(),
          manufacture_date: input.manufacture_date || null,
          expiry_date: input.expiry_date,
        }));

        if (poPayload.length === 0) {
          throw new Error("กรุณาระบุจำนวนสินค้าที่ต้องการรับ");
        }

        const args = {
            p_purchase_order_id: selectedPurchaseOrderId,
            p_supplier_invoice_no: invoiceNo.trim() || null,
            p_notes: receiptNotes.trim() || null,
            p_items: poPayload,
        };
        const { data, error: rpcError } = await supabase.rpc("receive_purchase_order_stock", {
          ...args,
          p_idempotency_key: receiptRequestId(args),
        });

        if (rpcError) {
          throw new Error(describeRpcError(rpcError));
        }

        const result = data as unknown as Partial<SaveResult>;

        setMessage(
          `รับสินค้าจาก PO เรียบร้อยแล้ว${
            result.receipt_number
              ? ` เลขที่ใบรับ ${result.receipt_number}`
              : ""
          }`
        );

        setInvoiceNo("");
        setSupplierId("");
        setReceiptNotes("");
        setSelectedPurchaseOrderId("");
        setPurchaseOrderItems([]);
        setPoReceiptInputs({});
        setOrderReload((n) => n + 1);
      } else {
        // ================================================
        // NORMAL RECEIVING RPC (KEEP EXISTING FLOW)
        // ================================================

        const payload = receiptLines.map((line) => ({
          ingredient_id: line.ingredient_id,
          purchase_unit_code: line.purchase_unit_code,
          purchase_qty: Number(line.purchase_qty),
          total_cost: Number(getLineCost(line)),
          lot_code: line.lot_code.trim(),
          manufacture_date: line.manufacture_date || null,
          expiry_date: line.expiry_date,
        }));

        const args = {
            p_warehouse_id: warehouseId,
            p_supplier_id: supplierId || null,
            p_supplier_invoice_no: invoiceNo.trim() || null,
            p_notes: receiptNotes.trim() || null,
            p_items: payload,
        };
        const { data, error: rpcError } = await supabase.rpc("receive_stock", {
          ...args,
          p_idempotency_key: receiptRequestId(args),
        });

        if (rpcError) {
          throw new Error(describeRpcError(rpcError));
        }

        const result = data as unknown as SaveResult;

        setMessage(
          `รับสินค้าเรียบร้อย! เลขที่ใบรับ ${result.receipt_number} ` +
          `จำนวน ${result.items_count} รายการ`
        );

        setInvoiceNo("");
        setSupplierId("");
        setReceiptNotes("");

        setLines([makeEmptyLine(crypto.randomUUID())]);
      }

      pendingReceipt.current = null;
      await refreshInventory(organizationId);
    } catch (err) {
      setError(
        err instanceof Error
          ? `รับสินค้าไม่สำเร็จ: ${err.message}`
          : "เกิดข้อผิดพลาดที่ไม่ทราบสาเหตุ"
      );
    } finally {
      setSaving(false);
    }
  }

  // ==================================================
  // SUMMARY VALUES
  // ==================================================

  const totalOnHandItems = new Set(
    balances.filter((item) => Number(item.on_hand_qty_base) > 0).map((item) => item.ingredient_id)
  ).size;

  const getIngredientName = (ingredientId: string) => {
    const ingredient = allIngredients.find((item) => item.id === ingredientId);
    if (!ingredient) return "ไม่พบชื่อวัตถุดิบ";
    return ingredient.is_active ? ingredient.name : `${ingredient.name} (ปิดใช้งาน)`;
  };

  const getIngredientUnit = (ingredientId: string) => {
    const ingredient = allIngredients.find(
      (item) => item.id === ingredientId
    );

    return ingredient
      ? BASE_LABELS[ingredient.base_unit_code] ?? ""
      : "";
  };

  const estimatedTotalCost = lines.reduce(
    (sum, line) => sum + (Number(getLineCost(line)) || 0),
    0
  );

  // ==================================================
  // LOADING
  // ==================================================

  if (loading) {
    return (
      <main className="min-h-screen bg-[#F5F7FB] p-6 text-slate-800">
        <div className="mx-auto max-w-6xl rounded-xl border border-slate-200 bg-white p-8 text-center">
          กำลังโหลดข้อมูลคลังสินค้า...
        </div>
      </main>
    );
  }

  // ==================================================
  // MAIN UI
  // ==================================================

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
              รับวัตถุดิบเข้าคลัง
            </h1>

            <p className="mt-1 text-sm text-slate-500">
              บันทึกการซื้อ ล็อตสินค้า ต้นทุน และวันหมดอายุ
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

        {/* FEEDBACK */}
        {error && (
          <div
            role="alert"
            className="rounded-lg border border-red-200 bg-red-50 p-4 text-sm text-red-800"
          >
            <strong>เกิดข้อผิดพลาด:</strong> {error}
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
            title="รายการวัตถุดิบในคลัง"
            value={totalOnHandItems}
            description="จำนวนชนิดที่มียอดคงเหลือ"
          />

          <SummaryCard
            title="ล็อตที่ต้องตรวจสอบ"
            value={lotsToCheck}
            description={`ยังมีของเหลือ และหมดอายุแล้วหรือจะหมดใน ${NEAR_EXPIRY_DAYS} วัน`}
            warning={lotsToCheck > 0}
          />

          <SummaryCard
            title="ล็อตที่แสดงด้านล่าง"
            value={lots.length}
            description="ล่าสุดไม่เกิน 30 ล็อต"
          />
        </section>

        {/* RECEIVING FORM */}
        <form onSubmit={handleSubmit} className="space-y-6">

          {/* HEADER INFORMATION */}
          <section className="rounded-xl border border-slate-200 bg-white p-5 shadow-sm">
            <div className="mb-5">
              <h2 className="text-lg font-semibold text-slate-900">
                1. ข้อมูลการรับสินค้า
              </h2>

              <p className="mt-1 text-sm text-slate-500">
                วันที่รับเข้า {formatThaiDate(today)} · ตรวจวันผลิตและวันหมดอายุตามฉลากก่อนยืนยัน
              </p>
            </div>

  {/* RECEIVING MODE */}
  <div className="mb-5 rounded-lg border border-emerald-200 bg-emerald-50 p-4">
    <label className="mb-2 block text-sm font-semibold text-slate-800">
      รูปแบบการรับสินค้า
    </label>

    <select
      value={receivingMode}
      onChange={(e) => {
        const mode = e.target.value as ReceivingMode;
        setReceivingMode(mode);

        // The supplier of an order must not stay behind on the next general receipt.
        setSupplierId("");
        setSelectedPurchaseOrderId("");
        setPurchaseOrderItems([]);
      }}
      className="w-full rounded-lg border border-slate-300 bg-white px-3 py-3 text-sm outline-none focus:border-emerald-700 focus:ring-2 focus:ring-emerald-100"
    >
      <option value="normal">
        รับสต๊อกทั่วไป
      </option>
      <option value="purchase_order">
        รับสินค้าจากใบสั่งซื้อ (PO)
      </option>
    </select>

    {receivingMode === "purchase_order" && (
      <div className="mt-4">
        <label className="mb-2 block text-sm font-medium text-slate-700">
          เลือกใบสั่งซื้อที่ต้องการรับ
        </label>

        <select
          value={selectedPurchaseOrderId}
          onChange={(e) =>
            void handlePurchaseOrderChange(e.target.value)
          }
          disabled={loadingPurchaseOrder}
          className="w-full rounded-lg border border-slate-300 bg-white px-3 py-3 text-sm outline-none focus:border-emerald-700 focus:ring-2 focus:ring-emerald-100 disabled:opacity-60"
        >
          <option value="">
            -- เลือกใบสั่งซื้อ --
          </option>

          {purchaseOrders.map((po) => (
            <option key={po.id} value={po.id}>
              {po.po_number} · {suppliers.find((item) => item.id === po.supplier_id)?.name ?? "ผู้จำหน่ายที่ปิดใช้งาน"} · {PO_STATUS_LABELS[po.status] ?? po.status}
            </option>
          ))}
        </select>

        {loadingPurchaseOrder && (
          <p className="mt-2 text-sm text-emerald-800">
            กำลังโหลดรายการสินค้า...
          </p>
        )}

        {!loadingPurchaseOrder &&
          purchaseOrders.length === 0 && (
            <p className="mt-2 text-sm text-amber-700">
              ไม่มีใบสั่งซื้อที่อนุมัติแล้วหรือยังรับไม่ครบ
            </p>
          )}

        {!loadingPurchaseOrder && !selectedPurchaseOrderId && (
          <button type="button" onClick={() => setOrderReload((n) => n + 1)}
            className="mt-2 min-h-9 text-sm font-medium text-emerald-800 underline underline-offset-2">
            โหลดรายการใบสั่งซื้อใหม่
          </button>
        )}

        {!loadingPurchaseOrder &&
          selectedPurchaseOrderId &&
          purchaseOrderItems.length > 0 && (
            <p className="mt-2 text-sm text-green-700">
              พบรายการสินค้าค้างรับ {purchaseOrderItems.length} รายการ
            </p>
          )}
      </div>
    )}
  </div>


            {warehouses.length === 0 && (
              <p className="rounded-lg bg-red-50 p-3 text-sm text-red-700">
                ไม่พบคลังที่เปิดใช้งาน กรุณาตรวจสอบการตั้งค่าคลังสินค้า
              </p>
            )}

            <div className="grid grid-cols-1 gap-4 md:grid-cols-2">

              <div>
                <label className="mb-2 block text-sm font-medium">
                  คลังสินค้า <span className="text-red-500">*</span>
                </label>

                <select
                  value={warehouseId}
                  onChange={(e) => setWarehouseId(e.target.value)}
                  required
                  disabled={receivingMode === "purchase_order"}
                  className="w-full rounded-lg border border-slate-300 bg-white px-3 py-3 text-sm text-slate-900 outline-none focus:border-emerald-700 focus:ring-2 focus:ring-emerald-100 disabled:bg-slate-100"
                >
                  <option value="">เลือกคลังสินค้า</option>

                  {warehouses.map((item) => (
                    <option key={item.id} value={item.id}>
                      {item.name}
                    </option>
                  ))}
                </select>
              </div>

              <div>
                <label className="mb-2 block text-sm font-medium">
                  ผู้จำหน่าย
                </label>

                <select
                  value={supplierId}
                  onChange={(e) => setSupplierId(e.target.value)}
                  disabled={receivingMode === "purchase_order"}
                  className="w-full rounded-lg border border-slate-300 bg-white px-3 py-3 text-sm text-slate-900 outline-none focus:border-emerald-700 focus:ring-2 focus:ring-emerald-100 disabled:bg-slate-100"
                >
                  <option value="">{receivingMode === "purchase_order" ? "ตามใบสั่งซื้อที่เลือก" : "ไม่ระบุผู้จำหน่าย"}</option>

                  {suppliers.map((item) => (
                    <option key={item.id} value={item.id}>
                      {item.name}
                    </option>
                  ))}
                </select>

                <p className="mt-1 text-xs text-slate-400">
                  {receivingMode === "purchase_order" ? "คลังและผู้จำหน่ายเป็นไปตามใบสั่งซื้อ" : "เพิ่มผู้จำหน่ายได้ที่หน้าผู้จำหน่าย"}
                </p>
              </div>

              <div>
                <label className="mb-2 block text-sm font-medium">
                  เลขที่บิลผู้ขาย
                </label>

                <input
                  value={invoiceNo}
                  onChange={(e) => setInvoiceNo(e.target.value)}
                  placeholder="เช่น INV-00125"
                  className="w-full rounded-lg border border-slate-300 px-3 py-3 text-sm outline-none focus:border-emerald-700 focus:ring-2 focus:ring-emerald-100"
                />
              </div>

              <div>
                <label className="mb-2 block text-sm font-medium">
                  หมายเหตุ
                </label>

                <input
                  value={receiptNotes}
                  onChange={(e) => setReceiptNotes(e.target.value)}
                  placeholder="รายละเอียดเพิ่มเติม..."
                  className="w-full rounded-lg border border-slate-300 px-3 py-3 text-sm outline-none focus:border-emerald-700 focus:ring-2 focus:ring-emerald-100"
                />
              </div>
            </div>
          </section>


{/* PURCHASE ORDER RECEIVING ITEMS */}
{receivingMode === "purchase_order" && (
  <section className="rounded-xl border border-slate-200 bg-white p-5 shadow-sm">
    <div className="mb-5">
      <h2 className="text-lg font-semibold text-slate-900">
        2. รายการสินค้าจากใบสั่งซื้อ
      </h2>
      <p className="mt-1 text-sm text-slate-500">
        กรอกเฉพาะสินค้าที่รับเข้าจริงในรอบนี้
      </p>
    </div>

    {!selectedPurchaseOrderId && (
      <p className="rounded-lg bg-amber-50 p-3 text-sm text-amber-800">
        กรุณาเลือกใบสั่งซื้อก่อน
      </p>
    )}

    {loadingPurchaseOrder && (
      <p className="text-sm text-slate-500">
        กำลังโหลดรายการสินค้า...
      </p>
    )}

    {selectedPurchaseOrderId &&
      !loadingPurchaseOrder &&
      purchaseOrderItems.length === 0 && (
        <p className="rounded-lg bg-green-50 p-3 text-sm text-green-700">
          ไม่มีรายการสินค้าค้างรับในใบสั่งซื้อนี้
        </p>
      )}

    <div className="space-y-5">
      {purchaseOrderItems.map((item, index) => {
        const ingredient = allIngredients.find(
          (i) => i.id === item.ingredient_id
        );

        const remainingBase =
          Number(item.ordered_qty_base) -
          Number(item.received_qty_base);

        const remainingPurchase =
          remainingBase / Number(item.conversion_factor);

        const input = poReceiptInputs[item.id] ?? {
          purchase_qty: "",
          lot_code: "",
          ...autoLotDates,
        };

        return (
          <div
            key={item.id}
            className="rounded-xl border border-slate-200 bg-[#FAFBFD] p-4"
          >
            <div className="mb-3">
              <h3 className="font-semibold text-slate-900">
                {index + 1}. {getIngredientName(item.ingredient_id)}
              </h3>

              {ingredient && !ingredient.is_active && (
                <p className="mt-1 text-sm font-medium text-amber-800">
                  วัตถุดิบนี้ปิดใช้งานอยู่ ต้องเปิดใช้งานที่หน้าวัตถุดิบก่อน จึงจะรับเข้าคลังได้
                </p>
              )}

              <p className="mt-1 text-sm text-slate-600">
                จำนวนสั่ง: {item.ordered_qty} {item.purchase_unit_code}
              </p>

              <p className="text-sm text-slate-600">
                รับแล้ว: {formatNumber(Number(item.received_qty_base) / Number(item.conversion_factor))} {item.purchase_unit_code}
              </p>

              <p className="font-medium text-emerald-800">
                ค้างรับ: {remainingPurchase.toFixed(3)}{" "}
                {item.purchase_unit_code}
              </p>

              <p className="mt-1 text-sm text-slate-600">
                ราคาตามใบสั่งซื้อ: {Number(item.unit_price).toLocaleString("th-TH", { maximumFractionDigits: 4 })}{" "}
                บาท/{item.purchase_unit_code}
                {Number(input.purchase_qty) > 0 && (
                  <strong className="text-slate-900">
                    {" · รับครั้งนี้ "}{formatCurrency(Number(input.purchase_qty) * Number(item.unit_price))}
                  </strong>
                )}
              </p>

              {Number(item.unit_price) === 0 && (
                <p className="mt-1 text-sm font-medium text-amber-800">
                  ใบสั่งซื้อนี้ราคา 0 บาท ถ้าไม่ใช่ของแถม ต้นทุนเมนูจะต่ำกว่าจริง ให้รับแบบ &quot;รับสต๊อกทั่วไป&quot; พร้อมราคาตามบิลแทน
                </p>
              )}
            </div>

            <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
              <div>
                <label className="mb-1 block text-sm font-medium">
                  จำนวนรับครั้งนี้
                </label>
                <input
                  type="number"
                  min="0"
                  max={remainingPurchase}
                  step="0.001"
                  value={input.purchase_qty}
                  onChange={(e) =>
                    setPoReceiptInputs((prev) => ({
                      ...prev,
                      [item.id]: {
                        ...input,
                        purchase_qty: e.target.value,
                      },
                    }))
                  }
                  placeholder="กรอกจำนวนรับ"
                  className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2.5 text-sm"
                />
              </div>

              <div>
                <label className="mb-1 block text-sm font-medium">
                  Lot Number
                </label>
                <input
                  value={input.lot_code}
                  onChange={(e) =>
                    setPoReceiptInputs((prev) => ({
                      ...prev,
                      [item.id]: {
                        ...input,
                        lot_code: e.target.value,
                      },
                    }))
                  }
                  placeholder="รหัสล็อตสินค้า"
                  className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2.5 text-sm"
                />
              </div>

              <LotDateFields
                receivedOn={today}
                ingredient={ingredient}
                draft={input}
                required={Number(input.purchase_qty) > 0}
                onChange={patch => setPoReceiptInputs(prev => ({
                  ...prev,
                  [item.id]: { ...(prev[item.id] ?? input), ...patch },
                }))}
              />
            </div>
          </div>
        );
      })}
    </div>
  </section>
)}

{receivingMode === "normal" && (
  <>
    <section className="rounded-xl border border-slate-200 bg-white p-5 shadow-sm">
            <div className="mb-5 flex flex-col justify-between gap-3 sm:flex-row sm:items-center">
              <div>
                <h2 className="text-lg font-semibold text-slate-900">
                  2. รายการวัตถุดิบที่รับเข้า
                </h2>

                <p className="mt-1 text-sm text-slate-500">
                  แต่ละรายการสามารถกำหนดล็อตและวันหมดอายุแยกกันได้
                </p>
              </div>

              <button
                type="button"
                onClick={addLine}
                disabled={lines.length >= 30 || ingredients.length === 0}
                className="rounded-lg border border-emerald-200 bg-emerald-50 px-4 py-2.5 text-sm font-medium text-emerald-800 hover:bg-emerald-100 disabled:opacity-50"
              >
                + เพิ่มรายการ
              </button>
            </div>

            {ingredients.length === 0 && (
              <div className="rounded-lg bg-amber-50 p-4 text-sm text-amber-800">
                ยังไม่มีวัตถุดิบที่เปิดใช้งาน กรุณาเพิ่มข้อมูลใน Ingredients Management ก่อน
              </div>
            )}

            <div className="space-y-5">
              {lines.map((line, index) => {
                const ingredient = ingredients.find(
                  (item) => item.id === line.ingredient_id
                );

                const options = getUnitOptions(line.ingredient_id);

                const estimate = getLineEstimate(line);

                const hint = priceHints.get(line.rowKey) ?? null;
                const usesFolderPrice = line.cost_mode === "auto" && hint !== null && hint.total !== null;

                return (
                  <div
                    key={line.rowKey}
                    className="rounded-xl border border-slate-200 bg-[#FAFBFD] p-4"
                  >
                    <div className="mb-4 flex items-center justify-between">
                      <h3 className="font-semibold text-slate-900">
                        รายการที่ {index + 1}
                      </h3>

                      {lines.length > 1 && (
                        <button
                          type="button"
                          onClick={() => removeLine(line.rowKey)}
                          className="rounded-md px-3 py-1.5 text-xs font-medium text-red-600 hover:bg-red-50"
                        >
                          ลบรายการ
                        </button>
                      )}
                    </div>

                    <div className="grid grid-cols-1 gap-4 md:grid-cols-2">

                      {/* INGREDIENT */}
                      <div>
                        <label className="mb-1.5 block text-sm font-medium">
                          วัตถุดิบ *
                        </label>

                        <select
                          required
                          value={line.ingredient_id}
                          onChange={(e) => {
                            changeIngredient(line, e.target.value);
                          }}
                          className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2.5 text-sm"
                        >
                          <option value="">เลือกวัตถุดิบ</option>

                          {ingredients.map((item) => (
                            <option key={item.id} value={item.id}>
                              {item.name}
                            </option>
                          ))}
                        </select>
                      </div>

                      {/* PURCHASE UNIT */}
                      <div>
                        <label className="mb-1.5 block text-sm font-medium">
                          หน่วยที่ซื้อ *
                        </label>

                        <select
                          required
                          value={line.purchase_unit_code}
                          onChange={(e) =>
                            updateLine(line.rowKey, {
                              purchase_unit_code: e.target.value,
                            })
                          }
                          disabled={!ingredient}
                          className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2.5 text-sm disabled:bg-slate-100"
                        >
                          <option value="">เลือกหน่วย</option>

                          {options.map((unit) => (
                            <option key={unit.code} value={unit.code}>
                              {unit.name_th} ({unit.symbol})
                            </option>
                          ))}
                        </select>
                      </div>

                      {/* QUANTITY */}
                      <div>
                        <label className="mb-1.5 block text-sm font-medium">
                          จำนวนที่ซื้อ *
                        </label>

                        <input
                          type="number"
                          min="0.001"
                          step="0.001"
                          required
                          value={line.purchase_qty}
                          onChange={(e) =>
                            updateLine(line.rowKey, {
                              purchase_qty: e.target.value,
                            })
                          }
                          placeholder="เช่น 10"
                          className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2.5 text-sm"
                        />
                      </div>

                      {/* TOTAL COST */}
                      <div>
                        <label className="mb-1.5 block text-sm font-medium">
                          ราคาซื้อรวม (บาท) *
                        </label>

                        <input
                          type="number"
                          min="0"
                          step="0.01"
                          required
                          value={getLineCost(line)}
                          onChange={(e) =>
                            // A typed cost stays as typed, whatever the folders say.
                            updateLine(line.rowKey, {
                              total_cost: e.target.value,
                              cost_mode: "manual",
                            })
                          }
                          placeholder="เช่น 1200"
                          aria-label="ราคาซื้อรวม (บาท)"
                          aria-describedby={`cost-hint-${line.rowKey}`}
                          className={`w-full rounded-lg border px-3 py-2.5 text-sm ${
                            usesFolderPrice ? "border-emerald-400 bg-emerald-50" : "border-slate-300 bg-white"
                          }`}
                        />

                        <div id={`cost-hint-${line.rowKey}`} className="mt-1 space-y-0.5 text-xs">
                          {hint?.tier && (
                            <p className={usesFolderPrice ? "text-emerald-800" : "text-slate-600"}>
                              {usesFolderPrice ? "เติมจากแฟ้มเปรียบเทียบราคา" : "แฟ้มเปรียบเทียบราคา"}:{" "}
                              {formatCurrency(hint.tier.perUnit)}/{hint.label}
                              {hint.tier.minQty > 0 && ` (ราคาซื้อตั้งแต่ ${formatNumber(hint.tier.minQty)} ${hint.label})`}
                              {hint.tier.quote.product_name && ` · ${hint.tier.quote.product_name}`}
                              {" · จด "}{formatThaiDate(hint.tier.quote.observed_on)}
                              {hint.tier.promo && (
                                <strong className="font-semibold text-rose-700">
                                  {" · ราคาโปรถึง "}{formatThaiDate(hint.tier.promo.to)}
                                </strong>
                              )}
                              {usesFolderPrice && " · ถ้าบิลจริงไม่ตรง พิมพ์ทับได้"}
                            </p>
                          )}

                          {hint && !usesFolderPrice && hint.total !== null && (
                            <button
                              type="button"
                              onClick={() => updateLine(line.rowKey, { cost_mode: "auto" })}
                              className="min-h-8 font-medium text-emerald-800 underline underline-offset-2"
                            >
                              ใช้ราคาจากแฟ้ม {formatCurrency(hint.total)}
                            </button>
                          )}

                          {hint?.next && (
                            <p className="font-medium text-amber-800">
                              {hint.tier
                                ? `ซื้อรวมตั้งแต่ ${formatNumber(hint.next.minQty)} ${hint.label} (เพิ่มอีก ${formatNumber(roundQty(hint.next.minQty - hint.comparisonQty))} ${hint.label}) จะได้ ${formatCurrency(hint.next.perUnit)}/${hint.label}`
                                : `ผู้จำหน่ายนี้ขาย ${formatCurrency(hint.next.perUnit)}/${hint.label} เมื่อซื้อตั้งแต่ ${formatNumber(hint.next.minQty)} ${hint.label} กรอกราคาเองถ้าซื้อน้อยกว่านี้`}
                            </p>
                          )}

                          {!hint && ingredientsWithPrices.has(line.ingredient_id) && (
                            <p className="text-slate-600">
                              {supplierId
                                ? "แฟ้มราคายังไม่มีราคาของผู้จำหน่ายนี้ (ชื่อแหล่งในแฟ้มต้องตรงกับชื่อผู้จำหน่าย)"
                                : "มีราคาในแฟ้มแล้ว เลือกผู้จำหน่ายด้านบนเพื่อเติมราคาให้"}
                            </p>
                          )}
                        </div>
                      </div>

                      {/* LOT CODE */}
                      <div>
                        <label className="mb-1.5 block text-sm font-medium">
                          Lot Number *
                        </label>

                        <input
                          required
                          value={line.lot_code}
                          onChange={(e) =>
                            updateLine(line.rowKey, {
                              lot_code: e.target.value,
                            })
                          }
                          placeholder="เช่น LOT-001"
                          className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2.5 text-sm"
                        />
                      </div>

                      <LotDateFields
                        key={line.ingredient_id}
                        receivedOn={today}
                        ingredient={ingredient}
                        draft={line}
                        required
                        onChange={patch => updateLine(line.rowKey, patch)}
                      />
                    </div>

                    {/* CALCULATION PREVIEW */}
                    {estimate && (
                      <div className="mt-4 grid grid-cols-1 gap-3 rounded-lg border border-emerald-100 bg-emerald-50 p-4 sm:grid-cols-3">
                        <div>
                          <p className="text-xs text-emerald-800">
                            จำนวนที่เข้าสต๊อก
                          </p>

                          <p className="mt-1 text-lg font-bold text-emerald-950">
                            {formatNumber(estimate.baseQty)}{" "}
                            {estimate.baseUnit}
                          </p>
                        </div>

                        <div>
                          <p className="text-xs text-emerald-800">
                            ต้นทุนต่อหน่วยฐาน
                          </p>

                          <p className="mt-1 text-lg font-bold text-emerald-950">
                            {formatCurrency(estimate.unitCost)}
                          </p>

                          <p className="text-xs text-emerald-800">
                            ต่อ {estimate.baseUnit}
                          </p>
                        </div>

                        <div>
                          <p className="text-xs text-emerald-800">
                            มูลค่ารับเข้า
                          </p>

                          <p className="mt-1 text-lg font-bold text-emerald-950">
                            {formatCurrency(
                              Number(getLineCost(line))
                            )}
                          </p>
                        </div>
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          </section>
  </>
)}

          {/* SUBMIT (shown in both normal and purchase_order modes) */}
          <section className="rounded-xl border border-slate-200 bg-white p-5 shadow-sm">
            <div className="flex flex-col justify-between gap-4 sm:flex-row sm:items-center">
              <div>
                {receivingMode === "normal" ? (
                  <>
                    <p className="text-sm text-slate-500">
                      จำนวน {lines.length} รายการ
                    </p>

                    <p className="mt-1 text-xl font-bold text-slate-900">
                      รวม {formatCurrency(estimatedTotalCost)}
                    </p>

                    <p className="mt-1 text-xs text-slate-500">
                      ยอดนี้เป็นราคาซื้อรวมตามที่กรอกก่อนยืนยันรับสินค้า
                    </p>
                  </>
                ) : (
                  <p className="text-sm text-slate-500">
                    {selectedPurchaseOrderId
                      ? `รายการตาม PO ${purchaseOrderItems.length} รายการ`
                      : "กรุณาเลือก Purchase Order ก่อนยืนยัน"}
                  </p>
                )}

                {!canManage && (
                  <p className="mt-2 text-xs font-medium text-red-600">
                    บัญชีนี้ไม่มีสิทธิ์รับสินค้า (ต้องเป็น owner / manager / purchasing
                    {role ? ` — สิทธิ์ปัจจุบัน: ${role}` : ""})
                  </p>
                )}
              </div>

              <button
                type="submit"
                disabled={
                  saving ||
                  !canManage ||
                  warehouses.length === 0 ||
                  ingredients.length === 0 ||
                  (receivingMode === "purchase_order" &&
                    (!selectedPurchaseOrderId ||
                      loadingPurchaseOrder ||
                      purchaseOrderItems.length === 0))
                }
                className="rounded-lg bg-emerald-800 px-6 py-3 font-semibold text-white shadow-sm transition hover:bg-emerald-900 disabled:cursor-not-allowed disabled:opacity-50"
              >
                {saving
                  ? "กำลังบันทึก..."
                  : "ยืนยันรับสินค้าเข้าคลัง"}
              </button>
            </div>
          </section>
</form>
        {/* CURRENT BALANCES */}
        <section className="rounded-xl border border-slate-200 bg-white p-5 shadow-sm">
          <h2 className="text-lg font-semibold text-slate-900">
            3. สต๊อกคงเหลือปัจจุบัน
          </h2>

          <p className="mt-1 text-sm text-slate-500">
            อัปเดตตามข้อมูลที่บันทึกในฐานข้อมูล
          </p>

          {balances.length === 0 ? (
            <div className="mt-5 rounded-lg border border-dashed border-slate-300 p-8 text-center text-sm text-slate-500">
              ยังไม่มีข้อมูลสต๊อก กรุณารับวัตถุดิบเข้าคลังก่อน
            </div>
          ) : (
            <div className="mt-4 overflow-x-auto">
              <table className="w-full min-w-[550px] text-left text-sm">
                <thead>
                  <tr className="border-b bg-slate-50 text-slate-500">
                    <th className="px-3 py-3">วัตถุดิบ</th>
                    <th className="px-3 py-3">จำนวนคงเหลือ</th>
                    <th className="px-3 py-3">หน่วยฐาน</th>
                  </tr>
                </thead>

                <tbody>
                  {balances.map((item) => (
                    <tr
                      key={
                        item.warehouse_id + "-" + item.ingredient_id
                      }
                      className="border-b last:border-0"
                    >
                      <td className="px-3 py-3 font-medium text-slate-900">
                        {getIngredientName(item.ingredient_id)}
                      </td>

                      <td className="px-3 py-3 font-semibold">
                        {formatNumber(
                          Number(item.on_hand_qty_base)
                        )}
                      </td>

                      <td className="px-3 py-3 text-slate-500">
                        {getIngredientUnit(item.ingredient_id)}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </section>

        {/* LOT HISTORY */}
        <section className="rounded-xl border border-slate-200 bg-white p-5 shadow-sm">
          <h2 className="text-lg font-semibold text-slate-900">
            4. ประวัติลอตสินค้า
          </h2>

          <p className="mt-1 text-sm text-slate-500">
            ตรวจสอบวันหมดอายุและจำนวนที่เหลือในแต่ละล็อต
          </p>

          {lots.length === 0 ? (
            <div className="mt-5 rounded-lg border border-dashed border-slate-300 p-8 text-center text-sm text-slate-500">
              ยังไม่มีประวัติล็อตสินค้า
            </div>
          ) : (
            <div className="mt-4 overflow-x-auto">
              <table className="w-full min-w-[750px] text-left text-sm">
                <thead>
                  <tr className="border-b bg-slate-50 text-slate-500">
                    <th className="px-3 py-3">วัตถุดิบ / Lot</th>
                    <th className="px-3 py-3">วันหมดอายุ</th>
                    <th className="px-3 py-3">จำนวนรับเข้า</th>
                    <th className="px-3 py-3">คงเหลือ</th>
                    <th className="px-3 py-3">ต้นทุน/หน่วยฐาน</th>
                    <th className="px-3 py-3">สถานะ</th>
                  </tr>
                </thead>

                <tbody>
                  {lots.map((lot) => {
                    const expiry = expiryState(lot.expiry_date, today);

                    return (
                      <tr key={lot.id} className="border-b last:border-0">
                        <td className="px-3 py-3">
                          <p className="font-medium text-slate-900">
                            {getIngredientName(lot.ingredient_id)}
                          </p>

                          <p className="mt-1 text-xs text-slate-500">
                            {lot.lot_code}
                          </p>
                        </td>

                        <td className="px-3 py-3">
                          {new Date(
                            lot.expiry_date + "T00:00:00"
                          ).toLocaleDateString("th-TH")}
                        </td>

                        <td className="px-3 py-3">
                          {formatNumber(
                            Number(lot.received_qty_base)
                          )}
                        </td>

                        <td className="px-3 py-3 font-semibold">
                          {formatNumber(
                            Number(lot.remaining_qty_base)
                          )}
                        </td>

                        <td className="px-3 py-3">
                          {formatCurrency(
                            Number(lot.unit_cost_base)
                          )}
                          <span className="text-xs text-slate-400">
                            {" / "}
                            {getIngredientUnit(lot.ingredient_id)}
                          </span>
                        </td>

                        <td className="px-3 py-3">
                          <span
                            className={
                              "inline-block rounded-full px-2.5 py-1 text-xs font-medium " +
                              (Number(lot.remaining_qty_base) <= 0 ? "bg-slate-100 text-slate-600" : EXPIRY_STYLES[expiry])
                            }
                          >
                            {Number(lot.remaining_qty_base) <= 0
                              ? "หมดสต๊อก"
                              : expiryLabel(lot.expiry_date, today)}
                          </span>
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
        <footer className="pb-6 text-center text-xs text-slate-400">
          ลับแล lablarr · ระบบจัดการร้าน
        </footer>

      </div>
    </main>
  );
}

// ==================================================
// SUMMARY CARD
// ==================================================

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
