import { AuthStatus } from "@/components/auth-status";

export default function Page() {
  return (
    <AuthStatus title="ตรวจอีเมลเพื่อยืนยันบัญชี">
      <p>เปิดลิงก์ยืนยันในอีเมลที่ใช้สมัคร จากนั้นกลับมาเข้าสู่ระบบร้านลับแล</p>
    </AuthStatus>
  );
}
