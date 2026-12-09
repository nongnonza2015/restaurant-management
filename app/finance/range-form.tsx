"use client";

import { useState } from "react";
import Form from "next/form";
import { ThaiDateInput } from "@/components/thai-date-input";

export function FinanceRangeForm({ from, to }: { from: string; to: string }) {
  const [start, setStart] = useState(from);
  const [end, setEnd] = useState(to);
  const reversed = Boolean(start && end && start > end);

  return (
    <Form action="/finance" prefetch={false} className="space-y-2">
      <input type="hidden" name="from" value={start} />
      <input type="hidden" name="to" value={end} />
      <div className="flex flex-wrap items-end gap-3">
        <fieldset>
          <legend className="mb-1.5 text-sm font-medium text-slate-700">ตั้งแต่วันที่</legend>
          <ThaiDateInput label="ตั้งแต่วันที่" value={start} onChange={setStart} required />
        </fieldset>
        <fieldset>
          <legend className="mb-1.5 text-sm font-medium text-slate-700">ถึงวันที่</legend>
          <ThaiDateInput label="ถึงวันที่" value={end} onChange={setEnd} required />
        </fieldset>
        <button
          type="submit"
          disabled={!start || !end || reversed}
          className="rounded-lg bg-emerald-700 px-4 py-2.5 text-sm font-semibold text-white hover:bg-emerald-800 disabled:opacity-50"
        >
          ดูบัญชี
        </button>
      </div>
      {reversed && <p role="alert" className="text-sm text-red-700">วันสิ้นสุดต้องตรงกับหรืออยู่หลังวันเริ่มต้น</p>}
    </Form>
  );
}
