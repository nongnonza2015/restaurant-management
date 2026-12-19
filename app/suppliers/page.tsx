
"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import type { FormEvent } from "react";
import { useRouter } from "next/navigation";
import { confirmAndDelete } from "@/lib/delete-item";
import { createClient } from "@/lib/supabase/client";

// ==========================================
// TYPES
// ==========================================

type Role = "owner" | "manager" | "purchasing" | "kitchen";

type Supplier = {
  id: string;
  organization_id: string;
  name: string;
  contact_name: string | null;
  phone: string | null;
  line_id: string | null;
  address: string | null;
  notes: string | null;
  is_active: boolean;
  created_at: string;
  updated_at: string;
};

const SUPPLIER_COLUMNS =
  "id, organization_id, name, contact_name, phone, line_id, address, notes, is_active, created_at, updated_at";

// ==========================================
// MAIN PAGE
// ==========================================

export default function SuppliersPage() {
  const router = useRouter();
  const supabase = useMemo(() => createClient(), []);

  // Account
  const [organizationId, setOrganizationId] = useState("");
  const [role, setRole] = useState<Role | null>(null);

  // Data
  const [suppliers, setSuppliers] = useState<Supplier[]>([]);

  // UI
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [realtimeConnected, setRealtimeConnected] = useState(false);

  const [error, setError] = useState("");
  const [message, setMessage] = useState("");
  const [search, setSearch] = useState("");
  const [showInactive, setShowInactive] = useState(false);

  // Form
  const [editingId, setEditingId] = useState<string | null>(null);

  const [name, setName] = useState("");
  const [contactName, setContactName] = useState("");
  const [phone, setPhone] = useState("");
  const [lineId, setLineId] = useState("");
  const [address, setAddress] = useState("");
  const [notes, setNotes] = useState("");

  const canManage =
    role === "owner" ||
    role === "manager" ||
    role === "purchasing";
  const canDelete = role === "owner" || role === "manager";
  const [deletingId, setDeletingId] = useState("");

  // ========================================
  // LOAD SUPPLIERS
  // ========================================

  const loadSuppliers = useCallback(
    async (orgId: string) => {
      const { data, error: queryError } = await supabase
        .from("suppliers")
        .select(SUPPLIER_COLUMNS)
        .eq("organization_id", orgId)
        .order("created_at", { ascending: false });

      if (queryError) {
        setError("โหลดข้อมูลผู้ขายไม่สำเร็จ: " + queryError.message);
        return;
      }

      setSuppliers((data ?? []) as Supplier[]);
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

      const { data, error: queryError } = await supabase
        .from("suppliers")
        .select(SUPPLIER_COLUMNS)
        .eq("organization_id", orgId)
        .order("created_at", { ascending: false });

      if (cancelled) return;

      if (queryError) {
        setError(
          "โหลดผู้จำหน่ายไม่สำเร็จ: " + queryError.message
        );
      } else {
        setSuppliers((data ?? []) as Supplier[]);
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
      .channel("suppliers-" + organizationId)
      .on(
        "postgres_changes",
        {
          event: "*",
          schema: "public",
          table: "suppliers",
          filter: "organization_id=eq." + organizationId,
        },
        () => {
          void loadSuppliers(organizationId);
        }
      )
      .subscribe((status) => {
        setRealtimeConnected(status === "SUBSCRIBED");
      });

    return () => {
      void supabase.removeChannel(channel);
    };
  }, [supabase, organizationId, loadSuppliers]);

  // ========================================
  // RESET FORM
  // ========================================

  function resetForm() {
    setEditingId(null);
    setName("");
    setContactName("");
    setPhone("");
    setLineId("");
    setAddress("");
    setNotes("");
  }

  // ========================================
  // CREATE / UPDATE SUPPLIER
  // ========================================

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();

    setError("");
    setMessage("");

    if (!canManage || !organizationId) {
      setError("บัญชีนี้ไม่มีสิทธิ์จัดการผู้จำหน่าย");
      return;
    }

    if (!name.trim()) {
      setError("กรุณากรอกชื่อผู้จำหน่าย");
      return;
    }

    setSaving(true);

    const payload = {
      name: name.trim(),
      contact_name: contactName.trim() || null,
      phone: phone.trim() || null,
      line_id: lineId.trim() || null,
      address: address.trim() || null,
      notes: notes.trim() || null,
      updated_at: new Date().toISOString(),
    };

    const result = editingId
      ? await supabase
          .from("suppliers")
          .update(payload)
          .eq("id", editingId)
          .eq("organization_id", organizationId)
          .select(SUPPLIER_COLUMNS)
          .single()
      : await supabase
          .from("suppliers")
          .insert({
            ...payload,
            organization_id: organizationId,
          })
          .select(SUPPLIER_COLUMNS)
          .single();

    if (result.error) {
      if (result.error.code === "23505") {
        setError("ชื่อผู้จำหน่ายนี้มีอยู่แล้ว");
      } else {
        setError("บันทึกไม่สำเร็จ: " + result.error.message);
      }

      setSaving(false);
      return;
    }

    const saved = result.data as Supplier;

    setSuppliers((previous) => {
      if (editingId) {
        return previous.map((item) =>
          item.id === editingId ? saved : item
        );
      }

      return [saved, ...previous];
    });

    setMessage(
      editingId
        ? "แก้ไขข้อมูลผู้จำหน่ายสำเร็จ"
        : "เพิ่มผู้จำหน่ายสำเร็จ"
    );

    resetForm();
    setSaving(false);
  }

  // ========================================
  // EDIT SUPPLIER
  // ========================================

  function handleEdit(item: Supplier) {
    setEditingId(item.id);
    setName(item.name);
    setContactName(item.contact_name ?? "");
    setPhone(item.phone ?? "");
    setLineId(item.line_id ?? "");
    setAddress(item.address ?? "");
    setNotes(item.notes ?? "");

    setMessage("");
    setError("");

    window.scrollTo({ top: 0, behavior: "smooth" });
  }

  // ========================================
  // ACTIVATE / DEACTIVATE
  // ========================================

  async function toggleStatus(item: Supplier) {
    if (!canManage || !organizationId) return;

    setError("");
    setMessage("");

    const nextStatus = !item.is_active;

    const { error: updateError } = await supabase
      .from("suppliers")
      .update({
        is_active: nextStatus,
        updated_at: new Date().toISOString(),
      })
      .eq("id", item.id)
      .eq("organization_id", organizationId);

    if (updateError) {
      setError("เปลี่ยนสถานะไม่สำเร็จ: " + updateError.message);
      return;
    }

    setSuppliers((previous) =>
      previous.map((supplier) =>
        supplier.id === item.id
          ? { ...supplier, is_active: nextStatus }
          : supplier
      )
    );

    setMessage(
      nextStatus
        ? "เปิดใช้งานผู้จำหน่ายแล้ว"
        : "ปิดใช้งานผู้จำหน่ายแล้ว"
    );
  }

  async function handleDelete(item: Supplier) {
    if (!canDelete || !organizationId || deletingId) return;

    setError("");
    setMessage("");
    setDeletingId(item.id);
    const result = await confirmAndDelete(supabase, organizationId, "supplier", item);
    setDeletingId("");
    if (!result) return;

    if (result.error) {
      setError(result.error);
    } else {
      setSuppliers((previous) => previous.filter((supplier) => supplier.id !== item.id));
      if (editingId === item.id) resetForm();
      setMessage(`ลบผู้จำหน่าย "${item.name}" แล้ว`);
    }
    window.scrollTo({ top: 0, behavior: "smooth" }); // the message is at the top of a long list
  }

  // ========================================
  // SEARCH
  // ========================================

  const filteredSuppliers = useMemo(() => {
    const keyword = search.trim().toLowerCase();

    return suppliers.filter((item) => {
      const matchesStatus =
        showInactive || item.is_active;

      const searchText = [
        item.name,
        item.contact_name ?? "",
        item.phone ?? "",
        item.line_id ?? "",
        item.address ?? "",
      ]
        .join(" ")
        .toLowerCase();

      return matchesStatus && searchText.includes(keyword);
    });
  }, [suppliers, search, showInactive]);

  const activeCount = suppliers.filter(
    (item) => item.is_active
  ).length;

  const inactiveCount = suppliers.length - activeCount;

  // ========================================
  // LOADING
  // ========================================

  if (loading) {
    return (
      <main className="min-h-screen bg-[#F5F7FB] p-6 text-slate-800">
        <div className="mx-auto max-w-6xl rounded-xl border border-slate-200 bg-white p-8 text-center">
          กำลังโหลดข้อมูลผู้จำหน่าย...
        </div>
      </main>
    );
  }

  // ========================================
  // UI
  // ========================================

  return (
    <main className="min-h-screen bg-[#F5F7FB] p-4 text-slate-800 sm:p-6">
      <div className="mx-auto max-w-6xl space-y-6">

        {/* HEADER */}
        <header className="lablarr-page-header flex flex-col justify-between gap-4 sm:flex-row sm:items-center">
          <div>
            <p className="text-xs font-medium tracking-wide text-slate-500">
              ลับแล · จัดซื้อ
            </p>

            <h1 className="mt-2 text-2xl font-bold text-emerald-950">
              จัดการผู้จำหน่าย
            </h1>

            <p className="mt-1 text-sm text-slate-500">
              เก็บข้อมูลผู้ขายและช่องทางติดต่อของร้าน
            </p>
          </div>

          <div className="flex items-center gap-2 self-start rounded-full border border-slate-200 bg-white px-3 py-2 text-xs">
            <span
              className={
                "h-2 w-2 rounded-full " +
                (realtimeConnected ? "bg-green-500" : "bg-amber-500")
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
            title="ผู้จำหน่ายทั้งหมด"
            value={suppliers.length}
            description="ผู้ขายที่เคยบันทึกในระบบ"
          />

          <SummaryCard
            title="เปิดใช้งาน"
            value={activeCount}
            description="สามารถเลือกในใบรับสินค้าได้"
          />

          <SummaryCard
            title="ปิดใช้งาน"
            value={inactiveCount}
            description="เก็บข้อมูลย้อนหลังไว้"
          />
        </section>

        {/* FORM */}
        <section className="rounded-xl border border-slate-200 bg-white p-5 shadow-sm">
          <div className="mb-5 flex items-center justify-between gap-3">
            <div>
              <h2 className="text-lg font-semibold text-slate-900">
                {editingId ? "แก้ไขผู้จำหน่าย" : "เพิ่มผู้จำหน่ายใหม่"}
              </h2>

              <p className="mt-1 text-sm text-slate-500">
                กรอกข้อมูลผู้ขายที่ร้านซื้อวัตถุดิบด้วย
              </p>
            </div>

            {editingId && (
              <button
                type="button"
                onClick={resetForm}
                className="rounded-lg border px-3 py-2 text-sm hover:bg-slate-50"
              >
                ยกเลิก
              </button>
            )}
          </div>

          {!canManage ? (
            <div className="rounded-lg bg-amber-50 p-4 text-sm text-amber-800">
              บัญชีพนักงานครัวสามารถดูข้อมูลผู้ขายได้ แต่ไม่มีสิทธิ์เพิ่มหรือแก้ไข
            </div>
          ) : (
            <form
              onSubmit={handleSubmit}
              className="grid grid-cols-1 gap-4 md:grid-cols-2"
            >
              <div>
                <label className="mb-1.5 block text-sm font-medium">
                  ชื่อผู้จำหน่าย *
                </label>

                <input
                  required
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  placeholder="เช่น ร้านหมูสดตลาดสด"
                  className="w-full rounded-lg border border-slate-300 px-3 py-3 text-sm outline-none focus:border-emerald-700 focus:ring-2 focus:ring-emerald-100"
                />
              </div>

              <div>
                <label className="mb-1.5 block text-sm font-medium">
                  ชื่อผู้ติดต่อ
                </label>

                <input
                  value={contactName}
                  onChange={(e) => setContactName(e.target.value)}
                  placeholder="ชื่อเจ้าของร้านหรือพนักงานขาย"
                  className="w-full rounded-lg border border-slate-300 px-3 py-3 text-sm outline-none focus:border-emerald-700 focus:ring-2 focus:ring-emerald-100"
                />
              </div>

              <div>
                <label className="mb-1.5 block text-sm font-medium">
                  เบอร์โทรศัพท์
                </label>

                <input
                  type="tel"
                  value={phone}
                  onChange={(e) => setPhone(e.target.value)}
                  placeholder="เช่น 0812345678"
                  className="w-full rounded-lg border border-slate-300 px-3 py-3 text-sm outline-none focus:border-emerald-700 focus:ring-2 focus:ring-emerald-100"
                />
              </div>

              <div>
                <label className="mb-1.5 block text-sm font-medium">
                  LINE ID
                </label>

                <input
                  value={lineId}
                  onChange={(e) => setLineId(e.target.value)}
                  placeholder="LINE ID ผู้จำหน่าย"
                  className="w-full rounded-lg border border-slate-300 px-3 py-3 text-sm outline-none focus:border-emerald-700 focus:ring-2 focus:ring-emerald-100"
                />
              </div>

              <div className="md:col-span-2">
                <label className="mb-1.5 block text-sm font-medium">
                  ที่อยู่
                </label>

                <textarea
                  rows={2}
                  value={address}
                  onChange={(e) => setAddress(e.target.value)}
                  placeholder="ที่อยู่ร้านหรือจุดจัดส่ง"
                  className="w-full rounded-lg border border-slate-300 px-3 py-3 text-sm outline-none focus:border-emerald-700 focus:ring-2 focus:ring-emerald-100"
                />
              </div>

              <div className="md:col-span-2">
                <label className="mb-1.5 block text-sm font-medium">
                  หมายเหตุ
                </label>

                <textarea
                  rows={2}
                  value={notes}
                  onChange={(e) => setNotes(e.target.value)}
                  placeholder="เช่น ส่งของทุกเช้า รับชำระเงินปลายเดือน..."
                  className="w-full rounded-lg border border-slate-300 px-3 py-3 text-sm outline-none focus:border-emerald-700 focus:ring-2 focus:ring-emerald-100"
                />
              </div>

              <div className="flex flex-wrap gap-2 md:col-span-2">
                <button
                  type="submit"
                  disabled={saving}
                  className="rounded-lg bg-emerald-800 px-5 py-3 text-sm font-semibold text-white hover:bg-emerald-900 disabled:opacity-50"
                >
                  {saving
                    ? "กำลังบันทึก..."
                    : editingId
                    ? "บันทึกการแก้ไข"
                    : "+ เพิ่มผู้จำหน่าย"}
                </button>

                <button
                  type="button"
                  onClick={resetForm}
                  disabled={saving}
                  className="rounded-lg border border-slate-300 bg-white px-5 py-3 text-sm hover:bg-slate-50"
                >
                  ล้างข้อมูล
                </button>
              </div>
            </form>
          )}
        </section>

        {/* SUPPLIER TABLE */}
        <section className="rounded-xl border border-slate-200 bg-white p-5 shadow-sm">
          <div className="mb-5 flex flex-col justify-between gap-3 sm:flex-row sm:items-center">
            <div>
              <h2 className="text-lg font-semibold text-slate-900">
                รายชื่อผู้จำหน่าย
              </h2>

              <p className="mt-1 text-sm text-slate-500">
                แสดง {filteredSuppliers.length} รายการ
              </p>
            </div>

            <input
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="ค้นหาชื่อ เบอร์โทร หรือ LINE..."
              className="w-full rounded-lg border border-slate-300 px-3 py-2.5 text-sm sm:max-w-xs"
            />
          </div>

          <label className="mb-4 inline-flex cursor-pointer items-center gap-2 text-sm text-slate-600">
            <input
              type="checkbox"
              checked={showInactive}
              onChange={(e) => setShowInactive(e.target.checked)}
              className="h-4 w-4 accent-emerald-700"
            />
            แสดงผู้จำหน่ายที่ปิดใช้งานด้วย
          </label>

          {filteredSuppliers.length === 0 ? (
            <div className="rounded-xl border border-dashed border-slate-300 py-12 text-center">
              <div className="text-4xl">🏪</div>

              <p className="mt-3 font-medium text-slate-800">
                ยังไม่มีผู้จำหน่าย
              </p>

              <p className="mt-1 text-sm text-slate-500">
                เพิ่มผู้จำหน่ายจากแบบฟอร์มด้านบน
              </p>
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full min-w-[750px] text-left text-sm">
                <thead>
                  <tr className="border-b bg-slate-50 text-slate-500">
                    <th className="px-3 py-3 font-medium">ผู้จำหน่าย</th>
                    <th className="px-3 py-3 font-medium">ผู้ติดต่อ</th>
                    <th className="px-3 py-3 font-medium">โทรศัพท์</th>
                    <th className="px-3 py-3 font-medium">LINE ID</th>
                    <th className="px-3 py-3 font-medium">สถานะ</th>
                    <th className="px-3 py-3 text-right font-medium">จัดการ</th>
                  </tr>
                </thead>

                <tbody>
                  {filteredSuppliers.map((item) => (
                    <tr
                      key={item.id}
                      className="border-b last:border-b-0 hover:bg-slate-50"
                    >
                      <td className="px-3 py-4">
                        <p className="font-semibold text-slate-900">
                          {item.name}
                        </p>

                        <p className="mt-1 max-w-[220px] truncate text-xs text-slate-400">
                          {item.address || "ไม่มีที่อยู่"}
                        </p>
                      </td>

                      <td className="px-3 py-4">
                        {item.contact_name || "-"}
                      </td>

                      <td className="px-3 py-4">
                        {item.phone || "-"}
                      </td>

                      <td className="px-3 py-4">
                        {item.line_id || "-"}
                      </td>

                      <td className="px-3 py-4">
                        <span
                          className={
                            "rounded-full px-2.5 py-1 text-xs font-medium " +
                            (item.is_active
                              ? "bg-green-50 text-green-700"
                              : "bg-slate-100 text-slate-500")
                          }
                        >
                          {item.is_active
                            ? "เปิดใช้งาน"
                            : "ปิดใช้งาน"}
                        </span>
                      </td>

                      <td className="px-3 py-4">
                        {canManage && (
                          <div className="flex justify-end gap-2">
                            <button
                              type="button"
                              onClick={() => handleEdit(item)}
                              className="rounded-md border border-slate-300 px-3 py-2 text-xs hover:bg-slate-100"
                            >
                              แก้ไข
                            </button>

                            <button
                              type="button"
                              onClick={() => toggleStatus(item)}
                              className={
                                "rounded-md border px-3 py-2 text-xs " +
                                (item.is_active
                                  ? "border-red-200 text-red-700 hover:bg-red-50"
                                  : "border-green-200 text-green-700 hover:bg-green-50")
                              }
                            >
                              {item.is_active ? "ปิดใช้งาน" : "เปิดใช้งาน"}
                            </button>

                            {canDelete && (
                              <button
                                type="button"
                                onClick={() => handleDelete(item)}
                                disabled={deletingId !== ""}
                                aria-label={`ลบ ${item.name}`}
                                className="rounded-md bg-red-700 px-3 py-2 text-xs font-medium text-white hover:bg-red-800 disabled:opacity-50"
                              >
                                ลบ
                              </button>
                            )}
                          </div>
                        )}
                      </td>
                    </tr>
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

// ==========================================
// SUMMARY CARD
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
      <p className="text-sm font-medium text-slate-500">
        {title}
      </p>

      <p className="mt-2 text-3xl font-bold text-slate-900">
        {value.toLocaleString("th-TH")}
      </p>

      <p className="mt-1 text-xs text-slate-400">
        {description}
      </p>
    </div>
  );
}
