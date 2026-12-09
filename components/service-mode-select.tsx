"use client";

import { useId } from "react";
import { SERVICE_MODE_LABELS, SERVICE_MODES, type ServiceMode } from "@/lib/service-modes";

export function ServiceModeSelect({ value, onChange, disabled }: {
  value: ServiceMode;
  onChange: (value: ServiceMode) => void;
  disabled?: boolean;
}) {
  const id = useId();

  return (
    <div>
      <label htmlFor={id} className="mb-1.5 block text-sm font-medium text-slate-700">รูปแบบการเสิร์ฟ</label>
      <select
        id={id}
        value={value}
        onChange={(event) => onChange(event.target.value as ServiceMode)}
        disabled={disabled}
        className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2.5 text-sm"
      >
        {SERVICE_MODES.map((mode) => (
          <option key={mode} value={mode}>{SERVICE_MODE_LABELS[mode]}</option>
        ))}
      </select>
      <p className="mt-1 text-xs text-slate-500">
        เลือกเพื่อคิดบรรจุภัณฑ์ · LINE MAN / Grab / Shopee ใช้ &quot;กลับบ้าน / เดลิเวอรี&quot; ส่วนแยกยอดตามแอปทำที่หน้าบันทึกยอดขาย
      </p>
    </div>
  );
}
