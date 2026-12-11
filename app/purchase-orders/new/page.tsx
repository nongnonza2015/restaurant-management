
"use client";

import { useEffect, useMemo, useState } from "react";
import { useRouter } from "next/navigation";
import { createClient } from "@/lib/supabase/client";
import { ThaiDateInput } from "@/components/thai-date-input";
import {
  currentTiers, PER_UNIT, purchaseUnitPrice, quoteMinQty, quotePerUnit, roundQty, sourceKey, type Tier, type TierInput,
} from "@/lib/bulk-price";
import { readPriceQuotes } from "@/lib/price-quotes";
import { readAll } from "@/lib/read-all";

type Ingredient = {
  id: string;
  name: string;
  base_unit_code: string;
};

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
};

type Conversion = {
  ingredient_id: string;
  unit_code: string;
  factor_to_base: number;
};

// A price recorded in /price-compare. Its folder links it to an ingredient; its source name links it to a supplier.
type PriceQuote = {
  id: string;
  folder_id: string;
  source_name: string;
  price: number;
  pack_qty: number;
  unit_code: string;
  observed_on: string;
  discount_amount?: number;
  shipping_amount?: number;
  min_order_qty?: number | null;
};

type POItemForm = {
  key: string;
  ingredient_id: string;
  purchase_unit_code: string;
  ordered_qty: string;
  unit_price: string;
  // auto = follow the supplier's price in the price folders (bulk price once the amount reaches it); manual = typed.
  price_mode: "auto" | "manual";
};

type EditableField = "ingredient_id" | "purchase_unit_code" | "ordered_qty" | "unit_price";

const bahtFormat = new Intl.NumberFormat("th-TH", { style: "currency", currency: "THB", maximumFractionDigits: 2 });
const qtyFormat = new Intl.NumberFormat("th-TH", { maximumFractionDigits: 3 });
const unitPriceFormat = new Intl.NumberFormat("th-TH", { maximumFractionDigits: 4 });
const quoteDate = new Intl.DateTimeFormat("th-TH", { dateStyle: "medium", timeZone: "UTC" });

const UNIT_LABELS: Record<string, string> = {
  g: "กรัม (g)",
  kg: "กิโลกรัม (kg)",
  mg: "มิลลิกรัม (mg)",
  ml: "มิลลิลิตร (ml)",
  l: "ลิตร (L)",
  pcs: "ชิ้น (pcs)",
  pack: "แพ็ก (pack)",
};

function unitLabel(code: string, units: Unit[]) {
  const unit = units.find((item) => item.code === code);

  if (unit) {
    return `${unit.name_th} (${unit.symbol})`;
  }

  return UNIT_LABELS[code] ?? code;
}

function newItem(): POItemForm {
  return {
    key: "",
    ingredient_id: "",
    purchase_unit_code: "",
    ordered_qty: "1",
    unit_price: "0",
    price_mode: "auto",
  };
}

