import type { Metadata } from "next";
import { Noto_Sans_Thai } from "next/font/google";
import { SHOP_NAME } from "@/lib/brand";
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

export default function ShopPage() {
  return (
    <div className={thai.className}>
      <Storefront lineId={lineId} shopUrl={shopUrl} />
    </div>
  );
}
