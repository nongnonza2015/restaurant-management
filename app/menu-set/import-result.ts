import { isMissingFeature, TRUE_COST_MIGRATION_HINT } from "@/lib/finance";

export type ImportResult = { ingredients_added: number; recipes_added: number; recipes_kept: number };

/** Why import_menu_set() refused, in words for the owner. */
export function describeImportError(error: { code?: string; message: string }) {
  if (isMissingFeature(error)) return TRUE_COST_MIGRATION_HINT;
  if (error.code === "42501") return "เพิ่มเมนูได้เฉพาะเจ้าของร้านและผู้จัดการ";
  if (error.code === "23505") return `มีชื่อหรือรหัสนี้ในร้านแล้ว จึงยังไม่ได้เพิ่มอะไรเลย (${error.message})`;
  return `เพิ่มเมนูไม่สำเร็จ ยังไม่มีอะไรถูกบันทึก (${error.message})`;
}
