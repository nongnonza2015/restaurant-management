import { focusOnMount } from "@/lib/focus";
import { formatThaiDateTime } from "@/lib/format";
import type { dayDifferences } from "@/lib/sales-day";

/**
 * The day was saved in another window or on another phone while figures typed here were not saved yet.
 * `at`: when that was, null when the day was deleted there. `rows`: what saving this form would change. `same`: what
 * was changed to the same figure there and here.
 */
export function SavedElsewhere({ at, rows, same, onUseSaved }: {
  at: string | null; rows: ReturnType<typeof dayDifferences>; same: string[]; onUseSaved: () => void;
}) {
  return (
    <section ref={focusOnMount} tabIndex={-1} role="alert" className="space-y-3 rounded-2xl border border-amber-300 bg-amber-50 p-4 text-sm leading-relaxed text-amber-950 outline-none md:p-5">
      <h2 className="text-base font-semibold">
        {at ? `ยอดขายของวันที่เลือกถูกบันทึกจากหน้าต่างหรือเครื่องอื่นเมื่อ ${formatThaiDateTime(at)}` : "ยอดขายของวันที่เลือกถูกลบจากหน้าต่างหรือเครื่องอื่นแล้ว"}
      </h2>
      <p>ที่คุณกรอกยังไม่ได้บันทึก ช่องที่คุณไม่ได้แก้เปลี่ยนเป็นตัวเลขล่าสุดให้แล้ว {rows.length ? "เหลือส่วนที่ไม่ตรงกัน" : "ตอนนี้ตรงกันทั้งหมด"}</p>
      {rows.length > 0 && <table className="w-full max-w-2xl tabular-nums">
        <thead>
          <tr className="border-b border-amber-300 text-left">
            <th scope="col" className="py-1.5 pr-3 font-semibold">รายการ</th>
            <th scope="col" className="py-1.5 pr-3 text-right font-semibold">บันทึกไว้แล้ว</th>
            <th scope="col" className="py-1.5 text-right font-semibold">ในหน้านี้</th>
          </tr>
        </thead>
        <tbody className="divide-y divide-amber-200">
          {rows.map((row, i) => (
            <tr key={i}>
              <th scope="row" className="py-1.5 pr-3 text-left font-normal">{row.label}</th>
              <td className="py-1.5 pr-3 text-right">{row.saved}</td>
              <td className="py-1.5 text-right font-semibold">{row.typed}</td>
            </tr>
          ))}
        </tbody>
      </table>}
      {same.length > 0 && (
        <p><strong>กรอกเหมือนกันทั้งสองเครื่อง:</strong> {same.join(" · ")} ระบบนับให้ครั้งเดียว ถ้าเป็นคนละออเดอร์ ให้บวกเพิ่มในหน้านี้แล้วกดบันทึก</p>
      )}
      {rows.length > 0 && <p>แก้ตัวเลขในหน้านี้ให้ถูกแล้วกดบันทึก หรือ</p>}
      <button type="button" onClick={onUseSaved} className="min-h-11 rounded-lg border border-amber-400 bg-white px-4 py-2 font-semibold hover:bg-amber-100">
        ทิ้งที่กรอก ใช้ตัวเลขที่บันทึกไว้
      </button>
    </section>
  );
}
