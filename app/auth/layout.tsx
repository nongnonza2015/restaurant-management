import Image from "next/image";
import { Leaf } from "lucide-react";
import type { ReactNode } from "react";
import { SHOP_NAME, SHOP_NAME_EN } from "@/lib/brand";

export default function AuthLayout({ children }: { children: ReactNode }) {
  return (
    <main className="lablarr-workspace lablarr-auth grid min-h-svh place-items-center px-4 py-5 sm:p-8 lg:p-10">
      <div className="lablarr-auth-shell grid w-full max-w-5xl overflow-hidden rounded-3xl lg:grid-cols-[1.1fr_1fr]">
        <header className="lablarr-auth-brand relative isolate flex min-h-44 items-end overflow-hidden p-6 text-[#fffdf3] sm:min-h-52 sm:p-8 lg:min-h-[35rem] lg:p-10">
          <Image
            src="/lablarr/clean-food-hero.webp"
            alt=""
            fill
            sizes="(min-width: 1024px) 540px, 100vw"
            className="object-cover"
          />
          <div className="relative">
            <span className="mb-3 inline-grid size-9 place-items-center rounded-xl border border-white/30 bg-white/10 lg:mb-5 lg:size-11">
              <Leaf className="size-5" aria-hidden="true" />
            </span>
            <p className="text-3xl font-bold tracking-tight sm:text-4xl lg:text-6xl">{SHOP_NAME}</p>
            <p className="mt-1 text-sm font-medium tracking-[0.14em] text-emerald-50 lg:text-lg">{SHOP_NAME_EN}</p>
            <p className="mt-3 hidden text-sm text-emerald-50 sm:block lg:mt-5 lg:text-base">ระบบจัดการร้านอาหารคลีน</p>
          </div>
        </header>
        <div className="lablarr-auth-content flex min-w-0 items-center px-5 py-7 sm:p-9 xl:p-12">
          {children}
        </div>
      </div>
    </main>
  );
}
