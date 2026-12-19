// Lot dates when receiving stock: manufacture date + shelf life (days) = expiry date.
// Change one and the others follow:
//   - manufacture date: the expiry moves with it, unless the expiry was typed from the label;
//   - shelf life: the expiry is worked out again from the manufacture date;
//   - expiry: the shelf life shown is worked out from the manufacture date.
//
// Draft fields: null follows the default. "" means the user cleared the field or is still
// choosing its parts in ThaiDateInput (it reports "" until day, month and year are all picked):
// never refill a field the user is editing.
export type LotDateDraft = {
  /** null = the receipt date. */
  manufacture_date: string | null;
  /** null = manufacture date + shelf life. A date here was typed (from the label) and stays put. */
  expiry_date: string | null;
  /** Shelf life typed for this lot, exactly as typed. null = the ingredient's default. */
  shelf_days: string | null;
};

export const autoLotDates: LotDateDraft = { manufacture_date: null, expiry_date: null, shelf_days: null };

type ShelfLife = {
  item_type?: "food" | "packaging";
  shelf_life_days: number | null;
};

/** The longest shelf life typed for one lot: ten years, as far as the expiry picker reaches. */
export const MAX_SHELF_DAYS = 3650;

const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;
const DAY_MS = 86_400_000;

function shiftDate(iso: string, days: number, years = 0) {
  if (!ISO_DATE.test(iso)) return "";
  const date = new Date(`${iso}T00:00:00Z`);
  date.setUTCDate(date.getUTCDate() + days);
  if (years) date.setUTCFullYear(date.getUTCFullYear() + years);
  if (!Number.isFinite(date.getTime()) || date.getUTCFullYear() > 9999) return "";
  return date.toISOString().slice(0, 10);
}

function daysBetween(from: string, to: string) {
  if (!ISO_DATE.test(from) || !ISO_DATE.test(to)) return NaN;
  return Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / DAY_MS);
}

/** Whole days from 0 to MAX_SHELF_DAYS, typed with Arabic or Thai digits; anything else is NaN. */
export function parseShelfDays(raw: string): number {
  const text = raw.trim().replace(/[๐-๙]/g, (digit) => String(digit.charCodeAt(0) - 0x0e50));
  if (!/^\d{1,4}$/.test(text)) return NaN;
  const days = Number(text);
  return days <= MAX_SHELF_DAYS ? days : NaN;
}

function ingredientDays(item?: ShelfLife): number | null {
  const days = item?.shelf_life_days;
  return days != null && Number.isSafeInteger(days) && days > 0 ? days : null;
}

/** The shelf life an automatic expiry uses: typed for this lot, else the ingredient's. NaN = none. */
function lotDays(item: ShelfLife | undefined, draft: LotDateDraft) {
  if (draft.shelf_days !== null) return parseShelfDays(draft.shelf_days);
  return ingredientDays(item) ?? NaN;
}

/** No shelf life at all for this lot: none typed (or the box was emptied) and none on the ingredient. */
function noShelfLife(item: ShelfLife | undefined, draft: LotDateDraft) {
  return draft.shelf_days === null ? ingredientDays(item) === null : draft.shelf_days.trim() === "";
}

function defaultExpiry(receivedOn: string, manufacturedOn: string, item: ShelfLife | undefined, draft: LotDateDraft) {
  const days = lotDays(item, draft);
  if (Number.isFinite(days)) return manufacturedOn ? shiftDate(manufacturedOn, days) : "";
  // Packaging without a shelf life still needs an expiry for the receiving RPC.
  if (item?.item_type === "packaging" && noShelfLife(item, draft)) return shiftDate(receivedOn, 0, 5);
  return "";
}

/** Use the same dates for display, validation, and both stock receipt payloads. */
export function lotDates(receivedOn: string, item: ShelfLife | undefined, draft: LotDateDraft) {
  const manufacture_date = draft.manufacture_date ?? receivedOn;
  return {
    manufacture_date,
    expiry_date: draft.expiry_date ?? defaultExpiry(receivedOn, manufacture_date, item, draft),
  };
}

/** Where the expiry shown comes from. */
export type ExpiryBasis = "label" | "days" | "packaging" | "none";

/** Everything the three linked fields show. */
export function lotDateView(receivedOn: string, item: ShelfLife | undefined, draft: LotDateDraft) {
  const dates = lotDates(receivedOn, item, draft);
  const defaultDays = ingredientDays(item);
  const typedExpiry = draft.expiry_date !== null;
  const labelDays = daysBetween(dates.manufacture_date, dates.expiry_date);
  const days = lotDays(item, draft);

  let basis: ExpiryBasis = "none";
  if (typedExpiry) basis = "label";
  else if (dates.expiry_date && Number.isFinite(days)) basis = "days";
  else if (dates.expiry_date) basis = "packaging";

  let shownDays: number | null = null;
  if (typedExpiry) shownDays = Number.isSafeInteger(labelDays) && labelDays >= 0 ? labelDays : null;
  else if (basis === "days") shownDays = days;

  return {
    ...dates,
    basis,
    defaultDays,
    /** The shelf life between the two dates, when there is one. */
    days: shownDays,
    /** The shelf-life box: worked out from a typed expiry, else the text being typed, else the default. */
    daysText: typedExpiry
      ? (shownDays === null ? "" : String(shownDays))
      : draft.shelf_days ?? (defaultDays === null ? "" : String(defaultDays)),
    /** Something typed in the shelf-life box that is not 0–3650 whole days. */
    daysInvalid: !typedExpiry && draft.shelf_days !== null && !noShelfLife(item, draft) && !Number.isFinite(days),
    expiryBeforeManufacture: !!dates.manufacture_date && !!dates.expiry_date
      && dates.expiry_date < dates.manufacture_date,
    /** Changed by hand: offer to go back to the defaults. */
    edited: draft.manufacture_date !== null || draft.expiry_date !== null || draft.shelf_days !== null,
  };
}

export type LotDateField = keyof LotDateDraft;

/** The draft after the user changes one of the three fields. */
export function editLotDates(draft: LotDateDraft, field: LotDateField, value: string): LotDateDraft {
  // A typed shelf life takes over from a typed expiry: the expiry follows the manufacture date again.
  if (field === "shelf_days") return { ...draft, shelf_days: value, expiry_date: null };
  return { ...draft, [field]: value };
}
