"use client";

import { useState } from "react";
import Form from "next/form";
import { ThaiDateInput } from "@/components/thai-date-input";
import { SERVICE_MODE_LABELS, SERVICE_MODES, type ServiceMode } from "@/lib/service-modes";

export function CostFilterForm({ from, to, recipe, service, recipes }: {
  from: string;
  to: string;
  recipe: string;
  service: ServiceMode;
  recipes: { id: string; name: string }[];
}) {
  const [start, setStart] = useState(from);
  const [end, setEnd] = useState(to);
  const reversed = Boolean(start && end && start > end);

  return (
    <Form action="/cost-analysis" prefetch={false} className="space-y-3">
      <input type="hidden" name="from" value={start} />
      <input type="hidden" name="to" value={end} />
      <div className="grid items-start gap-3 sm:grid-cols-2 xl:grid-cols-[1fr_1fr_1fr_auto_auto] xl:items-end">
        <fieldset>
          <legend className="mb-1.5 text-sm font-medium text-slate-700">ตั้งแต่วันที่</legend>
          <ThaiDateInput label="ตั้งแต่วันที่" value={start} onChange={setStart} required />
        </fieldset>
        <fieldset>
          <legend className="mb-1.5 text-sm font-medium text-slate-700">ถึงวันที่</legend>
          <ThaiDateInput label="ถึงวันที่" value={end} onChange={setEnd} required />
        </fieldset>
        <div className="grid gap-1.5 text-sm font-medium text-slate-700">
          <label htmlFor="cost-analysis-recipe">เมนูที่จะดูสัดส่วนต้นทุน</label>
          <select id="cost-analysis-recipe" name="recipe" defaultValue={recipe} className="rounded-lg border border-slate-300 bg-white px-3 py-2.5">
            {recipes.length === 0 && <option value="">ยังไม่มีเมนู</option>}
            {recipes.map((r) => <option key={r.id} value={r.id}>{r.name}</option>)}
          </select>
        </div>
        <div className="grid gap-1.5 text-sm font-medium text-slate-700">
          <label htmlFor="cost-analysis-service">รูปแบบ</label>
          <select id="cost-analysis-service" name="service" defaultValue={service} className="rounded-lg border border-slate-300 bg-white px-3 py-2.5">
            {SERVICE_MODES.map((m) => <option key={m} value={m}>{SERVICE_MODE_LABELS[m]}</option>)}
          </select>
        </div>
        <button
          type="submit"
          disabled={!start || !end || reversed}
          className="rounded-lg bg-emerald-700 px-4 py-2.5 text-sm font-semibold text-white hover:bg-emerald-800 disabled:opacity-50"
        >
          แสดงกราฟ
        </button>
      </div>
      {reversed && <p role="alert" className="text-sm text-red-700">วันสิ้นสุดต้องตรงกับหรืออยู่หลังวันเริ่มต้น</p>}
    </Form>
  );
}
