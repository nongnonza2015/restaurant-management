/** Shown on a form that was left open past midnight: its date is still the day it was opened. */
export function NewDayNotice({ date, today, onChange }: { date: string; today: string; onChange: (today: string) => void }) {
  return (
    <p role="status" className="flex flex-wrap items-center gap-x-3 gap-y-1 rounded-lg bg-amber-50 p-3 text-sm text-amber-900">
      หน้านี้เปิดค้างไว้ข้ามวัน วันที่ในฟอร์มยังเป็น {date}
      <button type="button" onClick={() => onChange(today)} className="min-h-9 font-semibold underline underline-offset-2">เปลี่ยนเป็นวันนี้</button>
    </p>
  );
}
