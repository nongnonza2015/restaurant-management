import { useEffect, useRef, useState, type FormEvent } from "react";
import { createClient } from "@/lib/supabase/client";

type CountLot = {
  id: string;
  lot_code: string;
  expiry_date: string;
  received_at: string;
  remaining_qty_base: number;
};

const dateLabel = new Intl.DateTimeFormat("th-TH", {
  dateStyle: "medium",
  timeZone: "Asia/Bangkok",
});
const receivedAtLabel = new Intl.DateTimeFormat("th-TH", {
  dateStyle: "short",
  timeStyle: "short",
  timeZone: "Asia/Bangkok",
});
const quantityLabel = new Intl.NumberFormat("th-TH", { maximumFractionDigits: 3 });
const maxQuantity = 99999999999.999;

type StockCountFormProps = {
  organizationId: string;
  warehouseId: string;
  ingredientId: string;
  label: string;
  unit: string;
  onClose: () => void;
  onSaved: (delta: number) => void;
};

export function StockCountForm({
  organizationId,
  warehouseId,
  ingredientId,
  label,
  unit,
  onClose,
  onSaved,
}: StockCountFormProps) {
  const [lots, setLots] = useState<CountLot[]>([]);
  const [lotId, setLotId] = useState("");
  const [counted, setCounted] = useState("");
  const [reason, setReason] = useState("");
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [reload, setReload] = useState(0);
  const request = useRef<{ key: string; id: string } | null>(null);
  const submitting = useRef(false);
  const heading = useRef<HTMLHeadingElement>(null);
  const lot = lots.find((item) => item.id === lotId);

  useEffect(() => {
    heading.current?.focus();
  }, []);

  useEffect(() => {
    let cancelled = false;

    async function loadLots() {
      const rows: CountLot[] = [];
      try {
        const supabase = createClient();
        let lastId: string | undefined;
        while (!cancelled) {
          let query = supabase
            .from("inventory_lots")
            .select("id, lot_code, expiry_date, received_at, remaining_qty_base")
            .eq("organization_id", organizationId)
            .eq("warehouse_id", warehouseId)
            .eq("ingredient_id", ingredientId)
            .order("id")
            .limit(500);
          if (lastId) query = query.gt("id", lastId);

          const { data, error } = await query;
          if (error) throw error;
          if (!data?.length) break;
          rows.push(...data);
          lastId = data[data.length - 1].id;
        }
        if (!cancelled) {
          rows.sort((first, second) =>
            Number(second.remaining_qty_base > 0) - Number(first.remaining_qty_base > 0) ||
            first.expiry_date.localeCompare(second.expiry_date) ||
            second.received_at.localeCompare(first.received_at)
          );
          setLots(rows);
        }
      } catch {
        if (!cancelled) setError("โหลดรายการล็อตไม่สำเร็จ กรุณาโหลดล็อตใหม่");
      } finally {
        if (!cancelled) setLoading(false);
      }
    }

    void loadLots();
    return () => {
      cancelled = true;
    };
  }, [organizationId, warehouseId, ingredientId, reload]);

  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!lot || submitting.current) return;

    const actual = Number(counted);
    const expected = Number(lot.remaining_qty_base);
    const note = reason.trim();
    if (!/^(?:\d+(?:\.\d{1,3})?|\.\d{1,3})$/.test(counted) || actual > maxQuantity || !note) {
      setError("กรอกยอดนับจริงตั้งแต่ 0 ทศนิยมไม่เกิน 3 ตำแหน่ง และระบุเหตุผล");
      return;
    }

    submitting.current = true;
    setSaving(true);
    setError("");

    try {
      const key = JSON.stringify([lot.id, expected, actual, note]);
      if (request.current?.key !== key) {
        request.current = { key, id: crypto.randomUUID() };
      }
      const { data, error } = await createClient().rpc("record_stock_count", {
        p_lot_id: lot.id,
        p_expected_qty: expected,
        p_counted_qty: actual,
        p_reason: note,
        p_request_id: request.current.id,
      });
      if (error) {
        if (error.code === "PGRST202" || error.code === "42883") {
          setError("กรุณารันไฟล์ 202612080008_record_stock_count.sql ใน Supabase ก่อนบันทึก");
        } else if (error.message.includes("Stock changed")) {
          setError("ยอดสต็อกเปลี่ยนระหว่างนับ กรุณาโหลดล็อตใหม่และตรวจยอดอีกครั้ง");
        } else if (error.message.includes("lot totals")) {
          setError("ยอดรวมของล็อตไม่ตรงกับยอดคลัง กรุณาตรวจสอบประวัติการเคลื่อนไหวก่อนปรับยอด");
        } else if (error.message.includes("not permitted") || error.code === "42501") {
          setError("บัญชีนี้ไม่มีสิทธิ์ปรับยอดล็อตนี้");
        } else if (error.code === "22003") {
          setError("ยอดรวมของคลังสูงเกินจำนวนที่ระบบรองรับ");
        } else {
          setError("บันทึกยอดไม่สำเร็จ กรุณาลองอีกครั้ง");
        }
        return;
      }
      const delta = Number(data?.delta);
      if (!Number.isFinite(delta)) throw new Error("Stock count response has no delta.");
      onSaved(delta);
    } catch {
      setError("ยืนยันผลการบันทึกไม่สำเร็จ กดบันทึกอีกครั้งด้วยข้อมูลเดิมเพื่อตรวจผล");
    } finally {
      submitting.current = false;
      setSaving(false);
    }
  }

  function reloadLots() {
    setLoading(true);
    setError("");
    setLotId("");
    setCounted("");
    setLots([]);
    setReload((value) => value + 1);
  }

  return (
    <form onSubmit={save} className="mb-5 space-y-4 rounded-lg border border-emerald-200 bg-emerald-50 p-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 ref={heading} tabIndex={-1} className="font-semibold text-slate-900">
          นับสต็อกจริง · {label}
        </h3>
        <button type="button" disabled={saving} onClick={onClose} className="text-sm font-medium text-slate-700 underline">
          ปิด
        </button>
      </div>
      <p className="text-sm text-slate-700">
        {!loading && !error && lots.length === 0
          ? "รับสินค้าเข้าคลังเพื่อสร้างล็อตก่อนบันทึกยอดนับจริง"
          : "เลือกล็อตและกรอกจำนวนที่นับได้ทั้งหมดในล็อตนั้น"}
      </p>
      <fieldset disabled={loading || saving || lots.length === 0} className="grid gap-3 md:grid-cols-3">
        <label className="grid min-w-0 gap-1 text-sm">
          ล็อต
          <select
            required
            value={lotId}
            onChange={(event) => {
              setLotId(event.target.value);
              setCounted("");
              setError("");
            }}
            className="w-full rounded-md border border-slate-300 bg-white p-2"
          >
            <option value="">{loading ? "กำลังโหลดล็อต…" : "เลือกล็อต"}</option>
            {lots.map((item) => (
              <option key={item.id} value={item.id}>
                {item.lot_code} · รับเข้า {receivedAtLabel.format(new Date(item.received_at))} · หมดอายุ{" "}
                {dateLabel.format(new Date(item.expiry_date + "T00:00:00Z"))} · เหลือ{" "}
                {quantityLabel.format(item.remaining_qty_base)} {unit}
              </option>
            ))}
          </select>
        </label>
        <label className="grid gap-1 text-sm">
          ยอดนับจริง ({unit})
          <input
            required
            type="number"
            min="0"
            max={maxQuantity}
            step="0.001"
            value={counted}
            onChange={(event) => setCounted(event.target.value)}
            className="rounded-md border border-slate-300 bg-white p-2"
          />
        </label>
        <label className="grid gap-1 text-sm">
          เหตุผล
          <input
            required
            maxLength={500}
            value={reason}
            onChange={(event) => setReason(event.target.value)}
            className="rounded-md border border-slate-300 bg-white p-2"
          />
        </label>
      </fieldset>
      {lot && (
        <p className="text-sm text-slate-700">
          ยอดในระบบของล็อตนี้ {quantityLabel.format(lot.remaining_qty_base)} {unit}
        </p>
      )}
      {error && <p role="alert" className="text-sm text-red-700">{error}</p>}
      <div className="flex flex-wrap items-center gap-4">
        <button type="submit" disabled={!lot || saving || loading}
          className="rounded-md bg-emerald-800 px-4 py-2 text-sm font-semibold text-white disabled:opacity-50">
          {saving ? "กำลังบันทึก…" : "บันทึกยอดนับจริง"}
        </button>
        <button type="button" disabled={saving || loading} onClick={reloadLots} className="text-sm font-medium text-emerald-900 underline">
          โหลดล็อตใหม่
        </button>
      </div>
    </form>
  );
}
