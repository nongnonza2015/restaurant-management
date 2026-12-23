// Did a promotion pay off? (/marketing) Plain logic, tested in promo-result.test.mts.

export type PromoPeriod = { channel: string | null; start_date: string; end_date: string };
export type PromoDay = {
  channel: string; sale_date: string; gross_amount: number; net_received: number; food_cost: number;
  shop_discount: number; order_count: number;
};
export type MarketingCost = { expense_date: string; amount: number };

const n = (value: unknown) => Number(value) || 0;

export function shiftDays(iso: string, days: number) {
  return new Date(Date.parse(`${iso}T00:00:00Z`) + days * 86_400_000).toISOString().slice(0, 10);
}
export const dayCount = (from: string, to: string) =>
  Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 86_400_000) + 1;

/** The first day needed to judge these promotions: each one is compared with the days just before it. */
export function firstDayNeeded(promos: readonly PromoPeriod[], today: string) {
  return promos.reduce((first, promo) => {
    const end = promo.end_date < today ? promo.end_date : shiftDays(today, -1);
    if (end < promo.start_date) return first;
    const from = shiftDays(promo.start_date, -dayCount(promo.start_date, end));
    return from < first ? from : first;
  }, today);
}

/**
 * Compares a promotion with the same number of days just before it, per day with sales: a shop that had been open
 * for three days before a week of promotion did not earn "a week less". With fewer than half as many sales days
 * before as during, the difference is not reliable and `enough` is false.
 */
export function measurePromotion(promo: PromoPeriod, sales: readonly PromoDay[], marketing: readonly MarketingCost[], today: string) {
  if (promo.start_date > today) return { status: "upcoming" as const };
  const end = promo.end_date < today ? promo.end_date : shiftDays(today, -1); // complete days only
  if (end < promo.start_date) return { status: "first-day" as const };

  const days = dayCount(promo.start_date, end);
  const beforeFrom = shiftDays(promo.start_date, -days);
  const beforeTo = shiftDays(promo.start_date, -1);
  const total = (from: string, to: string) => {
    const rows = sales.filter((row) => row.sale_date >= from && row.sale_date <= to
      && (promo.channel === null || row.channel === promo.channel));
    const sum = (value: (row: PromoDay) => number) => rows.reduce((all, row) => all + value(row), 0);
    return {
      gross: sum((row) => n(row.gross_amount)), orders: sum((row) => n(row.order_count)),
      profit: sum((row) => n(row.net_received) - n(row.food_cost)), discount: sum((row) => n(row.shop_discount)),
      salesDays: new Set(rows.map((row) => row.sale_date)).size,
    };
  };
  const during = total(promo.start_date, end);
  const before = total(beforeFrom, beforeTo);
  /** The days before, stretched or shrunk to as many sales days as the promotion had. */
  const scale = before.salesDays > 0 ? during.salesDays / before.salesDays : 0;
  const expected = { gross: before.gross * scale, orders: before.orders * scale, profit: before.profit * scale };
  const adSpend = marketing.filter((row) => row.expense_date >= promo.start_date && row.expense_date <= end)
    .reduce((all, row) => all + n(row.amount), 0);
  const extraProfit = during.profit - expected.profit;
  return {
    status: promo.end_date < today ? ("finished" as const) : ("running" as const),
    days, beforeFrom, beforeTo, during, before, expected, adSpend, extraProfit,
    result: extraProfit - adSpend,
    enough: during.salesDays > 0 && before.salesDays > 0 && before.salesDays * 2 >= during.salesDays,
  };
}
