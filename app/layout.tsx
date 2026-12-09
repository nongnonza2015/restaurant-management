import type { Metadata } from "next";
import { Geist, Noto_Sans_Thai_Looped } from "next/font/google";
import { ThemeProvider } from "next-themes";
import { AppShell } from "@/components/app-shell";
import "./globals.css";

const defaultUrl = process.env.VERCEL_URL
  ? `https://${process.env.VERCEL_URL}`
  : "http://localhost:3000";

export const metadata: Metadata = {
  metadataBase: new URL(defaultUrl),
  title: "ลับแล lablarr · ระบบจัดการร้าน",
  description: "ร้านอาหารคลีนลับแล: จัดการวัตถุดิบ สต็อก ต้นทุน สูตรอาหาร และเปรียบเทียบราคา",
};

const geistSans = Geist({
  variable: "--font-geist-sans",
  display: "swap",
  subsets: ["latin"],
});
const thaiSans = Noto_Sans_Thai_Looped({
  variable: "--font-noto-thai",
  display: "swap",
  subsets: ["thai"],
  weight: ["400", "500", "600", "700"],
});

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html lang="th" suppressHydrationWarning>
      <body className={`${geistSans.variable} ${thaiSans.variable} antialiased`}>
        <ThemeProvider
          attribute="class"
          defaultTheme="light"
          forcedTheme="light"
          enableSystem={false}
          disableTransitionOnChange
        >
          <AppShell>{children}</AppShell>
        </ThemeProvider>
      </body>
    </html>
  );
}
