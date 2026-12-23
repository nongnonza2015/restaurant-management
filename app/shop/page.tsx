import type { Metadata } from "next";
import { Noto_Sans_Thai } from "next/font/google";
import { SHOP_NAME } from "@/lib/brand";
import { lineShop } from "@/lib/line-shop-info";
import { DELIVERY_TERMS } from "@/lib/shop-cart";
import { menuConfirmed, zones } from "./catalog";
import { CONCEPT } from "./sets";
import Storefront from "./storefront";

const thai = Noto_Sans_Thai({ subsets: ["thai", "latin"], display: "swap" });
const account = process.env.SHOP_LINE_OA_ID?.trim() ?? "";
const lineId = /^@[\w.-]+$/.test(account) ? account : null;
const origin = process.env.SHOP_SITE_URL?.trim() ?? "";
const site = URL.canParse(origin) && new URL(origin).protocol === "https:" ? new URL(origin).origin : null;
const shopUrl = site && `${site}/shop`;
const title = `${SHOP_NAME} | ${CONCEPT.name} ข้าวกล่องส่งถึงออฟฟิศ ย่านเกษตร`;
const description = `${CONCEPT.promise} ข้าวกล่องรสไทยที่อยากกินทุกวัน บอกแคลอรีและโปรตีนทุกเมนู มีเซตตามเป้าหมาย `
  + `สั่งให้ตัวเอง ทีม หรือผู้ใหญ่ที่บ้าน ส่งย่าน${zones.join(" ")} ${DELIVERY_TERMS}`;
const images = [{ url: "/lablarr/shop/hero.webp", alt: "ข้าวไรซ์เบอร์รี่อกไก่ย่างและผัก" }];

export const metadata: Metadata = {
  ...(site && { metadataBase: new URL(site), alternates: { canonical: "/shop" } }),
  title,
  description,
  openGraph: { title, description, images, locale: "th_TH" },
  twitter: { card: "summary_large_image", title, description, images },
  manifest: null,
  robots: menuConfirmed ? undefined : { index: false, follow: false },
};

// What search engines may show about the shop: the same confirmed facts as the page, nothing more. Opening hours are
// left out until the days the shop is closed are known.
const business = {
  "@context": "https://schema.org",
  "@type": "Restaurant",
  name: SHOP_NAME,
  description: CONCEPT.promise,
  servesCuisine: "อาหารไทย",
  ...(lineShop.phone && { telephone: lineShop.phone }),
  ...(lineShop.address && { address: lineShop.address }),
  ...(lineShop.mapUrl && { hasMap: lineShop.mapUrl }),
  ...(shopUrl && { url: shopUrl, menu: `${shopUrl}#menu`, image: `${site}${images[0].url}` }),
};

export default function ShopPage() {
  const { phone, mapUrl, address, hours, promotion, apps } = lineShop;
  return (
    <div className={thai.className}>
      <script type="application/ld+json"
        dangerouslySetInnerHTML={{ __html: JSON.stringify(business).replace(/</g, "\\u003c") }} />
      <Storefront lineId={lineId} shopUrl={shopUrl} contact={{ phone, mapUrl, address, hours, promotion, apps }} />
    </div>
  );
}
