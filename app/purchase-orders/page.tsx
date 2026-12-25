
"use client";

import { readAll } from "@/lib/read-all";

import {
  Fragment,
  useCallback,
  useEffect,
  useMemo,
  useState,
} from "react";
import { useRouter } from "next/navigation";
import { createClient } from "@/lib/supabase/client";
import { formatThaiDate } from "@/lib/format";
import { closeOrderQuestion, zeroPriceQuestion } from "@/lib/purchase";
import { isMissingFeature } from "@/lib/finance";

type Role = "owner" | "manager" | "purchasing" | "kitchen";

type PurchaseOrder = {
  id: string;
  organization_id: string;
  warehouse_id: string;
  supplier_id: string;
  po_number: string;
  status:
    | "draft"
    | "submitted"
    | "approved"
    | "partially_received"
    | "received"
    | "cancelled";
  expected_delivery_date: string | null;
  notes: string | null;
  created_at: string;
  created_by: string;
  submitted_at: string | null;
  approved_at: string | null;
  cancelled_at: string | null;
};

type Supplier = {
  id: string;
  name: string;
};

type Warehouse = {
  id: string;
  name: string;
};

type PurchaseOrderItem = {
  id: string;
  purchase_order_id: string;
  ingredient_id: string;
  purchase_unit_code: string;
  ordered_qty: number | string;
  conversion_factor: number | string;
  received_qty_base: number | string;
  unit_price: number | string;
  line_total: number | string;
};

type PurchaseOrderRow = PurchaseOrder & {
  supplier_name: string;
  warehouse_name: string;
  total_amount: number;
  items: (PurchaseOrderItem & { ingredient_name: string })[];
};

const STATUS_LABELS: Record<string, string> = {
  draft: "ฉบับร่าง",
  submitted: "รออนุมัติ",
  approved: "อนุมัติแล้ว รอรับของ",
  partially_received: "รับแล้วบางส่วน",
  received: "รับครบแล้ว",
  cancelled: "ยกเลิก",
};

const STATUS_STYLES: Record<string, string> = {
  draft: "bg-slate-100 text-slate-700",
  submitted: "bg-emerald-100 text-emerald-800",
  approved: "bg-green-100 text-green-700",
  partially_received: "bg-amber-100 text-amber-800",
  received: "bg-emerald-100 text-emerald-800",
  cancelled: "bg-red-100 text-red-700",
};

/** What to tell the user when the status could not be changed. */
function describeError(error: { code?: string; message: string }) {
  if (isMissingFeature(error)) {
    return "ยังยกเลิกใบสั่งซื้อจากหน้านี้ไม่ได้ กรุณารันไฟล์ supabase/pending/RUN-2026-12-25.sql ใน Supabase (SQL Editor) ก่อน";
  }
  if (/already closed|Only (draft|submitted) purchase orders/i.test(error.message)) {
    return "สถานะของใบนี้เปลี่ยนไปแล้ว กดโหลดใหม่เพื่อดูสถานะล่าสุด";
  }
  if (error.code === "42501" || /permission|Only owner/i.test(error.message)) return "บัญชีนี้ไม่มีสิทธิ์เปลี่ยนสถานะของใบนี้";
  return error.message;
}

function formatCurrency(value: number) {
  return new Intl.NumberFormat("th-TH", {
    style: "currency",
    currency: "THB",
  }).format(value);
}

const quantity = new Intl.NumberFormat("th-TH", { maximumFractionDigits: 3 });
const unitPrice = new Intl.NumberFormat("th-TH", { style: "currency", currency: "THB", maximumFractionDigits: 4 });

