// Shared display formatters (Thai locale, Bangkok calendar). Keep new pages on these
// instead of declaring another Intl.NumberFormat / DateTimeFormat in every file.

export const baht = new Intl.NumberFormat("th-TH", { style: "currency", currency: "THB", maximumFractionDigits: 2 });
export const bahtWhole = new Intl.NumberFormat("th-TH", { style: "currency", currency: "THB", maximumFractionDigits: 0 });
export const plainNumber = new Intl.NumberFormat("th-TH", { maximumFractionDigits: 2 });
export const percent1 = new Intl.NumberFormat("th-TH", { maximumFractionDigits: 1 });

// ISO dates (YYYY-MM-DD) are calendar days, so they are formatted in UTC to avoid a day shift.
const thaiDateLong = new Intl.DateTimeFormat("th-TH", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" });
const thaiDateShort = new Intl.DateTimeFormat("th-TH", { day: "numeric", month: "short", timeZone: "UTC" });
const thaiDateTime = new Intl.DateTimeFormat("th-TH", {
  day: "numeric", month: "short", year: "2-digit", hour: "2-digit", minute: "2-digit", timeZone: "Asia/Bangkok",
});

/** "8 ธ.ค. 2569" from "2026-12-08". Returns the input unchanged if it is not an ISO date. */
export function formatThaiDate(iso: string) {
  return /^\d{4}-\d{2}-\d{2}$/.test(iso) ? thaiDateLong.format(new Date(`${iso}T00:00:00Z`)) : iso;
}

/** "8 ธ.ค." from "2026-12-08". */
export function formatThaiDay(iso: string) {
  return /^\d{4}-\d{2}-\d{2}$/.test(iso) ? thaiDateShort.format(new Date(`${iso}T00:00:00Z`)) : iso;
}

/** "8 ธ.ค. 69 14:05" from a timestamp, shown in Bangkok time. */
export function formatThaiDateTime(timestamp: string) {
  const date = new Date(timestamp);
  return Number.isNaN(date.getTime()) ? timestamp : thaiDateTime.format(date);
}

/** Whole days from one ISO date to another (b - a). */
export function daysBetween(a: string, b: string) {
  return Math.round((Date.parse(`${b}T00:00:00Z`) - Date.parse(`${a}T00:00:00Z`)) / 86_400_000);
}

/** ISO date shifted by a number of days. */
export function addDays(iso: string, days: number) {
  const date = new Date(`${iso}T00:00:00Z`);
  date.setUTCDate(date.getUTCDate() + days);
  return date.toISOString().slice(0, 10);
}

/** Signed money, e.g. "+฿12.00" / "−฿3.50" (typographic minus). */
export function signedBaht(value: number) {
  if (Math.abs(value) < 0.005) return baht.format(0);
  return `${value > 0 ? "+" : "−"}${baht.format(Math.abs(value))}`;
}
