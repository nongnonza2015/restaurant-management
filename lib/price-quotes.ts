import type { SupabaseClient } from "@supabase/supabase-js";
import type { FolderQuote } from "@/lib/bulk-price";
import { readAll } from "@/lib/read-all";

/** Columns every price_quotes table has, from 202612090001. */
export const PRICE_QUOTE_COLUMNS =
  "id, folder_id, source_type, source_name, product_name, price, pack_qty, unit_code, observed_on, url, note, created_at";

/**
 * Reads every price recorded by a shop, newest first. Newest columns first: before a migration runs its columns
 * do not exist yet (42703), so it falls back step by step and says which extras were there:
 * netCost = discount_amount / shipping_amount (202612090009), bulk = min_order_qty (202612110002),
 * promo = promo_starts_on / promo_ends_on (202612190004).
 */
export async function readPriceQuotes<T>(supabase: SupabaseClient, organizationId: string, columns = PRICE_QUOTE_COLUMNS) {
  const attempts = [
    {
      select: `${columns}, discount_amount, shipping_amount, min_order_qty, promo_starts_on, promo_ends_on`,
      netCost: true, bulk: true, promo: true,
    },
    { select: `${columns}, discount_amount, shipping_amount, min_order_qty`, netCost: true, bulk: true, promo: false },
    { select: `${columns}, discount_amount, shipping_amount`, netCost: true, bulk: false, promo: false },
    { select: columns, netCost: false, bulk: false, promo: false },
  ];
  for (const [index, attempt] of attempts.entries()) {
    try {
      const rows = await readAll<T>((from, to) => supabase.from("price_quotes")
        .select(attempt.select, { count: "exact" })
        .eq("organization_id", organizationId).order("observed_on", { ascending: false })
        .order("created_at", { ascending: false }).order("id").range(from, to)
        .overrideTypes<T[], { merge: false }>());
      return { rows, netCost: attempt.netCost, bulk: attempt.bulk, promo: attempt.promo };
    } catch (error) {
      if ((error as { code?: string }).code !== "42703" || index === attempts.length - 1) throw error;
    }
  }
  throw new Error("unreachable");
}

export type FolderPriceQuote = FolderQuote & { id: string; observed_on: string };

/**
 * Prices from the folders linked to an ingredient, to fill in a purchase (see supplierTiers in lib/bulk-price.ts).
 * Null when they cannot be read (no folders table yet, no connection): every price is then typed by hand.
 */
export async function readFolderPrices(supabase: SupabaseClient, organizationId: string) {
  try {
    const [folders, quotes] = await Promise.all([
      readAll<{ id: string; ingredient_id: string }>((from, to) => supabase.from("price_compare_folders")
        .select("id, ingredient_id", { count: "exact" }).eq("organization_id", organizationId)
        .not("ingredient_id", "is", null).order("id").range(from, to)),
      readPriceQuotes<FolderPriceQuote>(supabase, organizationId,
        "id, folder_id, source_name, product_name, price, pack_qty, unit_code, observed_on, created_at"),
    ]);
    return {
      folderIngredient: Object.fromEntries(folders.map((folder) => [folder.id, folder.ingredient_id])) as Record<string, string>,
      quotes: quotes.rows,
    };
  } catch {
    return null;
  }
}
