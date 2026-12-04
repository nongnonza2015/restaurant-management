
"use client";

import {
  useCallback,
  useEffect,
  useMemo,
  useState,
} from "react";
import { useRouter } from "next/navigation";
import { createClient } from "@/lib/supabase/client";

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
  purchase_order_id: string;
  line_total: number | string;
};

type PurchaseOrderRow = PurchaseOrder & {
  supplier_name: string;
  warehouse_name: string;
  total_amount: number;
};

const STATUS_LABELS: Record<string, string> = {
  draft: "Draft",
  submitted: "Submitted",
  approved: "Approved",
  partially_received: "Partially received",
  received: "Received",
  cancelled: "Cancelled",
};

const STATUS_STYLES: Record<string, string> = {
  draft: "bg-slate-100 text-slate-700",
  submitted: "bg-blue-100 text-blue-700",
  approved: "bg-green-100 text-green-700",
  partially_received: "bg-amber-100 text-amber-800",
  received: "bg-emerald-100 text-emerald-800",
  cancelled: "bg-red-100 text-red-700",
};

function formatCurrency(value: number) {
  return new Intl.NumberFormat("th-TH", {
    style: "currency",
    currency: "THB",
  }).format(value);
}

function formatDate(value: string | null) {
  if (!value) return "-";

  return new Date(value + "T00:00:00").toLocaleDateString(
    "th-TH"
  );
}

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

  const canSubmit =
    role === "owner" ||
    role === "manager" ||
    role === "purchasing";

  const canApprove =
    role === "owner" || role === "manager";

  const loadPurchaseOrders = useCallback(
    async (orgId: string) => {
      const [
        orderResult,
        supplierResult,
        warehouseResult,
        itemResult,
      ] = await Promise.all([
        supabase
          .from("purchase_orders")
          .select(
            "id, organization_id, warehouse_id, supplier_id, po_number, status, expected_delivery_date, notes, created_at, created_by, submitted_at, approved_at"
          )
          .eq("organization_id", orgId)
          .order("created_at", { ascending: false }),

        supabase
          .from("suppliers")
          .select("id, name")
          .eq("organization_id", orgId),

        supabase
          .from("warehouses")
          .select("id, name")
          .eq("organization_id", orgId),

        supabase
          .from("purchase_order_items")
          .select("purchase_order_id, line_total")
          .eq("organization_id", orgId),
      ]);

      if (orderResult.error) {
        throw new Error(orderResult.error.message);
      }

      if (supplierResult.error) {
        throw new Error(supplierResult.error.message);
      }

      if (warehouseResult.error) {
        throw new Error(warehouseResult.error.message);
      }

      if (itemResult.error) {
        throw new Error(itemResult.error.message);
      }

      const suppliers = (supplierResult.data ?? []) as Supplier[];
      const warehouses = (warehouseResult.data ?? []) as Warehouse[];
      const items = (itemResult.data ?? []) as PurchaseOrderItem[];

      const supplierMap = new Map(
        suppliers.map((item) => [item.id, item.name])
      );

      const warehouseMap = new Map(
        warehouses.map((item) => [item.id, item.name])
      );

      const totals = new Map<string, number>();

      for (const item of items) {
        const current =
          totals.get(item.purchase_order_id) ?? 0;

        totals.set(
          item.purchase_order_id,
          current + Number(item.line_total || 0)
        );
      }

      const rows = (
        (orderResult.data ?? []) as PurchaseOrder[]
      ).map((order) => ({
        ...order,
        supplier_name:
          supplierMap.get(order.supplier_id) ??
          "Unknown supplier",
        warehouse_name:
          warehouseMap.get(order.warehouse_id) ??
          "Unknown warehouse",
        total_amount: totals.get(order.id) ?? 0,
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

      try {
        await loadPurchaseOrders(orgId);
      } catch (err) {
        setError(
          err instanceof Error
            ? err.message
            : "โหลดรายการ Purchase Orders ไม่สำเร็จ"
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
    purchaseOrderId: string,
    action: "submit" | "approve"
  ) {
    setError("");
    setSuccess("");
    setSavingId(purchaseOrderId);

    const rpcName =
      action === "submit"
        ? "submit_purchase_order"
        : "approve_purchase_order";

    const { error: rpcError } = await supabase.rpc(
      rpcName,
      {
        p_purchase_order_id: purchaseOrderId,
      }
    );

    if (rpcError) {
      setError(rpcError.message);
      setSavingId("");
      return;
    }

    setSuccess(
      action === "submit"
        ? "ส่ง Purchase Order เพื่ออนุมัติแล้ว"
        : "อนุมัติ Purchase Order แล้ว"
    );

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

  const totalValue = purchaseOrders.reduce(
    (sum, item) => sum + item.total_amount,
    0
  );

  return (
    <main className="min-h-screen bg-slate-50 p-4 sm:p-6">
      <div className="mx-auto max-w-7xl space-y-6">
        <header className="flex flex-col justify-between gap-4 sm:flex-row sm:items-center">
          <div>
            <p className="text-sm text-slate-500">
              Purchasing
            </p>
            <h1 className="mt-1 text-2xl font-bold text-slate-900">
              Purchase Orders
            </h1>
            <p className="mt-1 text-sm text-slate-500">
              จัดการใบสั่งซื้อวัตถุดิบและติดตามสถานะ
            </p>
          </div>

          <button
            type="button"
            onClick={() => router.push("/purchase-orders/new")}
            disabled={!canSubmit}
            className="rounded-lg bg-blue-600 px-5 py-3 text-sm font-semibold text-white hover:bg-blue-700 disabled:cursor-not-allowed disabled:opacity-50"
          >
            + Create Purchase Order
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
            title="Total Orders"
            value={totalOrders.toLocaleString("th-TH")}
          />
          <SummaryCard
            title="Draft"
            value={draftCount.toLocaleString("th-TH")}
          />
          <SummaryCard
            title="Awaiting Approval"
            value={pendingCount.toLocaleString("th-TH")}
          />
          <SummaryCard
            title="Total PO Value"
            value={formatCurrency(totalValue)}
          />
        </section>

        <section className="overflow-hidden rounded-xl border border-slate-200 bg-white shadow-sm">
          <div className="flex items-center justify-between border-b border-slate-200 p-5">
            <h2 className="font-semibold text-slate-900">
              Purchase Order List
            </h2>

            <button
              type="button"
              onClick={() => {
                if (organizationId) {
                  void loadPurchaseOrders(organizationId);
                }
              }}
              className="text-sm font-medium text-blue-600 hover:text-blue-800"
            >
              Refresh
            </button>
          </div>

          {loading ? (
            <div className="p-10 text-center text-sm text-slate-500">
              กำลังโหลด Purchase Orders...
            </div>
          ) : purchaseOrders.length === 0 ? (
            <div className="p-10 text-center">
              <p className="font-medium text-slate-700">
                ยังไม่มี Purchase Order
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
                    <th className="px-4 py-3">PO Number</th>
                    <th className="px-4 py-3">Supplier</th>
                    <th className="px-4 py-3">Warehouse</th>
                    <th className="px-4 py-3">Expected Delivery</th>
                    <th className="px-4 py-3 text-right">Total</th>
                    <th className="px-4 py-3">Status</th>
                    <th className="px-4 py-3">Actions</th>
                  </tr>
                </thead>

                <tbody>
                  {purchaseOrders.map((order) => (
                    <tr
                      key={order.id}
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
                      </td>

                      <td className="px-4 py-4">
                        {order.supplier_name}
                      </td>

                      <td className="px-4 py-4">
                        {order.warehouse_name}
                      </td>

                      <td className="px-4 py-4">
                        {formatDate(
                          order.expected_delivery_date
                        )}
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
                          {STATUS_LABELS[order.status] ??
                            order.status}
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
                                onClick={() =>
                                  void updateStatus(
                                    order.id,
                                    "submit"
                                  )
                                }
                                className="rounded-md bg-blue-600 px-3 py-2 text-xs font-semibold text-white hover:bg-blue-700 disabled:opacity-50"
                              >
                                {savingId === order.id
                                  ? "Saving..."
                                  : "Submit"}
                              </button>
                            )}

                          {order.status === "submitted" &&
                            canApprove && (
                              <button
                                type="button"
                                disabled={
                                  savingId === order.id
                                }
                                onClick={() =>
                                  void updateStatus(
                                    order.id,
                                    "approve"
                                  )
                                }
                                className="rounded-md bg-green-600 px-3 py-2 text-xs font-semibold text-white hover:bg-green-700 disabled:opacity-50"
                              >
                                {savingId === order.id
                                  ? "Saving..."
                                  : "Approve"}
                              </button>
                            )}
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </section>

        <footer className="pb-6 text-center text-xs text-slate-400">
          Restaurant Management System · Purchase Orders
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
