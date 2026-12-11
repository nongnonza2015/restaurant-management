import type { SupabaseClient } from "@supabase/supabase-js";
import { isMissingFeature, type SalesChannel } from "@/lib/finance";
import { readAll } from "@/lib/read-all";

type ActivePricePromotion = { channel: SalesChannel; recipe_id: string; price: number };

export async function readActivePricePromotions(
  supabase: SupabaseClient,
  organizationId: string,
  saleDate: string,
  channel?: SalesChannel,
): Promise<ActivePricePromotion[]> {
  try {
    return await readAll<ActivePricePromotion>((from, to) => {
      const query = supabase.from("menu_price_promotions")
        .select("channel, recipe_id, price", { count: "exact" })
        .eq("organization_id", organizationId).lte("start_date", saleDate).gte("end_date", saleDate);
      if (channel) query.eq("channel", channel);
      return query.order("channel").order("recipe_id").range(from, to);
    });
  } catch (error) {
    if (isMissingFeature(error as { code?: string })) return [];
    throw error;
  }
}
