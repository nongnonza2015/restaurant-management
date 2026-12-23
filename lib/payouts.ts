// Matching an app's transfer with the days it pays for (/payouts). Plain logic, tested in payouts.test.mts.

export type PaidDay = { channel: string; sale_date: string; gross_amount: number; payout_amount: number };
export type BatchPeriod = { channel: string; period_start: string; period_end: string };

const cents = (value: number) => Math.round(value * 100) / 100;

/** Days of the period whose amount was typed on /sales. A day marked "open, no orders" has nothing to pay out. */
export function typedDays<T extends PaidDay>(days: T[], channel: string, from: string, to: string): T[] {
  return days.filter((day) => day.channel === channel && day.sale_date >= from && day.sale_date <= to
    && !(Number(day.payout_amount) === 0 && Number(day.gross_amount) === 0));
}

/** What is left of a transfer for the other days, when it also pays for days whose amount was typed already. */
export function restOfTransfer(transfer: number, typed: readonly { payout_amount: number }[]): number {
  return cents(typed.reduce((rest, day) => rest - Number(day.payout_amount), transfer));
}

/** Transfers already recorded for the same app and (partly) the same days: money that may be counted twice. */
export function overlappingBatches<T extends BatchPeriod>(batches: T[], channel: string, from: string, to: string): T[] {
  return batches.filter((batch) => batch.channel === channel && batch.period_start <= to && batch.period_end >= from);
}
