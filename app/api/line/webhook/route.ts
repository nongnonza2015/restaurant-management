import { boxes, categorySlugs, menuConfirmed, zones } from "@/app/shop/catalog";
import { CONCEPT, OCCASIONS, SETS } from "@/app/shop/sets";
import { isValidSignature, type LineContext, readSiteUrl, replyFor } from "@/lib/line-oa";
import { lineShop } from "@/lib/line-shop-info";
import { DELIVERY_FEE, FREE_DELIVERY_BOXES } from "@/lib/shop-cart";

// LINE calls this address without a login, so the signature is the only proof
// of who is calling. It never touches Supabase and never logs customer data.
export async function POST(request: Request) {
  const secret = process.env.LINE_CHANNEL_SECRET?.trim();
  const token = process.env.LINE_CHANNEL_ACCESS_TOKEN?.trim();
  const siteUrl = readSiteUrl(process.env.SHOP_SITE_URL);
  if (!secret || !token || !siteUrl) return new Response("LINE OA is not configured", { status: 503 });

  const body = await request.text();
  if (!isValidSignature(body, secret, request.headers.get("x-line-signature"))) {
    return new Response("Invalid signature", { status: 401 });
  }

  let events: unknown;
  try {
    events = (JSON.parse(body) as { events?: unknown } | null)?.events;
  } catch {
    return new Response("Invalid body", { status: 400 });
  }

  // The same menu (boxes only: extras are added on the website), sets and delivery rules as /shop.
  const context: LineContext = {
    shop: lineShop, menu: boxes, menuConfirmed, zones, deliveryFee: DELIVERY_FEE, freeDeliveryBoxes: FREE_DELIVERY_BOXES,
    categorySlugs, sets: SETS, occasions: OCCASIONS, concept: CONCEPT, siteUrl,
  };
  const replies = (Array.isArray(events) ? events : []).flatMap((event) => replyFor(event, context) ?? []);

  await Promise.all(replies.map(async (reply) => {
    try {
      const response = await fetch("https://api.line.me/v2/bot/message/reply", {
        method: "POST",
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
        body: JSON.stringify(reply),
        signal: AbortSignal.timeout(8000),
      });
      if (!response.ok) console.error("LINE reply failed", response.status);
    } catch {
      console.error("LINE reply failed: no response");
    }
  }));

  // A reply token works once, so having LINE send the events again cannot help.
  return new Response("OK");
}
