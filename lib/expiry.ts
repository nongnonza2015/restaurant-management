// How long a lot keeps, by the calendar in Bangkok. Every page uses this, so the same lot never shows two answers.
// A lot may be used up to and including its expiry date, the rule production and issuing follow in the database.

/** Days ahead in which a lot counts as "nearly expired": today (0) up to and including this many days from now. */
export const NEAR_EXPIRY_DAYS = 7;

export type ExpiryState = "expired" | "near" | "ok";

const daysLeft = (expiryDate: string, today: string) =>
  Math.round((Date.parse(`${expiryDate}T00:00:00Z`) - Date.parse(`${today}T00:00:00Z`)) / 86_400_000);

export function expiryState(expiryDate: string, today: string): ExpiryState {
  const left = daysLeft(expiryDate, today);
  if (left < 0) return "expired";
  return left <= NEAR_EXPIRY_DAYS ? "near" : "ok";
}

export function expiryLabel(expiryDate: string, today: string): string {
  const state = expiryState(expiryDate, today);
  if (state === "expired") return "หมดอายุแล้ว";
  if (state === "ok") return "ปกติ";
  const left = daysLeft(expiryDate, today);
  return left === 0 ? "หมดอายุวันนี้" : `เหลือ ${left} วัน`;
}
