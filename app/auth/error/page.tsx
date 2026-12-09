import { AuthStatus } from "@/components/auth-status";
import { Suspense } from "react";

type Query = Promise<{ error?: string | string[] }>;

async function ErrorDetails({ searchParams }: { searchParams: Query }) {
  const { error } = await searchParams;
  if (typeof error !== "string" || !error.trim()) return null;
  return (
    <details className="rounded-lg border border-amber-100 bg-amber-50 px-3 py-2 text-amber-950">
      <summary className="cursor-pointer font-medium">รายละเอียดข้อผิดพลาด</summary>
      <p className="mt-2 break-words">{error.slice(0, 500)}</p>
    </details>
  );
}

export default function Page({ searchParams }: { searchParams: Query }) {
  return (
    <AuthStatus title="ทำรายการไม่สำเร็จ" error>
      <p>ลองเปิดลิงก์ล่าสุดจากอีเมล หรือกลับไปหน้าเข้าสู่ระบบเพื่อเริ่มใหม่</p>
      <Suspense>
        <ErrorDetails searchParams={searchParams} />
      </Suspense>
    </AuthStatus>
  );
}
