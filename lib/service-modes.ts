export const SERVICE_MODE_LABELS = {
  dine_in: "ทานที่ร้าน",
  takeaway: "กลับบ้าน / เดลิเวอรี",
} as const;

export type ServiceMode = keyof typeof SERVICE_MODE_LABELS;
export const SERVICE_MODES: ServiceMode[] = ["dine_in", "takeaway"];

export const PACKAGING_USE_LABELS = {
  all: "ทั้งสองแบบ",
  dine_in: "เฉพาะทานที่ร้าน",
  takeaway: "เฉพาะกลับบ้าน / เดลิเวอรี",
} as const;

export type PackagingUse = keyof typeof PACKAGING_USE_LABELS;

export const SERVICE_MODE_MIGRATION_HINT =
  "กรุณารันไฟล์ 202612080011_service_mode_packaging.sql ใน Supabase เพื่อใช้งานรูปแบบการเสิร์ฟ";