export default function PurchaseOrdersPage() {
  const router = useRouter();
  const supabase = useMemo(() => createClient(), []);

  const [organizationId, setOrganizationId] = useState("");
  const [role, setRole] = useState<Role | null>(null);

  const [purchaseOrders, setPurchaseOrders] =
    useState<PurchaseOrderRow[]>([]);

  const [loading, setLoading] = useState(true);
  const [savingId, setSavingId] = useState("");
  const [error, setError] = useState("");
  const [success, setSuccess] = useState("");
  const [openId, setOpenId] = useState("");

  const canSubmit =
    role === "owner" ||
    role === "manager" ||
    role === "purchasing";

  const canApprove =
    role === "owner" || role === "manager";

  const loadPurchaseOrders = useCallback(
    async (orgId: string) => {
      const [orders, suppliers, warehouses, ingredients, items] = await Promise.all([
        readAll<PurchaseOrder>((from, to) => supabase
          .from("purchase_orders")
          .select("id, organization_id, warehouse_id, supplier_id, po_number, status, expected_delivery_date, notes, created_at, created_by, submitted_at, approved_at, cancelled_at")
          .eq("organization_id", orgId)
          .order("created_at", { ascending: false })
          .order("id")
          .range(from, to)),
        readAll<Supplier>((from, to) => supabase.from("suppliers").select("id, name")
          .eq("organization_id", orgId).order("id").range(from, to)),
        readAll<Warehouse>((from, to) => supabase.from("warehouses").select("id, name")
          .eq("organization_id", orgId).order("id").range(from, to)),
        readAll<{ id: string; name: string }>((from, to) => supabase.from("ingredients").select("id, name")
          .eq("organization_id", orgId).order("id").range(from, to)),
        readAll<PurchaseOrderItem>((from, to) => supabase.from("purchase_order_items")
          .select("id, purchase_order_id, ingredient_id, purchase_unit_code, ordered_qty, conversion_factor, received_qty_base, unit_price, line_total")
          .eq("organization_id", orgId).order("id").range(from, to)),
      ]);

      const supplierMap = new Map(
        suppliers.map((item) => [item.id, item.name])
      );

      const warehouseMap = new Map(
        warehouses.map((item) => [item.id, item.name])
      );

      const ingredientNames = new Map(ingredients.map((item) => [item.id, item.name]));
      const itemsByOrder = new Map<string, PurchaseOrderRow["items"]>();
      for (const item of items) {
        const lines = itemsByOrder.get(item.purchase_order_id) ?? [];
        lines.push({ ...item, ingredient_name: ingredientNames.get(item.ingredient_id) ?? "ไม่พบชื่อวัตถุดิบ" });
        itemsByOrder.set(item.purchase_order_id, lines);
      }

      const rows = orders.map((order) => ({
        ...order,
        supplier_name:
          supplierMap.get(order.supplier_id) ??
          "ไม่พบผู้จำหน่าย",
        warehouse_name:
          warehouseMap.get(order.warehouse_id) ??
          "ไม่พบคลัง",
        total_amount: (itemsByOrder.get(order.id) ?? []).reduce((sum, item) => sum + Number(item.line_total || 0), 0),
        items: itemsByOrder.get(order.id) ?? [],
      }));

      setPurchaseOrders(rows);
    },
    [supabase]
  );

  // Initialize authentication and organization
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

      const { data: member, error: memberError } =
        await supabase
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

      // Sent here by the new order page after it saved one.
      const created = new URLSearchParams(window.location.search).get("created");
      if (created !== null) {
        setSuccess(`สร้างใบสั่งซื้อ${created ? ` ${created}` : ""} เป็นฉบับร่างแล้ว ตรวจรายการแล้วกดส่งขออนุมัติ`);
        window.history.replaceState(null, "", window.location.pathname);
      }

      try {
        await loadPurchaseOrders(orgId);
      } catch (err) {
        setError(
          err instanceof Error
            ? err.message
            : "โหลดรายการใบสั่งซื้อไม่สำเร็จ"
        );
      } finally {
        if (!cancelled) {
          setLoading(false);
        }
      }
    }

    void initialize();

    return () => {
      cancelled = true;
    };
  }, [supabase, router, loadPurchaseOrders]);

  // Realtime refresh
  useEffect(() => {
    if (!organizationId) return;

    const channel = supabase
      .channel("purchase-orders-" + organizationId)
      .on(
        "postgres_changes",
        {
          event: "*",
          schema: "public",
          table: "purchase_orders",
          filter: "organization_id=eq." + organizationId,
        },
        () => {
          void loadPurchaseOrders(organizationId);
        }
      )
      .on(
        "postgres_changes",
        {
          event: "*",
          schema: "public",
          table: "purchase_order_items",
          filter: "organization_id=eq." + organizationId,
        },
        () => {
          void loadPurchaseOrders(organizationId);
        }
      )
      .subscribe();

    return () => {
      void supabase.removeChannel(channel);
    };
  }, [supabase, organizationId, loadPurchaseOrders]);

  async function updateStatus(
    order: PurchaseOrderRow,
    action: "submit" | "approve" | "close"
  ) {
    const purchaseOrderId = order.id;
    if (action === "approve") {
      const free = order.items.filter((item) => Number(item.unit_price) === 0).map((item) => item.ingredient_name);
      if (free.length && !window.confirm(zeroPriceQuestion(free))) return;
    }

    const partlyReceived = order.items.some((item) => Number(item.received_qty_base) > 0);
    if (action === "close" && !window.confirm(closeOrderQuestion(order.po_number, order.supplier_name, partlyReceived))) return;

    setError("");
    setSuccess("");
    setSavingId(purchaseOrderId);

    const rpcName = {
      submit: "submit_purchase_order",
      approve: "approve_purchase_order",
      close: "close_purchase_order",
    }[action];

    const { error: rpcError } = await supabase.rpc(
      rpcName,
      {
        p_purchase_order_id: purchaseOrderId,
      }
    );

    if (rpcError) {
      setError(describeError(rpcError));
      setSavingId("");
      return;
    }

    setSuccess(`${{
      submit: "ส่งขออนุมัติแล้ว",
      approve: "อนุมัติแล้ว รับของได้ที่หน้ารับวัตถุดิบ",
      close: partlyReceived ? "ปิดใบแล้ว ไม่รอของที่เหลือ" : "ยกเลิกใบสั่งซื้อแล้ว",
    }[action]} · ${order.po_number}`);

    try {
      await loadPurchaseOrders(organizationId);
    } catch (err) {
      setError(
        err instanceof Error
          ? err.message
          : "เปลี่ยนสถานะสำเร็จ แต่โหลดข้อมูลใหม่ไม่สำเร็จ"
      );
    }

    setSavingId("");
  }

  const totalOrders = purchaseOrders.length;

  const draftCount = purchaseOrders.filter(
    (item) => item.status === "draft"
  ).length;

  const pendingCount = purchaseOrders.filter(
    (item) => item.status === "submitted"
  ).length;

  // What is still on its way: the number that tells how much money is committed.
  const openValue = purchaseOrders
    .filter((item) => item.status === "approved" || item.status === "partially_received")
    .reduce((sum, order) => sum + order.items.reduce((left, item) => left + Math.max(0,
      Number(item.ordered_qty) - Number(item.received_qty_base) / Number(item.conversion_factor)) * Number(item.unit_price), 0), 0);

  return (
    <main className="min-h-screen lablarr-workspace p-4 sm:p-6">
      <div className="mx-auto max-w-7xl space-y-6">
        <header className="lablarr-page-header flex flex-col justify-between gap-4 sm:flex-row sm:items-center">
          <div>
            <p className="text-sm text-slate-500">
              จัดซื้อ
            </p>
            <h1 className="mt-1 text-2xl font-bold text-emerald-950">
              ใบสั่งซื้อ (PO)
            </h1>
            <p className="mt-1 text-sm text-slate-500">
              ฉบับร่าง → ส่งขออนุมัติ → อนุมัติ → รับของเข้าคลัง
            </p>
          </div>

          <button
            type="button"
            onClick={() => router.push("/purchase-orders/new")}
            disabled={!canSubmit}
            className="rounded-lg bg-emerald-800 px-5 py-3 text-sm font-semibold text-white hover:bg-emerald-900 disabled:cursor-not-allowed disabled:opacity-50"
          >
            + สร้างใบสั่งซื้อ
          </button>
        </header>

        {error && (
          <div className="rounded-lg border border-red-200 bg-red-50 p-4 text-sm text-red-700">
            {error}
          </div>
        )}

        {success && (
          <div className="rounded-lg border border-green-200 bg-green-50 p-4 text-sm text-green-700">
            {success}
          </div>
        )}

        <section className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
          <SummaryCard
            title="ใบสั่งซื้อทั้งหมด"
            value={totalOrders.toLocaleString("th-TH")}
          />
          <SummaryCard
            title="ฉบับร่าง"
            value={draftCount.toLocaleString("th-TH")}
          />
          <SummaryCard
            title="รออนุมัติ"
            value={pendingCount.toLocaleString("th-TH")}
          />
          <SummaryCard
            title="มูลค่าของที่ยังรอรับ"
            value={formatCurrency(openValue)}
          />
        </section>

        <section className="overflow-hidden rounded-xl border border-slate-200 bg-white shadow-sm">
          <div className="flex items-center justify-between border-b border-slate-200 p-5">
            <h2 className="font-semibold text-slate-900">
              รายการใบสั่งซื้อ
            </h2>

            <button
              type="button"
              onClick={() => {
                if (organizationId) {
                  void loadPurchaseOrders(organizationId);
                }
              }}
              className="text-sm font-medium text-emerald-700 hover:text-emerald-900"
            >
              โหลดใหม่
            </button>
          </div>

          {loading ? (
            <div className="p-10 text-center text-sm text-slate-500">
              กำลังโหลดใบสั่งซื้อ…
            </div>
          ) : purchaseOrders.length === 0 ? (
            <div className="p-10 text-center">
              <p className="font-medium text-slate-700">
                ยังไม่มีใบสั่งซื้อ
              </p>
              <p className="mt-2 text-sm text-slate-500">
                สร้างใบสั่งซื้อแรกเพื่อเริ่มใช้งาน
              </p>
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full min-w-[950px] text-left text-sm">
                <thead>
                  <tr className="bg-slate-50 text-slate-500">
                    <th className="px-4 py-3">เลขที่</th>
                    <th className="px-4 py-3">ผู้จำหน่าย</th>
                    <th className="px-4 py-3">คลัง</th>
                    <th className="px-4 py-3">วันที่คาดว่าจะได้รับ</th>
                    <th className="px-4 py-3 text-right">ยอดรวม</th>
                    <th className="px-4 py-3">สถานะ</th>
                    <th className="px-4 py-3">จัดการ</th>
                  </tr>
                </thead>

                <tbody>
                  {purchaseOrders.map((order) => (
                    <Fragment key={order.id}>
                    <tr
                      className="border-t border-slate-100 hover:bg-slate-50"
                    >
                      <td className="px-4 py-4">
                        <p className="font-semibold text-slate-900">
                          {order.po_number}
                        </p>
                        <p className="mt-1 text-xs text-slate-400">
                          {new Date(
                            order.created_at
                          ).toLocaleDateString("th-TH")}
                        </p>
                        <button type="button" aria-expanded={openId === order.id} aria-controls={`po-items-${order.id}`}
                          onClick={() => setOpenId((current) => (current === order.id ? "" : order.id))}
                          className="mt-1 min-h-8 text-xs font-semibold text-emerald-800 underline underline-offset-2">
                          {openId === order.id ? "ซ่อนรายการ" : `ดูรายการ (${order.items.length})`}
                        </button>
                      </td>

                      <td className="px-4 py-4">
                        {order.supplier_name}
                      </td>

                      <td className="px-4 py-4">
                        {order.warehouse_name}
                      </td>

                      <td className="px-4 py-4">
                        {order.expected_delivery_date ? formatThaiDate(order.expected_delivery_date) : "-"}
                      </td>

                      <td className="px-4 py-4 text-right font-semibold">
                        {formatCurrency(order.total_amount)}
                      </td>

                      <td className="px-4 py-4">
                        <span
                          className={
                            "inline-block rounded-full px-2.5 py-1 text-xs font-medium " +
                            (STATUS_STYLES[order.status] ??
                              "bg-slate-100 text-slate-700")
                          }
                        >
                          {order.status === "received" && order.cancelled_at
                            ? "ปิดแล้ว รับไม่ครบ"
                            : STATUS_LABELS[order.status] ?? order.status}
                        </span>
                      </td>

                      <td className="px-4 py-4">
                        <div className="flex gap-2">
                          {order.status === "draft" &&
                            canSubmit && (
                              <button
                                type="button"
                                disabled={
                                  savingId === order.id
                                }
                                onClick={() => void updateStatus(order, "submit")}
                                className="rounded-md bg-emerald-800 px-3 py-2 text-xs font-semibold text-white hover:bg-emerald-900 disabled:opacity-50"
                              >
                                {savingId === order.id
                                  ? "กำลังบันทึก…"
                                  : "ส่งขออนุมัติ"}
                              </button>
                            )}

                          {order.status === "submitted" &&
                            canApprove && (
                              <button
                                type="button"
                                disabled={
                                  savingId === order.id
                                }
                                onClick={() => void updateStatus(order, "approve")}
                                className="rounded-md bg-emerald-800 px-3 py-2 text-xs font-semibold text-white hover:bg-emerald-900 disabled:opacity-50"
                              >
                                {savingId === order.id
                                  ? "กำลังบันทึก…"
                                  : "อนุมัติ"}
                              </button>
                            )}

                          {(order.status === "draft" ? canSubmit
                            : canApprove && order.status !== "received" && order.status !== "cancelled") && (
                            <button
                              type="button"
                              disabled={savingId === order.id}
                              onClick={() => void updateStatus(order, "close")}
                              className="rounded-md border border-slate-300 px-3 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-100 disabled:opacity-50"
                            >
                              {order.status === "partially_received" ? "ปิดใบ ไม่รอที่เหลือ" : "ยกเลิก"}
                            </button>
                          )}
                        </div>
                      </td>
                    </tr>

                    {openId === order.id && (
                      <tr id={`po-items-${order.id}`} className="bg-[#f7f8f0]">
                        <td colSpan={7} className="px-4 py-3">
                          <ul className="max-w-3xl divide-y divide-[#e2e8dc]">
                            {order.items.map((item) => {
                              const received = Number(item.received_qty_base) / Number(item.conversion_factor);
                              return (
                                <li key={item.id} className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-0.5 py-2">
                                  <span className="font-medium text-slate-900">{item.ingredient_name}</span>
                                  <span className="tabular-nums text-slate-700">
                                    {quantity.format(Number(item.ordered_qty))} {item.purchase_unit_code} × {unitPrice.format(Number(item.unit_price))}
                                    {" = "}<strong>{formatCurrency(Number(item.line_total))}</strong>
                                  </span>
                                  {Number(item.unit_price) === 0 && (
                                    <span className="w-full text-xs font-medium text-amber-800">ราคา 0 บาท ถ้าไม่ใช่ของแถม ต้นทุนเมนูจะต่ำกว่าจริง</span>
                                  )}
                                  {received > 0 && (
                                    <span className="w-full text-xs text-slate-600">
                                      รับแล้ว {quantity.format(received)} จาก {quantity.format(Number(item.ordered_qty))} {item.purchase_unit_code}
                                    </span>
                                  )}
                                </li>
                              );
                            })}
                          </ul>
                          {order.notes && <p className="mt-2 text-xs text-slate-600">หมายเหตุ: {order.notes}</p>}
                        </td>
                      </tr>
                    )}
                    </Fragment>
                  ))}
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

function SummaryCard({
  title,
  value,
}: {
  title: string;
  value: string;
}) {
  return (
    <div className="rounded-xl border border-slate-200 bg-white p-5 shadow-sm">
      <p className="text-sm text-slate-500">{title}</p>
      <p className="mt-2 text-xl font-bold text-slate-900">
        {value}
      </p>
    </div>
  );
}
