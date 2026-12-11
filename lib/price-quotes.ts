import type { SupabaseClient } from "@supabase/supabase-js";
import { readAll } from "@/lib/read-all";

/** Columns every price_quotes table has, from 202612090001. */
export const PRICE_QUOTE_COLUMNS =
  "id, folder_id, source_type, source_name, product_name, price, pack_qty, unit_code, observed_on, url, note, created_at";

/**
 * Reads every price recorded by a shop, newest first. Newest columns first: before a migration runs its columns
 * do not exist yet (42703), so it falls back step by step and says which extras were there:
 * netCost = discount_amount / shipping_amount (202612090009), bulk = min_order_qty (202612110002).
 */
export async function readPriceQuotes<T>(supabase: SupabaseClient, organizationId: string, columns = PRICE_QUOTE_COLUMNS) {
  const attempts = [
    { select: `${columns}, discount_amount, shipping_amount, min_order_qty`, netCost: true, bulk: true },
    { select: `${columns}, discount_amount, shipping_amount`, netCost: true, bulk: false },
    { select: columns, netCost: false, bulk: false },
  ];
  for (const [index, attempt] of attempts.entries()) {
    try {
      const rows = await readAll<T>((from, to) => supabase.from("price_quotes")
        .select(attempt.select, { count: "exact" })
        .eq("organization_id", organizationId).order("observed_on", { ascending: false })
        .order("created_at", { ascending: false }).order("id").range(from, to)
        .overrideTypes<T[], { merge: false }>());
      return { rows, netCost: attempt.netCost, bulk: attempt.bulk };
    } catch (error) {
      if ((error as { code?: string }).code !== "42703" || index === attempts.length - 1) throw error;
    }
  }
  throw new Error("unreachable");
}
