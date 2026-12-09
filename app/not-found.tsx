import Link from "next/link";
import { Compass, LayoutDashboard } from "lucide-react";
import { PageStatus, primaryActionClass } from "@/components/page-status";

export default function NotFound() {
  return (
    <PageStatus
      icon={Compass}
      title="ไม่พบหน้าที่ต้องการ"
      actions={
        <Link href="/dashboard" className={primaryActionClass}>
          <LayoutDashboard className="size-4" aria-hidden="true" />
          กลับหน้าหลัก
        </Link>
      }
    >
      <p>ลิงก์อาจพิมพ์ผิด หรือข้อมูลนี้ถูกลบไปแล้ว</p>
      <p>เลือกหน้าที่ต้องการจากเมนูด้านข้าง หรือกลับไปหน้าหลักได้เลย</p>
    </PageStatus>
  );
}
