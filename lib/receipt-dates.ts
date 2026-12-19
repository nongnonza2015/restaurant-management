// null follows the default. "" means the user cleared a date or is still
// choosing its parts in ThaiDateInput. Don't refill that field mid-edit.
export type LotDateDraft = {
  manufacture_date: string | null;
  expiry_date: string | null;
};

export const autoLotDates: LotDateDraft = { manufacture_date: null, expiry_date: null };

type ShelfLife = {
  item_type?: "food" | "packaging";
  shelf_life_days: number | null;
};

function defaultExpiry(receivedOn: string, manufacturedOn: string, item?: ShelfLife) {
  const days = item?.shelf_life_days;
  const hasShelfLife = days != null && Number.isSafeInteger(days) && days > 0;
  // Packaging without a shelf life still needs an expiry for the receiving RPC.
  if (!hasShelfLife && item?.item_type !== "packaging") return "";
  const base = hasShelfLife ? manufacturedOn : receivedOn;
  if (!base) return "";
  const date = new Date(`${base}T00:00:00Z`);
  if (hasShelfLife) date.setUTCDate(date.getUTCDate() + days);
  else date.setUTCFullYear(date.getUTCFullYear() + 5);
  if (!Number.isFinite(date.getTime()) || date.getUTCFullYear() > 9999) return "";
  return date.toISOString().slice(0, 10);
}

/** Use the same dates for display, validation, and both stock receipt payloads. */
export function lotDates(receivedOn: string, item: ShelfLife | undefined, draft: LotDateDraft) {
  const manufacture_date = draft.manufacture_date ?? receivedOn;
  return {
    manufacture_date,
    expiry_date: draft.expiry_date ?? defaultExpiry(receivedOn, manufacture_date, item),
  };
}
