"use client";

import Link from "next/link";
import { LayoutDashboard, RefreshCw, TriangleAlert } from "lucide-react";
import { PageStatus, primaryActionClass, secondaryActionClass } from "@/components/page-status";

// Next.js 16 passes `retry` (re-fetch and re-render) instead of the old `reset`.
export default function ErrorPage({ error, retry }: { error: unknown; retry: () => void }) {
  const digest =
    typeof error === "object" && error !== null && "digest" in error && typeof error.digest === "string"
      ? error.digest
      : null;

  return (
    <PageStatus
      icon={TriangleAlert}
      tone="warning"
      title="หน้านี้โหลดไม่สำเร็จ"
      actions={
        <>
          <button type="button" onClick={() => retry()} className={primaryActionClass}>
            <RefreshCw className="size-4" aria-hidden="true" />
            ลองใหม่
          </button>
          <Link href="/dashboard" className={secondaryActionClass}>
            <LayoutDashboard className="size-4" aria-hidden="true" />
            กลับหน้าหลัก
          </Link>
        </>
      }
    >
      <p>ระบบขัดข้องชั่วคราว ข้อมูลที่บันทึกไว้แล้วไม่หาย</p>
      <p>ถ้ากดลองใหม่แล้วยังเป็นเหมือนเดิม ให้ตรวจอินเทอร์เน็ต หรือแจ้งผู้ดูแลระบบพร้อมรหัสด้านล่าง</p>
      {digest && <p className="text-xs text-slate-500">รหัสอ้างอิง: {digest}</p>}
    </PageStatus>
  );
}
