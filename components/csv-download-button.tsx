"use client";

import { Download } from "lucide-react";

/** Downloads rows as a UTF-8 CSV (with BOM so Excel shows Thai correctly). */
export function CsvDownloadButton({ filename, rows, label = "ดาวน์โหลด Excel (CSV)" }: {
  filename: string;
  rows: (string | number | null)[][];
  label?: string;
}) {
  function download() {
    const escape = (value: string | number | null) => {
      const raw = value === null ? "" : String(value);
      const text = typeof value === "string" && /^[\u0000-\u0020]*[=+@-]/.test(raw) ? `'${raw}` : raw;
      return /[",\n\r]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
    };
    const csv = "﻿" + rows.map((row) => row.map(escape).join(",")).join("\r\n");
    const url = URL.createObjectURL(new Blob([csv], { type: "text/csv;charset=utf-8" }));
    const link = document.createElement("a");
    link.href = url;
    link.download = filename;
    link.click();
    URL.revokeObjectURL(url);
  }

  return (
    <button
      type="button"
      onClick={download}
      className="inline-flex items-center gap-2 rounded-lg border border-slate-300 bg-white px-4 py-2 text-sm font-medium text-slate-700 hover:bg-slate-50"
    >
      <Download className="h-4 w-4" /> {label}
    </button>
  );
}
