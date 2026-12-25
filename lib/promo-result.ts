// Did a promotion pay off? (/marketing) Plain logic, tested in promo-result.test.mts.

export type PromoPeriod = { channel: string | null; start_date: string; end_date: string };
export type PromoDay = {
  channel: string; sale_date: string; gross_amount: number; net_received: number; food_cost: number;
  shop_discount: number; order_count: number;
};
export type MarketingCost = { expense_date: string; amount: number };

const n = (value: unknown) => Number(value) || 0;
/** To the satang: a sum of 0.1s that ends at -0.00000000000001 is no loss. */
const satang = (value: number) => Math.round(value * 100) / 100 + 0;

export function shiftDays(iso: string, days: number) {
  return new Date(Date.parse(`${iso}T00:00:00Z`) + days * 86_400_000).toISOString().slice(0, 10);
}
export const dayCount = (from: string, to: string) =>
  Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 86_400_000) + 1;

/** Full weeks to compare with, at least as long as the promotion, so every weekday is in them. */
const daysBefore = (start: string, end: string) => 7 * Math.ceil(dayCount(start, end) / 7);
/** 0 = Sunday. */
const weekdayOf = (iso: string) => new Date(`${iso}T00:00:00Z`).getUTCDay();

/** The first day needed to judge these promotions: each one is compared with the full weeks just before it. */
export function firstDayNeeded(promos: readonly PromoPeriod[], today: string) {
  return promos.reduce((first, promo) => {
    const end = promo.end_date < today ? promo.end_date : shiftDays(today, -1);
    if (end < promo.start_date) return first;
    const from = shiftDays(promo.start_date, -daysBefore(promo.start_date, end));
    return from < first ? from : first;
  }, today);
}

/**
 * Compares a promotion with the full weeks just before it, weekday by weekday and per day with sales: a weekend
 * promotion is held against ordinary weekends, and a shop that had been open for three days before a week of promotion
 * did not earn "a week less". A weekday without sales before the promotion is expected to sell the average day, and is
 * not in `matchedDays`. `enough` is false, and the difference not reliable, with fewer than half as many sales days
 * before as during, or when fewer than half of the promotion's sales days have their own weekday before it.
 */
export function measurePromotion(promo: PromoPeriod, sales: readonly PromoDay[], marketing: readonly MarketingCost[], today: string) {
  if (promo.start_date > today) return { status: "upcoming" as const };
  const end = promo.end_date < today ? promo.end_date : shiftDays(today, -1); // complete days only
  if (end < promo.start_date) return { status: "first-day" as const };

  const days = dayCount(promo.start_date, end);
  const beforeFrom = shiftDays(promo.start_date, -daysBefore(promo.start_date, end));
  const beforeTo = shiftDays(promo.start_date, -1);
  const total = (from: string, to: string, weekday?: number) => {
    const rows = sales.filter((row) => row.sale_date >= from && row.sale_date <= to
      && (promo.channel === null || row.channel === promo.channel)
      && (weekday === undefined || weekdayOf(row.sale_date) === weekday));
    const sum = (value: (row: PromoDay) => number) => rows.reduce((all, row) => all + value(row), 0);
    return {
      gross: sum((row) => n(row.gross_amount)), orders: sum((row) => n(row.order_count)),
      profit: sum((row) => n(row.net_received) - n(row.food_cost)), discount: sum((row) => n(row.shop_discount)),
      dates: [...new Set(rows.map((row) => row.sale_date))],
    };
  };
  const during = total(promo.start_date, end);
  const before = total(beforeFrom, beforeTo);
  /** What the promotion's sales days would have brought in as ordinary days. */
  const expected = { gross: 0, orders: 0, profit: 0 };
  let matchedDays = 0;
  for (let weekday = 0; weekday < 7; weekday++) {
    const count = during.dates.filter((date) => weekdayOf(date) === weekday).length;
    if (count === 0) continue;
    const same = total(beforeFrom, beforeTo, weekday);
    if (same.dates.length > 0) matchedDays += count;
    const usual = same.dates.length > 0 ? same : before;
    const scale = usual.dates.length > 0 ? count / usual.dates.length : 0;
    expected.gross += usual.gross * scale;
    expected.orders += usual.orders * scale;
    expected.profit += usual.profit * scale;
  }
  const duringDays = during.dates.length, beforeDays = before.dates.length;
  const adSpend = marketing.filter((row) => row.expense_date >= promo.start_date && row.expense_date <= end)
    .reduce((all, row) => all + n(row.amount), 0);
  const extraProfit = satang(during.profit - expected.profit);
  return {
    status: promo.end_date < today ? ("finished" as const) : ("running" as const),
    days, beforeFrom, beforeTo, expected, matchedDays, adSpend, extraProfit,
    during: { ...during, salesDays: duringDays }, before: { ...before, salesDays: beforeDays },
    result: satang(extraProfit - adSpend),
    enough: duringDays > 0 && beforeDays > 0 && beforeDays * 2 >= duringDays && matchedDays * 2 >= duringDays,
  };
}
