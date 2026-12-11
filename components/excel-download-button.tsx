"use client";

import { useState, useSyncExternalStore } from "react";
import { FileSpreadsheet, Share2 } from "lucide-react";
import { secondaryActionClass } from "@/components/page-status";
import type { SheetSpec } from "@/lib/xlsx";
import { canShareExcel, downloadFile, makeWorkbookFile, shareFile } from "@/lib/xlsx-file";

const subscribe = () => () => {};

/**
 * Downloads data the page already has as an .xlsx file. Where the phone allows it (Safari on iPhone),
 * a second button sends the file straight to LINE, mail or Drive through the share sheet.
 * `sheets` must be plain data: it may come from a server component.
 */
export function ExcelDownloadButton({ filename, sheets, label = "ดาวน์โหลด Excel", shareTitle }: {
  filename: string;
  sheets: SheetSpec[];
  label?: string;
  shareTitle?: string;
}) {
  // Read after hydration only: navigator does not exist while the page is rendered on the server.
  const canShare = useSyncExternalStore(subscribe, canShareExcel, () => false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  async function run(mode: "download" | "share") {
    setBusy(true);
    setError("");
    try {
      const file = await makeWorkbookFile(filename, sheets);
      if (mode === "download") {
        downloadFile(file);
      } else {
        try {
          await shareFile(file, shareTitle ?? filename);
        } catch {
          downloadFile(file); // the share sheet refused (e.g. it took too long): keep the file anyway
        }
      }
    } catch {
      setError("สร้างไฟล์ Excel ไม่สำเร็จ กรุณาลองใหม่");
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="flex flex-col items-start gap-1">
      <div className="flex flex-wrap gap-2">
        <button type="button" onClick={() => run("download")} disabled={busy} className={`${secondaryActionClass} disabled:opacity-50`}>
          <FileSpreadsheet className="size-4 text-emerald-700" aria-hidden="true" /> {busy ? "กำลังสร้างไฟล์…" : label}
        </button>
        {canShare && (
          <button type="button" onClick={() => run("share")} disabled={busy} className={`${secondaryActionClass} disabled:opacity-50`}>
            <Share2 className="size-4 text-emerald-700" aria-hidden="true" /> แชร์ไฟล์
          </button>
        )}
      </div>
      {error && <p role="alert" className="text-xs text-red-700">{error}</p>}
    </div>
  );
}
