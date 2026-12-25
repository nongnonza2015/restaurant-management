// One day of sales as the form of /sales holds it. No imports, tested in sales-day.test.mts.

/** `name`: the dish when the day was read, for a row whose dish has been closed since. */
export type SalesLine = { name: string; quantity: string; price: string };
export type SalesDay = { lines: Record<string, SalesLine>; orderCount: string; shopDiscount: string; payout: string; note: string };

const plain = new Intl.NumberFormat("th-TH", { maximumFractionDigits: 2 });
const amount = (text: string) => Math.round((Number(text) || 0) * 100) / 100;
const baht = (text: string) => `${plain.format(amount(text))} บาท`;
const NOT_SOLD: SalesLine = { name: "", quantity: "", price: "" };

/**
 * What saving `typed` would change in `saved`, for people to read. The same figure written in another way ("80" and
 * "80.00", an empty box and 0) is no difference. An empty transfer is one: 0 baht would mean that nothing was paid.
 */
export function dayDifferences(saved: SalesDay, typed: SalesDay) {
  const rows: { label: string; saved: string; typed: string }[] = [];
  const compare = (label: string, before: string, after: string) => {
    if (before !== after) rows.push({ label, saved: before, typed: after });
  };
  for (const id of new Set([...Object.keys(typed.lines), ...Object.keys(saved.lines)])) {
    const before = saved.lines[id] ?? NOT_SOLD, after = typed.lines[id] ?? NOT_SOLD;
    const name = before.name || after.name;
    compare(name, plain.format(amount(before.quantity)), plain.format(amount(after.quantity)));
    // The price of a dish that was not sold changes nothing.
    if (amount(before.quantity) > 0 && amount(after.quantity) > 0) compare(`ราคา ${name}`, baht(before.price), baht(after.price));
  }
  compare("จำนวนออเดอร์", plain.format(amount(saved.orderCount)), plain.format(amount(typed.orderCount)));
  compare("ส่วนลดที่ร้านออกเอง", baht(saved.shopDiscount), baht(typed.shopDiscount));
  const transfer = (text: string) => text === "" ? "ไม่ได้กรอก" : baht(text);
  compare("ยอดเงินที่ได้รับจริง", transfer(saved.payout), transfer(typed.payout));
  compare("หมายเหตุ", saved.note.trim() || "ไม่มี", typed.note.trim() || "ไม่มี");
  return rows;
}
