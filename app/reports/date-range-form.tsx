"use client";

import { useState } from "react";
import Form from "next/form";
import { ThaiDateInput } from "@/components/thai-date-input";
import type { ServiceMode } from "@/lib/service-modes";

export function DateRangeForm({ from, to, group, profit, service }: {
  from: string;
  to: string;
  group: "day" | "month";
  profit: "high" | "low";
  service: ServiceMode;
}) {
  const [start, setStart] = useState(from);
  const [end, setEnd] = useState(to);
  const reversed = Boolean(start && end && start > end);

  return (
    <Form action="/reports" prefetch={false} className="space-y-3">
      <input type="hidden" name="from" value={start} />
      <input type="hidden" name="to" value={end} />
      <input type="hidden" name="profit" value={profit} />
      <input type="hidden" name="service" value={service} />
      <div className="grid items-start gap-3 sm:grid-cols-2 xl:grid-cols-[1fr_1fr_auto_auto] xl:items-end">
        <fieldset>
          <legend className="mb-1.5 text-sm font-medium text-slate-700">ตั้งแต่วันที่</legend>
          <ThaiDateInput label="ตั้งแต่วันที่" value={start} onChange={setStart} required />
        </fieldset>
        <fieldset>
          <legend className="mb-1.5 text-sm font-medium text-slate-700">ถึงวันที่</legend>
          <ThaiDateInput label="ถึงวันที่" value={end} onChange={setEnd} required />
        </fieldset>
        <div className="grid gap-1.5 text-sm font-medium text-slate-700">
          <label htmlFor="production-report-group">แสดงตาม</label>
          <select id="production-report-group" name="group" defaultValue={group} className="rounded-lg border border-slate-300 bg-white px-3 py-2.5">
            <option value="day">รายวัน</option>
            <option value="month">รายเดือน</option>
          </select>
        </div>
        <button
          type="submit"
          disabled={!start || !end || reversed}
          className="rounded-lg bg-emerald-800 px-4 py-2.5 text-sm font-semibold text-white hover:bg-emerald-900 disabled:opacity-50"
        >
          ดูรายงาน
        </button>
      </div>
      {reversed && <p role="alert" className="text-sm text-red-700">วันสิ้นสุดต้องตรงกับหรืออยู่หลังวันเริ่มต้น</p>}
    </Form>
  );
}
