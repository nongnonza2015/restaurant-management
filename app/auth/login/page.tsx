import { LoginForm } from "@/components/login-form";
import { SHOP_NAME, SHOP_NAME_EN } from "@/lib/brand";

export default function Page() {
  return (
    <main className="lablarr-workspace grid min-h-svh place-items-center px-4 py-8 md:p-10">
      <div className="grid w-full max-w-4xl gap-4 md:grid-cols-[1.12fr_1fr]">
        <header className="lablarr-hero flex flex-col justify-end rounded-3xl p-7 md:min-h-[29rem] md:p-10">
          <p className="text-4xl font-bold tracking-tight md:text-6xl">{SHOP_NAME}</p>
          <p className="mt-1 text-lg font-medium tracking-[0.14em] text-emerald-50">{SHOP_NAME_EN}</p>
          <p className="mt-5 max-w-[17rem] text-sm leading-relaxed text-emerald-50 md:text-base">ระบบจัดการร้านอาหารคลีน สำหรับทีมงานลับแล</p>
        </header>
        <LoginForm className="justify-center" />
      </div>
    </main>
  );
}
