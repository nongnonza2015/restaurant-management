// Reads the CSV that `psql --csv -f scripts/audit-security.sql` prints and turns it into a Markdown table
// for the GitHub job summary. No imports, so it runs in plain Node (CI) and in the unit tests.

export type AuditCheck = { no: number; check: string; status: string; detail: string; fix: string };

/** Minimal RFC 4180 parser: quoted fields, doubled quotes, commas and newlines inside quotes. */
export function parseCsv(text: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let field = "";
  let quoted = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (quoted) {
      if (c === '"' && text[i + 1] === '"') { field += '"'; i++; }
      else if (c === '"') quoted = false;
      else field += c;
    } else if (c === '"') quoted = true;
    else if (c === ",") { row.push(field); field = ""; }
    else if (c === "\n" || c === "\r") {
      if (c === "\r" && text[i + 1] === "\n") i++;
      row.push(field); field = "";
      if (row.some((x) => x !== "")) rows.push(row);
      row = [];
    } else field += c;
  }
  if (field !== "" || row.length) { row.push(field); if (row.some((x) => x !== "")) rows.push(row); }
  return rows;
}

export function parseAuditCsv(text: string): AuditCheck[] {
  const [header, ...rows] = parseCsv(text);
  if (!header) return [];
  const at = (name: string) => header.indexOf(name);
  const [no, check, status, detail, fix] = ["no", "check_name", "status", "detail", "fix"].map(at);
  if ([no, check, status].some((i) => i < 0)) throw new Error("Unexpected audit output: missing columns");
  return rows.map((r) => ({
    no: Number(r[no]), check: r[check] ?? "", status: r[status] ?? "", detail: detail >= 0 ? r[detail] ?? "" : "", fix: fix >= 0 ? r[fix] ?? "" : "",
  }));
}

export const auditHasFailures = (rows: AuditCheck[]) => rows.some((r) => r.status === "FAIL" && r.no !== 99);

const ICON: Record<string, string> = { OK: "✅", REVIEW: "🔎", FAIL: "❌" };
const cell = (text: string) => text.replace(/\|/g, "\\|").replace(/\n/g, " ");

export function auditMarkdown(rows: AuditCheck[]): string {
  const lines = [
    "## ผลตรวจความปลอดภัยของฐานข้อมูล (อ่านอย่างเดียว ไม่ได้แก้อะไร)",
    "",
    "| # | ตรวจ | ผล | รายละเอียด | วิธีแก้ |",
    "|---|---|---|---|---|",
    ...rows.filter((r) => r.no !== 99).map((r) =>
      `| ${r.no} | ${cell(r.check)} | ${ICON[r.status] ?? ""} ${r.status} | ${cell(r.detail)} | ${r.status === "OK" ? "" : cell(r.fix)} |`),
    "",
    auditHasFailures(rows) ? "**มีข้อที่ต้องแก้ (FAIL) — ดูคอลัมน์ \"วิธีแก้\"**" : "**ไม่มีข้อที่ต้องแก้**",
  ];
  return lines.join("\n");
}