export default function NewPurchaseOrderPage() {
  const router = useRouter();
  const supabase = createClient();

  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [pageError, setPageError] = useState("");

  const [suppliers, setSuppliers] = useState<Supplier[]>([]);
  const [warehouses, setWarehouses] = useState<Warehouse[]>([]);
  const [ingredients, setIngredients] = useState<Ingredient[]>([]);
  const [units, setUnits] = useState<Unit[]>([]);
  const [conversions, setConversions] = useState<Conversion[]>([]);
  const [priceQuotes, setPriceQuotes] = useState<PriceQuote[]>([]);
  const [folderIngredient, setFolderIngredient] = useState<Record<string, string>>({});

  const [supplierId, setSupplierId] = useState("");
  const [warehouseId, setWarehouseId] = useState("");
  const [expectedDate, setExpectedDate] = useState("");
  const [notes, setNotes] = useState("");
  const [items, setItems] = useState<POItemForm[]>([
  { ...newItem(), key: "item-1" },
]);
  useEffect(() => {
    let cancelled = false;

    async function loadData() {
      setLoading(true);
      setPageError("");

      const {
        data: { user },
        error: authError,
      } = await supabase.auth.getUser();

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

      if (memberError || !member) {
        setPageError(
          memberError?.message ?? "ไม่พบข้อมูลร้านอาหารของบัญชีนี้"
        );
        setLoading(false);
        return;
      }

      const orgId = member.organization_id;

      // Prices from the price-compare folders that are linked to an ingredient. Optional: without them (no folders,
      // or 202612090001 not run) every price is typed by hand as before.
      const readFolderPrices = async () => {
        const [folders, quotes] = await Promise.all([
          readAll<{ id: string; ingredient_id: string }>((from, to) => supabase.from("price_compare_folders")
            .select("id, ingredient_id", { count: "exact" }).eq("organization_id", orgId)
            .not("ingredient_id", "is", null).order("id").range(from, to)),
          readPriceQuotes<PriceQuote>(supabase, orgId,
            "id, folder_id, source_name, price, pack_qty, unit_code, observed_on, created_at"),
        ]);
        return { folders, quotes: quotes.rows };
      };

      const [
        supplierResult,
        warehouseResult,
        ingredientResult,
        unitResult,
        conversionResult,
        folderPrices,
      ] = await Promise.all([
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
          .from("ingredients")
          .select("id, name, base_unit_code")
          .eq("organization_id", orgId)
          .eq("is_active", true)
          .order("name"),

        supabase
          .from("units")
          .select("code, name_th, symbol, dimension, factor_to_base")
          .order("code"),

        supabase
          .from("ingredient_unit_conversions")
          .select("ingredient_id, unit_code, factor_to_base")
          .eq("organization_id", orgId),

        readFolderPrices().catch(() => null),
      ]);

      if (cancelled) return;

      const firstError =
        supplierResult.error ??
        warehouseResult.error ??
        ingredientResult.error ??
        unitResult.error ??
        conversionResult.error;

      if (firstError) {
        setPageError("โหลดข้อมูลไม่สำเร็จ: " + firstError.message);
        setLoading(false);
        return;
      }

      const supplierData = (supplierResult.data ?? []) as Supplier[];
      const warehouseData = (warehouseResult.data ?? []) as Warehouse[];
      const ingredientData = (ingredientResult.data ?? []) as Ingredient[];
      const unitData = (unitResult.data ?? []) as Unit[];
      const conversionData = (conversionResult.data ?? []) as Conversion[];

      setSuppliers(supplierData);
      setWarehouses(warehouseData);
      setIngredients(ingredientData);
      setUnits(unitData);
      setConversions(conversionData);
      if (folderPrices) {
        setFolderIngredient(Object.fromEntries(folderPrices.folders.map((folder) => [folder.id, folder.ingredient_id])));
        setPriceQuotes(folderPrices.quotes);
      }

      setSupplierId(supplierData[0]?.id ?? "");
      setWarehouseId(warehouseData[0]?.id ?? "");

      setLoading(false);
    }

    loadData();

    return () => {
      cancelled = true;
    };
  }, [router, supabase]);

  const unitByCode = useMemo(
    () => Object.fromEntries(units.map((unit) => [unit.code, unit])) as Record<string, Unit>,
    [units]
  );

  // The selected supplier's current prices per ingredient (normal price and bulk prices), from the price folders
  // linked to that ingredient whose source name is the supplier's name.
  const supplierTiers = useMemo(() => {
    const tiersByIngredient = new Map<string, Tier<PriceQuote>[]>();
    const supplier = suppliers.find((entry) => entry.id === supplierId);
    if (!supplier) return tiersByIngredient;

    const supplierKey = sourceKey(supplier.name);
    const rows = new Map<string, TierInput<PriceQuote>[]>();
    for (const quote of priceQuotes) {
      const ingredientId = folderIngredient[quote.folder_id];
      if (!ingredientId || sourceKey(quote.source_name) !== supplierKey) continue;
      const baseUnit = unitByCode[ingredients.find((entry) => entry.id === ingredientId)?.base_unit_code ?? ""];
      const quoteUnit = unitByCode[quote.unit_code];
      const perUnit = quotePerUnit(quote, quoteUnit);
      if (!baseUnit || !perUnit || perUnit.dimension !== baseUnit.dimension) continue;
      const list = rows.get(ingredientId) ?? [];
      list.push({ quote, source: supplierKey, perUnit: perUnit.value, minQty: quoteMinQty(quote, quoteUnit) });
      rows.set(ingredientId, list);
    }
    for (const [ingredientId, list] of rows) {
      const [tiers] = currentTiers(list);
      if (tiers?.length) tiersByIngredient.set(ingredientId, tiers);
    }
    return tiersByIngredient;
  }, [suppliers, supplierId, priceQuotes, folderIngredient, ingredients, unitByCode]);

  /** What the price folders say this line costs from the selected supplier, or null when they say nothing. */
  function priceHint(item: POItemForm) {
    const tiers = supplierTiers.get(item.ingredient_id);
    const ingredient = ingredients.find((entry) => entry.id === item.ingredient_id);
    if (!tiers || !ingredient || !item.purchase_unit_code) return null;

    const baseUnit = unitByCode[ingredient.base_unit_code];
    const per = baseUnit && PER_UNIT[baseUnit.dimension];
    // Same factor as create_purchase_order: 1 for the base unit, otherwise the ingredient's own conversion.
    const factor = item.purchase_unit_code === ingredient.base_unit_code
      ? 1
      : conversions.find((entry) => entry.ingredient_id === ingredient.id && entry.unit_code === item.purchase_unit_code)
        ?.factor_to_base;
    if (!per || factor === undefined) return null;

    const perPurchaseUnit = (Number(factor) * Number(baseUnit.factor_to_base)) / per.factor;
    return { ...purchaseUnitPrice(tiers, Number(item.ordered_qty), perPurchaseUnit), label: per.label };
  }

  const hints = new Map(items.map((item) => [item.key, priceHint(item)]));

  /** The price the line is saved with: the folder price while in auto mode and one exists, else the typed price. */
  function effectivePrice(item: POItemForm) {
    const suggested = hints.get(item.key)?.unitPrice;
    return item.price_mode === "auto" && suggested !== null && suggested !== undefined
      ? suggested
      : Number(item.unit_price);
  }

  const totalAmount = items.reduce((sum, item) => {
    const qty = Number(item.ordered_qty);
    const price = effectivePrice(item);

    if (
      !Number.isFinite(qty) ||
      !Number.isFinite(price) ||
      qty <= 0 ||
      price < 0
    ) {
      return sum;
    }

    return sum + qty * price;
  }, 0);

  function getAvailableUnits(ingredientId: string) {
    const ingredient = ingredients.find(
      (item) => item.id === ingredientId
    );

    if (!ingredient) return [];

    const baseUnit = units.find(
      (unit) => unit.code === ingredient.base_unit_code
    );

    const configuredCodes = conversions
      .filter((item) => item.ingredient_id === ingredientId)
      .map((item) => item.unit_code);

    const allowedCodes = [
      ingredient.base_unit_code,
      ...configuredCodes,
    ];

    return units.filter((unit) => {
      return (
        allowedCodes.includes(unit.code) &&
        unit.dimension === baseUnit?.dimension
      );
    });
  }

  function updateItem(
    key: string,
    field: EditableField,
    value: string
  ) {
    setItems((previous) =>
      previous.map((item) => {
        if (item.key !== key) return item;

        const updated: POItemForm = { ...item, [field]: value };

        if (field === "ingredient_id") {
          const ingredient = ingredients.find(
            (entry) => entry.id === value
          );

          updated.purchase_unit_code =
            ingredient?.base_unit_code ?? "";
          // A new ingredient follows the price folders again.
          updated.price_mode = "auto";
        }

        if (field === "unit_price") {
          // A typed price stays as typed, whatever the folders say.
          updated.price_mode = "manual";
        }

        return updated;
      })
    );
  }

  function applyFolderPrice(key: string) {
    setItems((previous) =>
      previous.map((item) => (item.key === key ? { ...item, price_mode: "auto" } : item))
    );
  }

  function addItem() {
    if (items.length >= 30) {
      setPageError("ใบสั่งซื้อมีรายการได้สูงสุด 30 รายการ");
      return;
    }

    setPageError("");
    const key = crypto.randomUUID();
    setItems((prev) => [
      ...prev,
      { ...newItem(), key },
    ]);
  }

  function removeItem(key: string) {
    if (items.length <= 1) {
      setPageError("ใบสั่งซื้อต้องมีอย่างน้อย 1 รายการ");
      return;
    }

    setPageError("");
    setItems((previous) =>
      previous.filter((item) => item.key !== key)
    );
  }

  async function saveDraft() {
    setPageError("");

    if (!supplierId) {
      setPageError("กรุณาเลือก Supplier");
      return;
    }

    if (!warehouseId) {
      setPageError("กรุณาเลือกคลังสินค้า");
      return;
    }

    if (items.length < 1 || items.length > 30) {
      setPageError("ต้องมีรายการวัตถุดิบ 1 ถึง 30 รายการ");
      return;
    }

    for (let index = 0; index < items.length; index++) {
      const item = items[index];

      if (!item.ingredient_id) {
        setPageError(`กรุณาเลือกวัตถุดิบในรายการที่ ${index + 1}`);
        return;
      }

      if (!item.purchase_unit_code) {
        setPageError(`กรุณาเลือกหน่วยซื้อในรายการที่ ${index + 1}`);
        return;
      }

      const qty = Number(item.ordered_qty);
      const price = effectivePrice(item);

      if (!Number.isFinite(qty) || qty <= 0) {
        setPageError(`จำนวนในรายการที่ ${index + 1} ต้องมากกว่า 0`);
        return;
      }

      if (!Number.isFinite(price) || price < 0) {
        setPageError(`ราคาในรายการที่ ${index + 1} ต้องไม่ติดลบ`);
        return;
      }
    }

    setSaving(true);

    const payload = items.map((item) => ({
      ingredient_id: item.ingredient_id,
      purchase_unit_code: item.purchase_unit_code,
      ordered_qty: Number(item.ordered_qty),
      unit_price: effectivePrice(item),
    }));

    const { data, error } = await supabase.rpc(
      "create_purchase_order",
      {
        p_warehouse_id: warehouseId,
        p_supplier_id: supplierId,
        p_expected_delivery_date: expectedDate || null,
        p_notes: notes.trim() || null,
        p_items: payload,
      }
    );

    setSaving(false);

    if (error) {
      setPageError("สร้างใบสั่งซื้อไม่สำเร็จ: " + error.message);
      return;
    }

    const result = data as {
      purchase_order_id?: string;
      po_number?: string;
    };

    alert(
      `สร้างใบสั่งซื้อสำเร็จ${result?.po_number ? `: ${result.po_number}` : ""}`
    );

    router.push("/purchase-orders");
  }

  if (loading) {
    return (
      <main className="lablarr-workspace min-h-screen p-6">
        <p>กำลังโหลดข้อมูล...</p>
      </main>
    );
  }

  return (
    <main className="lablarr-workspace min-h-screen p-4 md:p-6">
      <div className="mx-auto max-w-6xl space-y-6">
      <div className="lablarr-page-header flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold text-emerald-950">
            สร้างใบสั่งซื้อ
          </h1>
          <p className="mt-1 text-sm text-gray-500">
            บันทึกเป็นฉบับร่างก่อน แล้วค่อยส่งให้ผู้ขาย
          </p>
        </div>

        <button
          type="button"
          onClick={() => router.push("/purchase-orders")}
          className="rounded-lg border px-4 py-2 text-sm hover:bg-gray-50"
        >
          กลับหน้ารายการ
        </button>
      </div>

      {pageError && (
        <div className="rounded-lg border border-red-200 bg-red-50 p-3 text-sm text-red-700">
          {pageError}
        </div>
      )}

      {(suppliers.length === 0 || warehouses.length === 0) && (
        <div className="rounded-lg border border-amber-200 bg-amber-50 p-3 text-sm text-amber-800">
          {!suppliers.length && "ยังไม่มี Supplier ที่ใช้งานได้ "}
          {!warehouses.length && "ยังไม่มีคลังสินค้าที่ใช้งานได้"}
        </div>
      )}

      <section className="rounded-xl border bg-white p-4 shadow-sm md:p-6">
        <h2 className="mb-4 text-lg font-semibold">
          ข้อมูลใบสั่งซื้อ
        </h2>

        <div className="grid gap-4 md:grid-cols-2">
          <label className="block">
            <span className="mb-1 block text-sm font-medium">
              Supplier *
            </span>
            <select
              value={supplierId}
              onChange={(event) => setSupplierId(event.target.value)}
              className="w-full rounded-lg border p-2.5"
            >
              <option value="">เลือก Supplier</option>
              {suppliers.map((supplier) => (
                <option key={supplier.id} value={supplier.id}>
                  {supplier.name}
                </option>
              ))}
            </select>
          </label>

          <label className="block">
            <span className="mb-1 block text-sm font-medium">
              คลังสินค้า *
            </span>
            <select
              value={warehouseId}
              onChange={(event) => setWarehouseId(event.target.value)}
              className="w-full rounded-lg border p-2.5"
            >
              <option value="">เลือกคลังสินค้า</option>
              {warehouses.map((warehouse) => (
                <option key={warehouse.id} value={warehouse.id}>
                  {warehouse.name}
                </option>
              ))}
            </select>
          </label>

          <div className="block">
            <span className="mb-1 block text-sm font-medium">
              วันที่คาดว่าจะได้รับ
            </span>
            <ThaiDateInput
              label="วันที่คาดว่าจะได้รับ"
              value={expectedDate}
              yearsBack={0}
              yearsForward={2}
              showToday
              onChange={setExpectedDate}
            />
          </div>

          <label className="block">
            <span className="mb-1 block text-sm font-medium">
              หมายเหตุ
            </span>
            <input
              value={notes}
              onChange={(event) => setNotes(event.target.value)}
              placeholder="หมายเหตุเพิ่มเติม"
              className="w-full rounded-lg border p-2.5"
            />
          </label>
        </div>
      </section>

      <section className="rounded-xl border bg-white p-4 shadow-sm md:p-6">
        <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
          <div className="min-w-0">
            <h2 className="text-lg font-semibold">
              รายการวัตถุดิบ
            </h2>
            <p className="mt-1 max-w-2xl text-xs text-gray-500">
              ราคาต่อหน่วยเติมให้จากแฟ้มเปรียบเทียบราคา เมื่อแฟ้มผูกกับวัตถุดิบและชื่อแหล่งตรงกับชื่อผู้จำหน่าย
              ถ้าจดราคาซื้อจำนวนมากไว้ (เช่น ตั้งแต่ 5 กก.) ราคาจะเปลี่ยนเองเมื่อจำนวนถึง แก้ราคาเองได้ทุกเมื่อ
            </p>
          </div>

          <button
            type="button"
            onClick={addItem}
            disabled={items.length >= 30}
            className="rounded-lg border px-4 py-2 text-sm font-medium hover:bg-gray-50 disabled:opacity-50"
          >
            + เพิ่มรายการ
          </button>
        </div>

        <div className="space-y-4">
          {items.map((item, index) => {
            const ingredient = ingredients.find(
              (entry) => entry.id === item.ingredient_id
            );

            const availableUnits = getAvailableUnits(
              item.ingredient_id
            );

            const hint = hints.get(item.key) ?? null;
            const usesFolderPrice =
              item.price_mode === "auto" && hint?.unitPrice !== null && hint?.unitPrice !== undefined;
            const linePrice = effectivePrice(item);

            return (
              <div
                key={item.key}
                className="rounded-lg border p-3 md:p-4"
              >
                <div className="mb-3 flex items-center justify-between">
                  <h3 className="font-medium">
                    รายการที่ {index + 1}
                  </h3>

                  <button
                    type="button"
                    onClick={() => removeItem(item.key)}
                    className="text-sm text-red-600 hover:underline"
                  >
                    ลบรายการ
                  </button>
                </div>

                <div className="grid gap-3 md:grid-cols-2 lg:grid-cols-4">
                  <label className="block lg:col-span-2">
                    <span className="mb-1 block text-sm">
                      วัตถุดิบ *
                    </span>
                    <select
                      value={item.ingredient_id}
                      onChange={(event) =>
                        updateItem(
                          item.key,
                          "ingredient_id",
                          event.target.value
                        )
                      }
                      className="w-full rounded-lg border p-2.5"
                    >
                      <option value="">เลือกวัตถุดิบ</option>
                      {ingredients.map((ingredientOption) => (
                        <option
                          key={ingredientOption.id}
                          value={ingredientOption.id}
                        >
                          {ingredientOption.name}
                        </option>
                      ))}
                    </select>

                    {ingredient && (
                      <p className="mt-1 text-xs text-gray-500">
                        หน่วยฐานสต๊อก:{" "}
                        {unitLabel(ingredient.base_unit_code, units)}
                      </p>
                    )}
                  </label>

                  <label className="block">
                    <span className="mb-1 block text-sm">
                      หน่วยซื้อ *
                    </span>
                    <select
                      value={item.purchase_unit_code}
                      onChange={(event) =>
                        updateItem(
                          item.key,
                          "purchase_unit_code",
                          event.target.value
                        )
                      }
                      disabled={!item.ingredient_id}
                      className="w-full rounded-lg border p-2.5 disabled:bg-gray-100"
                    >
                      <option value="">เลือกหน่วย</option>
                      {availableUnits.map((unit) => (
                        <option key={unit.code} value={unit.code}>
                          {unitLabel(unit.code, units)}
                        </option>
                      ))}
                    </select>

                    {ingredient &&
                      item.purchase_unit_code !==
                        ingredient.base_unit_code &&
                      item.purchase_unit_code && (
                        <p className="mt-1 text-xs text-emerald-800">
                          ตั้งค่า conversion แล้ว
                        </p>
                      )}
                  </label>

                  <label className="block">
                    <span className="mb-1 block text-sm">
                      จำนวนซื้อ *
                    </span>
                    <input
                      type="number"
                      min="0.001"
                      step="0.001"
                      value={item.ordered_qty}
                      onChange={(event) =>
                        updateItem(
                          item.key,
                          "ordered_qty",
                          event.target.value
                        )
                      }
                      className="w-full rounded-lg border p-2.5"
                    />
                  </label>

                  <label className="block">
                    <span className="mb-1 block text-sm">
                      ราคาต่อหน่วย *
                    </span>
                    <input
                      type="number"
                      min="0"
                      step="any"
                      value={usesFolderPrice ? String(hint?.unitPrice) : item.unit_price}
                      onChange={(event) =>
                        updateItem(
                          item.key,
                          "unit_price",
                          event.target.value
                        )
                      }
                      className={`w-full rounded-lg border p-2.5 ${usesFolderPrice ? "border-emerald-400 bg-emerald-50" : ""}`}
                    />

                    {hint && (
                      <span className="mt-1 block space-y-0.5 text-xs">
                        {hint.tier && (
                          <span className={`block ${usesFolderPrice ? "text-emerald-800" : "text-gray-600"}`}>
                            {usesFolderPrice ? "ใช้ราคาจากแฟ้มเปรียบเทียบราคา" : "แฟ้มเปรียบเทียบราคา"}:{" "}
                            {bahtFormat.format(hint.tier.perUnit)}/{hint.label}
                            {hint.tier.minQty > 0 && ` (ราคาซื้อตั้งแต่ ${qtyFormat.format(hint.tier.minQty)} ${hint.label})`}
                            {" · จด "}{quoteDate.format(new Date(`${hint.tier.quote.observed_on}T00:00:00Z`))}
                          </span>
                        )}
                        {!usesFolderPrice && hint.unitPrice !== null && (
                          <button
                            type="button"
                            onClick={() => applyFolderPrice(item.key)}
                            className="block font-medium text-emerald-800 underline underline-offset-2"
                          >
                            ใช้ราคาจากแฟ้ม {unitPriceFormat.format(hint.unitPrice)} บาท
                          </button>
                        )}
                        {hint.next && (
                          <span className="block font-medium text-amber-800">
                            {hint.tier
                              ? `ซื้อรวมตั้งแต่ ${qtyFormat.format(hint.next.minQty)} ${hint.label} (เพิ่มอีก ${qtyFormat.format(roundQty(hint.next.minQty - hint.comparisonQty))} ${hint.label}) จะได้ ${bahtFormat.format(hint.next.perUnit)}/${hint.label}`
                              : `ผู้จำหน่ายนี้ขาย ${bahtFormat.format(hint.next.perUnit)}/${hint.label} เมื่อซื้อตั้งแต่ ${qtyFormat.format(hint.next.minQty)} ${hint.label} กรอกราคาเองถ้าซื้อน้อยกว่านี้`}
                          </span>
                        )}
                      </span>
                    )}
                  </label>

                  <div className="flex items-end lg:col-span-2">
                    <div className="w-full rounded-lg bg-gray-50 p-3">
                      <p className="text-xs text-gray-500">
                        ยอดรายการ
                      </p>
                      <p className="text-lg font-semibold">
                        {(
                          Number(item.ordered_qty || 0) *
                          (Number.isFinite(linePrice) ? linePrice : 0)
                        ).toLocaleString("th-TH", {
                          minimumFractionDigits: 2,
                          maximumFractionDigits: 2,
                        })}{" "}
                        บาท
                      </p>
                    </div>
                  </div>
                </div>
              </div>
            );
          })}
        </div>
      </section>

      <section className="flex flex-wrap items-center justify-between gap-4 rounded-xl border bg-white p-4 shadow-sm md:p-6">
        <div>
          <p className="text-sm text-gray-500">
            ยอดรวมใบสั่งซื้อ
          </p>
          <p className="text-2xl font-bold">
            {totalAmount.toLocaleString("th-TH", {
              minimumFractionDigits: 2,
              maximumFractionDigits: 2,
            })}{" "}
            บาท
          </p>
        </div>

        <button
          type="button"
          onClick={saveDraft}
          disabled={
            saving ||
            suppliers.length === 0 ||
            warehouses.length === 0
          }
          className="rounded-lg bg-emerald-800 px-6 py-3 font-medium text-white hover:bg-emerald-900 disabled:cursor-not-allowed disabled:opacity-50"
        >
          {saving ? "กำลังบันทึก..." : "บันทึก Draft"}
        </button>
      </section>
      </div>
    </main>
  );
}
