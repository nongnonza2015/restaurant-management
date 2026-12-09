import type { MetadataRoute } from "next";
import { SHOP_NAME, SHOP_NAME_EN } from "@/lib/brand";

// Lets staff add the app to a phone's home screen and open it full-screen.
export default function manifest(): MetadataRoute.Manifest {
  return {
    name: `${SHOP_NAME} ${SHOP_NAME_EN} · ระบบจัดการร้าน`,
    short_name: SHOP_NAME,
    description: "จัดการวัตถุดิบ สต็อก ต้นทุน ยอดขาย และกำไรของร้านลับแล",
    lang: "th",
    start_url: "/dashboard",
    scope: "/",
    display: "standalone",
    background_color: "#f6f7ee",
    theme_color: "#174b35",
    icons: [
      { src: "/icon-192.png", sizes: "192x192", type: "image/png" },
      { src: "/icon-512.png", sizes: "512x512", type: "image/png" },
      { src: "/icon-maskable-512.png", sizes: "512x512", type: "image/png", purpose: "maskable" },
    ],
  };
}
