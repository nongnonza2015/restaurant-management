"use client";

import "./globals.css";

// Replaces the root layout when it fails, so it brings its own <html> and <body>.
export default function GlobalError({ retry }: { error: unknown; retry: () => void }) {
  return (
    <html lang="th">
      <body>
        <title>ระบบขัดข้อง · ลับแล lablarr</title>
        <main className="lablarr-workspace grid min-h-screen place-items-center px-4 py-10">
          <section className="lablarr-panel w-full max-w-md rounded-3xl p-6 text-center sm:p-8">
            <h1 className="text-2xl font-bold text-emerald-950">ระบบขัดข้องชั่วคราว</h1>
            <p className="mt-2 text-sm leading-relaxed text-slate-600">
              ข้อมูลที่บันทึกไว้แล้วไม่หาย กรุณาลองใหม่อีกครั้ง
            </p>
            <button
              type="button"
              onClick={() => retry()}
              className="mt-6 inline-flex min-h-11 items-center justify-center rounded-xl bg-emerald-800 px-4 text-sm font-semibold text-white hover:bg-emerald-900"
            >
              ลองใหม่
            </button>
          </section>
        </main>
      </body>
    </html>
  );
}
