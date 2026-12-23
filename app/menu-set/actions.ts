"use server";

import { importPayload, isMenu, matchIngredients } from "@/lib/menu-set";
import { STARTER_MENU } from "@/lib/starter-menu";
import { createClient } from "@/lib/supabase/server";
import { describeImportError, type ImportResult } from "./import-result";
import { readMenuManager, readShopItems } from "./shop-items";

/**
 * Puts the whole menu set into the shop with one press: every menu, its prepared parts, ingredients, prices and
 * nutrition. What the shop already has is used as it is. The recipes are read here, so they never reach the browser.
 */
export async function addWholeMenuSet(): Promise<{ result: ImportResult } | { error: string }> {
  const supabase = await createClient();
  const manager = await readMenuManager(supabase);
  if (!manager.signedIn) return { error: "หมดเวลาเข้าสู่ระบบ กรุณาเข้าสู่ระบบใหม่" };
  if (manager.error) return { error: "โหลดข้อมูลร้านไม่สำเร็จ ยังไม่มีอะไรถูกบันทึก กรุณาลองใหม่" };
  if (!manager.organizationId) return { error: "เพิ่มเมนูได้เฉพาะเจ้าของร้านและผู้จัดการ" };

  const shop = await readShopItems(supabase, manager.organizationId);
  if (!shop) return { error: "โหลดวัตถุดิบและสูตรของร้านไม่สำเร็จ ยังไม่มีอะไรถูกบันทึก กรุณาลองใหม่" };

  const { data, error } = await supabase.rpc("import_menu_set", {
    p_organization_id: manager.organizationId,
    ...importPayload(STARTER_MENU, STARTER_MENU.recipes.filter(isMenu).map((menu) => menu.code), {
      ingredientIds: matchIngredients(STARTER_MENU, shop.ingredients), categoryIds: shop.categoryIds, recipes: shop.recipes,
    }),
  });
  return error ? { error: describeImportError(error) } : { result: data as ImportResult };
}
