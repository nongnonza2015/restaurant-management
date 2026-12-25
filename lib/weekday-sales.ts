// Which days of the week sell, and how the months compare (/menu-insights). Plain logic, no imports, tested in weekday-sales.test.mts.

/** One row of daily_sales_summaries: one channel on one day. A day without orders is a row of 0 baht. */
export type SalesRow = { sale_date: string; gross_amount: number };
type Average = { days: number; /** baht per open day; null = too few days to say */ average: number | null };
export type WeekdaySales = { label: string; short: string; current: Average; previous: Average };
export type MonthSales = {
  /** First day of the month. */
  month: string; days: number; average: number | null;
  /** Against the month before, 0.1 = 10% more; null = nothing reliable to compare with. */
  change: number | null;
  unfinished: boolean;
};

const WEEKDAYS = [["จันทร์", "จ."], ["อังคาร", "อ."], ["พุธ", "พ."], ["พฤหัสบดี", "พฤ."], ["ศุกร์", "ศ."], ["เสาร์", "ส."], ["อาทิตย์", "อา."]];
/** Four of every weekday. */
const PERIOD_DAYS = 28;
/** One Monday says little about Mondays. */
export const MIN_SAME_WEEKDAYS = 2;
/** A month with fewer open days than a week is not compared: its days may all be quiet ones. */
export const MIN_MONTH_DAYS = 7;
const MONTHS_SHOWN = 6;
/** Best and quietest day less than 10% apart: no day stands out. */
const EVEN = 0.1;

const addDays = (iso: string, days: number) => new Date(Date.parse(`${iso}T00:00:00Z`) + days * 86_400_000).toISOString().slice(0, 10);
/** 0 = Monday ... 6 = Sunday. */
const weekdayOf = (iso: string) => (new Date(`${iso}T00:00:00Z`).getUTCDay() + 6) % 7;
const monthStart = (iso: string, shift = 0) =>
  new Date(Date.UTC(Number(iso.slice(0, 4)), Number(iso.slice(5, 7)) - 1 + shift, 1)).toISOString().slice(0, 10);

/** All channels of a day added up: there is one row per channel, but the shop was open one day. */
function dayTotals(rows: readonly SalesRow[]) {
  const totals = new Map<string, number>();
  for (const row of rows) totals.set(row.sale_date, (totals.get(row.sale_date) ?? 0) + (Number(row.gross_amount) || 0));
  return totals;
}
function averageOf(values: readonly number[], least: number): Average {
  return { days: values.length, average: values.length >= least ? values.reduce((sum, value) => sum + value, 0) / values.length : null };
}

/** The last 28 days up to and including `to` (yesterday), and the 28 days before them. */
export function weekdayPeriods(to: string) {
  const from = addDays(to, 1 - PERIOD_DAYS);
  return { current: { from, to }, previous: { from: addDays(from, -PERIOD_DAYS), to: addDays(from, -1) } };
}

/** The first day to read for both the weekdays and the months, with one more month to compare the oldest one with. */
export function firstTrendDay(to: string) {
  const [weekdays, months] = [weekdayPeriods(to).previous.from, monthStart(to, -MONTHS_SHOWN)];
  return weekdays < months ? weekdays : months;
}

/** Average sales of each weekday, Monday first, per day the shop was open. */
export function weekdaySales(rows: readonly SalesRow[], to: string): WeekdaySales[] {
  const days = [...dayTotals(rows)];
  const { current, previous } = weekdayPeriods(to);
  const average = (weekday: number, period: { from: string; to: string }) => averageOf(
    days.filter(([date]) => date >= period.from && date <= period.to && weekdayOf(date) === weekday).map(([, total]) => total),
    MIN_SAME_WEEKDAYS,
  );
  return WEEKDAYS.map(([label, short], weekday) => ({
    label, short, current: average(weekday, current), previous: average(weekday, previous),
  }));
}

type KnownDay = { label: string; average: number };
export type WeekdaySummary =
  | { kind: "unknown"; best?: undefined; quietest?: undefined }
  | { kind: "even" | "differs"; best: KnownDay; quietest: KnownDay };

/** The best and the quietest weekday of the last 28 days. */
export function weekdaySummary(days: readonly WeekdaySales[]): WeekdaySummary {
  const known = days.flatMap(({ label, current }) => (current.average === null ? [] : [{ label, average: current.average }]))
    .sort((a, b) => b.average - a.average);
  if (known.length < 2) return { kind: "unknown" };
  const best = known[0], quietest = known[known.length - 1];
  return { kind: best.average - quietest.average < best.average * EVEN || best.average === 0 ? "even" : "differs", best, quietest };
}

/** Average sales per open day of the last six months up to `to`, oldest first, from the first month with sales. */
export function monthlySales(rows: readonly SalesRow[], to: string): MonthSales[] {
  const days = [...dayTotals(rows)].filter(([date]) => date <= to);
  const of = (month: string) => averageOf(days.filter(([date]) => monthStart(date) === month).map(([, total]) => total), 1);
  const months = Array.from({ length: MONTHS_SHOWN }, (_, i) => monthStart(to, i + 1 - MONTHS_SHOWN));
  const first = months.findIndex((month) => of(month).days > 0);
  if (first < 0) return [];
  return months.slice(first).map((month) => {
    const { days: open, average } = of(month);
    const before = of(monthStart(month, -1));
    const comparable = average !== null && before.average !== null && before.average > 0
      && open >= MIN_MONTH_DAYS && before.days >= MIN_MONTH_DAYS;
    return { month, days: open, average, change: comparable ? average / before.average! - 1 : null, unfinished: addDays(monthStart(month, 1), -1) > to };
  });
}
