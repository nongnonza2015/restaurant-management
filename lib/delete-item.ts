import type { SupabaseClient } from "@supabase/supabase-js";
import { isMissingFeature } from "@/lib/finance";

export type ItemKind = "ingredient" | "supplier" | "recipe";

const EXTRAS: Record<ItemKind, string> = {
  ingredient: "หน่วยแปลงและข้อมูลโภชนาการของวัตถุดิบนี้จะถูกลบด้วย",
  supplier: "ราคาที่จดไว้ในแฟ้มเปรียบเทียบราคาจะยังอยู่",
  recipe: "ส่วนประกอบ ราคาในแอป และราคาโปรของสูตรนี้จะถูกลบด้วย",
};

const PLACES: Record<string, string> = {
  recipes: "สูตรอาหารอื่น",
  stock: "ประวัติสต็อก",
  purchase_orders: "ใบสั่งซื้อ",
  production: "ประวัติการผลิต",
  sales: "ยอดขาย",
  other: "ข้อมูลอื่นในระบบ",
};

/** Deletes an item for good after asking. Null when the person cancels; `error` says in Thai why it was not deleted. */
export async function confirmAndDelete(
  supabase: SupabaseClient, organizationId: string, kind: ItemKind, item: { id: string; name: string },
): Promise<{ error: string | null } | null> {
  if (!window.confirm(`ลบ "${item.name}" ออกจากระบบถาวร?\n\n${EXTRAS[kind]}\nลบแล้วกู้คืนเองไม่ได้`)) return null;

  const { data, error } = await supabase.rpc("delete_unused_item", {
    p_organization_id: organizationId, p_kind: kind, p_id: item.id,
  });
  if (error) {
    if (isMissingFeature(error)) {
      return { error: "ยังลบไม่ได้ กรุณารันไฟล์ 202612190001_delete_unused_items.sql ใน Supabase (SQL Editor) ก่อน" };
    }
    if (error.code === "42501") return { error: "ลบได้เฉพาะเจ้าของร้านและผู้จัดการ" };
    if (error.code === "P0002") return { error: "รายการนี้อาจถูกลบไปแล้ว กรุณาโหลดหน้าใหม่" };
    return { error: "ลบไม่สำเร็จ: " + error.message };
  }

  const result = data as { deleted: boolean; used_in?: string[] };
  if (result.deleted) return { error: null };
  const used = result.used_in ?? [];
  const places = used.map((place) => PLACES[place] ?? place).join(", ");
  return {
    error: used.length === 1 && used[0] === "recipes"
      ? `ลบ "${item.name}" ไม่ได้ เพราะยังใช้อยู่ในสูตรอาหารอื่น เอาออกจากสูตรนั้นก่อนแล้วลบใหม่ หรือปิดใช้งานแทน`
      : `ลบ "${item.name}" ไม่ได้ เพราะมีข้อมูลอยู่ใน: ${places} ถ้าลบ ต้นทุนและกำไรย้อนหลังจะผิด ให้ปิดใช้งานแทน`,
  };
}
