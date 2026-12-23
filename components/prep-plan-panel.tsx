import Link from "next/link";
import { CalendarCheck, ShoppingCart } from "lucide-react";
import { Empty, Panel } from "@/components/panel";
import { stillToBuy, weekdayOf } from "@/lib/prep-demand";
import { MAX_ORDER_LINES, newOrderPath } from "@/lib/purchase";
import { MAX_PREP_MENUS, PREP_MIGRATION_HINT, type PrepResult } from "@/lib/prep-plan";

const WEEKDAYS = ["อาทิตย์", "จันทร์", "อังคาร", "พุธ", "พฤหัสบดี", "ศุกร์", "เสาร์"];
const qtyFormat = new Intl.NumberFormat("th-TH", { maximumFractionDigits: 3 });
const thaiDay = new Intl.DateTimeFormat("th-TH", { weekday: "long", day: "numeric", month: "short", timeZone: "UTC" });
const thaiDate = new Intl.DateTimeFormat("th-TH", { day: "numeric", month: "short", timeZone: "UTC" });

/** Roles that may create purchase orders. */
const BUYERS = ["owner", "manager", "purchasing"];

/** "What to prepare and buy tomorrow", from the last eight weeks of sales. Shared by every role's page. */
export function PrepPlanPanel({ result, role }: { result: PrepResult; role: string }) {
  const plan = result.kind === "ok" ? result.plan : null;
  const missing = plan?.ingredients.filter((item) => stillToBuy(item) > 0) ?? [];
  const dayName = plan ? WEEKDAYS[weekdayOf(plan.tomorrow)] : "";

  return (
    <Panel
      icon={CalendarCheck}
      title={plan ? `แผนเตรียมของ วัน${dayName}พรุ่งนี้` : "แผนเตรียมของพรุ่งนี้"}
      description="ประมาณจากยอดขายจริงย้อนหลัง 8 สัปดาห์ ใช้เตรียมวัตถุดิบไม่ให้ขาดและไม่ให้เหลือทิ้ง"
    >
      {result.kind === "needs-migration" ? (
        <Empty>{PREP_MIGRATION_HINT}</Empty>
      ) : !plan ? (
        <Empty>โหลดข้อมูลแผนเตรียมของไม่สำเร็จ กรุณาลองใหม่</Empty>
      ) : plan.basis === "none" || plan.menus.length === 0 ? (
        <Empty>
          {plan.stopped.length > 0
            ? `เมนูที่ขายในช่วงนี้ปิดขายไปแล้วทั้งหมด (${plan.stopped.join(", ")}) จึงไม่มีอะไรต้องเตรียม`
            : "ยังไม่มียอดขายย้อนหลังให้คำนวณ เมื่อบันทึกยอดขายไปสักสัปดาห์ แผนนี้จะเริ่มแม่นขึ้น"}
        </Empty>
      ) : (
        <div className="space-y-4">
          <p className="text-sm text-slate-700">
            {thaiDay.format(new Date(`${plan.tomorrow}T00:00:00Z`))} ·{" "}
            {plan.basis === "weekday"
              ? `เฉลี่ยจากวัน${dayName}ที่มีขาย ${plan.days} วัน`
              : `ยังมีข้อมูลวัน${dayName}ไม่พอ จึงเฉลี่ยจากทุกวันที่มีขาย ${plan.days} วัน`}
          </p>
          <div className="grid gap-4 lg:grid-cols-2">
            <div>
              <h3 className="mb-2 font-semibold text-emerald-950">เมนูที่ควรเตรียม</h3>
              <table className="w-full text-sm">
                <thead className="bg-[#f7f8f0] text-slate-700">
                  <tr>
                    <th scope="col" className="px-3 py-2 text-left">เมนู</th>
                    <th scope="col" className="px-3 py-2 text-right">เตรียม</th>
                    <th scope="col" className="px-3 py-2 text-right">มากสุดที่เคยขาย</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#edf1e9]">
                  {plan.menus.map((m) => (
                    <tr key={m.recipeId}>
                      <th scope="row" className="px-3 py-2 text-left font-medium text-slate-900">{m.name}</th>
                      <td className="px-3 py-2 text-right font-semibold tabular-nums">{m.plan} จาน</td>
                      <td className="px-3 py-2 text-right tabular-nums text-slate-600">{m.most}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
              {plan.stopped.length > 0 && (
                <p className="mt-2 text-xs text-slate-600">ไม่นับเมนูที่ปิดขายแล้ว: {plan.stopped.join(", ")}</p>
              )}
            </div>
            <div>
              <h3 className="mb-2 font-semibold text-emerald-950">วัตถุดิบที่ต้องใช้ (รวมสูตรย่อย บรรจุภัณฑ์ และ % yield)</h3>
              {plan.ingredients.length === 0 ? (
                <Empty>คำนวณวัตถุดิบไม่ได้ ตรวจว่าสูตรมีรายการวัตถุดิบครบ</Empty>
              ) : (
                <table className="w-full text-sm">
                  <thead className="bg-[#f7f8f0] text-slate-700">
                    <tr>
                      <th scope="col" className="px-3 py-2 text-left">วัตถุดิบ</th>
                      <th scope="col" className="px-3 py-2 text-right">ต้องใช้</th>
                      <th scope="col" className="px-3 py-2 text-right">มีในคลัง</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[#edf1e9]">
                    {plan.ingredients.map((i) => {
                      const buy = stillToBuy(i);
                      const short = buy > 0;
                      return (
                        <tr key={i.id} className={short ? "bg-[#fbf4e4]" : undefined}>
                          <th scope="row" className="px-3 py-2 text-left font-medium text-slate-900">
                            {i.name}
                            {short && <span className="block text-xs font-semibold text-amber-900">ต้องซื้อเพิ่ม {qtyFormat.format(buy)} {i.unit}</span>}
                            {i.onOrder > 0 && i.qty > i.have && (
                              <span className="block text-xs font-normal text-slate-600">สั่งไว้แล้วยังไม่มา {qtyFormat.format(i.onOrder)} {i.unit}</span>
                            )}
                            {i.later && i.qty > i.have && (
                              <span className="block text-xs font-normal text-slate-600">
                                สั่งไว้ {qtyFormat.format(i.later.quantity)} {i.unit} แต่กำหนดส่ง {thaiDate.format(new Date(`${i.later.on}T00:00:00Z`))} ไม่ทันพรุ่งนี้
                              </span>
                            )}
                          </th>
                          <td className="px-3 py-2 text-right tabular-nums">{qtyFormat.format(i.qty)} {i.unit}</td>
                          <td className="px-3 py-2 text-right tabular-nums text-slate-600">{qtyFormat.format(i.have)} {i.unit}</td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              )}
              {missing.length > 0 && BUYERS.includes(role) && (
                <div className="mt-3">
                  <Link href={newOrderPath(missing.map((item) => ({ ingredientId: item.id, qty: stillToBuy(item) })))}
                    className="inline-flex min-h-11 items-center gap-2 rounded-xl bg-emerald-800 px-4 text-sm font-semibold text-white hover:bg-emerald-900">
                    <ShoppingCart className="size-4" aria-hidden="true" /> สร้างใบสั่งซื้อของที่ขาด ({Math.min(missing.length, MAX_ORDER_LINES)} รายการ)
                  </Link>
                  <p className="mt-1 text-xs text-slate-600">
                    ยังไม่ส่งใบสั่งซื้อ จะเปิดหน้าให้เลือกผู้จำหน่ายและตรวจจำนวนก่อน
                    {missing.length > MAX_ORDER_LINES && ` · หนึ่งใบใส่ได้ ${MAX_ORDER_LINES} รายการ ที่เหลือสั่งในใบถัดไป`}
                  </p>
                </div>
              )}
              {plan.partial && (
                <p className="mt-2 text-xs text-amber-800">
                  บางเมนูคำนวณวัตถุดิบไม่ได้ หรือมีเกิน {MAX_PREP_MENUS} เมนู ตัวเลขวัตถุดิบอาจต่ำกว่าจริง
                </p>
              )}
            </div>
          </div>
          <p className="text-xs text-slate-500">
            เป็นค่าประมาณเฉลี่ย ถ้ามีโปรโมชันหรือวันหยุดยาว ควรเผื่อเพิ่ม · คลังนับเฉพาะล็อตที่ยังใช้ได้ในวันพรุ่งนี้ · หักของที่สั่งไว้แล้วเมื่อกำหนดส่งไม่เกินพรุ่งนี้หรือไม่ได้ระบุวันส่ง ถ้าของมาไม่ทันให้ซื้อเพิ่มเอง
          </p>
        </div>
      )}
    </Panel>
  );
}
