// Browser side of the Excel export: compress, then download or hand the file to the phone's share sheet.
// The workbook itself is built by lib/xlsx.ts (plain logic, unit tested).

import { buildXlsx, XLSX_MIME, type SheetSpec } from "./xlsx";

async function deflateRaw(data: Uint8Array<ArrayBuffer>) {
  const stream = new Blob([data]).stream().pipeThrough(new CompressionStream("deflate-raw"));
  return new Uint8Array(await new Response(stream).arrayBuffer());
}

function supportsDeflateRaw() {
  try {
    return typeof CompressionStream === "function" && Boolean(new CompressionStream("deflate-raw"));
  } catch {
    return false;
  }
}

/**
 * Builds the .xlsx in the browser. Compressed where the browser can (all current ones); older browsers without
 * CompressionStream("deflate-raw") get an uncompressed file, which opens just the same, only bigger.
 */
export async function makeWorkbookFile(filename: string, sheets: SheetSpec[]) {
  const bytes = await buildXlsx(sheets, supportsDeflateRaw() ? { deflateRaw } : {});
  return new File([bytes], filename, { type: XLSX_MIME });
}

export function downloadFile(file: File) {
  const url = URL.createObjectURL(file);
  const link = document.createElement("a");
  link.href = url;
  link.download = file.name;
  document.body.appendChild(link);
  link.click();
  link.remove();
  // Revoke later: some browsers (iOS Safari) still read the URL after click() returns.
  setTimeout(() => URL.revokeObjectURL(url), 60_000);
}

let shareSupport: boolean | null = null;

/**
 * True where the browser can pass an .xlsx to other apps (LINE, mail, Drive) through the share sheet:
 * Safari on iPhone / iPad / Mac does; Chrome usually does not allow spreadsheet files, so it gets the download only.
 */
export function canShareExcel() {
  if (shareSupport === null) {
    try {
      shareSupport = typeof navigator !== "undefined" && typeof navigator.canShare === "function"
        && navigator.canShare({ files: [new File([""], "check.xlsx", { type: XLSX_MIME })] });
    } catch {
      shareSupport = false;
    }
  }
  return shareSupport;
}

/** Opens the share sheet. "cancelled" when the person closes it; throws for other failures. */
export async function shareFile(file: File, title: string) {
  try {
    await navigator.share({ files: [file], title });
    return "shared" as const;
  } catch (error) {
    if (error instanceof DOMException && error.name === "AbortError") return "cancelled" as const;
    throw error;
  }
}
