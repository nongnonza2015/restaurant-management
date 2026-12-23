import { MenuSetCard } from "@/components/menu-set-card";
import { isMenu, matchRecipe, withSubrecipes } from "@/lib/menu-set";
import { EXTRAS, STARTER_MENU } from "@/lib/starter-menu";
import { createClient } from "@/lib/supabase/server";
import { hasEnvVars } from "@/lib/utils";
import { readMenuManager, readShopItems } from "./shop-items";

/**
 * Offers the whole menu set to an owner or manager whose shop has none of it yet. Put it inside <Suspense>.
 * Only numbers are sent to the browser; the recipes stay on the server (see actions.ts).
 */
export async function MenuSetOffer() {
  if (!hasEnvVars) return null;
  const supabase = await createClient();
  const manager = await readMenuManager(supabase);
  if (!manager.signedIn || !manager.organizationId) return null;
  const shop = await readShopItems(supabase, manager.organizationId);
  if (!shop) return null;

  const menus = STARTER_MENU.recipes.filter(isMenu);
  const started = menus.some((menu) => matchRecipe(menu, shop.recipes));
  const extras = menus.filter((menu) => menu.category === EXTRAS).length;
  return (
    <MenuSetCard offer={started ? null : {
      menus: menus.length - extras,
      extras,
      prepared: withSubrecipes(STARTER_MENU, menus.map((menu) => menu.code)).length - menus.length,
      ingredients: STARTER_MENU.ingredients.length,
    }} />
  );
}
