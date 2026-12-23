import { Suspense } from "react";
import { redirect } from "next/navigation";
import { ClipboardList } from "lucide-react";
import { PrepPlanPanel } from "@/components/prep-plan-panel";
import { readPrepPlan } from "@/lib/prep-plan";
import { LoadingPanel } from "@/components/skeleton";
import { createClient } from "@/lib/supabase/server";
import { hasEnvVars } from "@/lib/utils";

const bangkokDate = new Intl.DateTimeFormat("sv-SE", { timeZone: "Asia/Bangkok" });

async function PrepPlanContent() {
  if (!hasEnvVars) return <p role="alert">กรุณาตั้งค่าการเชื่อมต่อ Supabase ในไฟล์ .env.local</p>;
  const supabase = await createClient();
  const { data: auth } = await supabase.auth.getClaims();
  if (!auth?.claims.sub) redirect("/auth/login");

  const { data: membership, error } = await supabase.from("organization_members")
    .select("organization_id, role").eq("user_id", auth.claims.sub).limit(1).maybeSingle();
  if (error) return <p role="alert" className="text-red-700">โหลดข้อมูลร้านไม่สำเร็จ กรุณาลองใหม่</p>;
  if (!membership) return <p className="rounded-lg bg-amber-50 p-4 text-sm text-amber-800">บัญชีนี้ยังไม่ได้ผูกกับร้าน</p>;

  const today = bangkokDate.format(new Date());
  const result = await readPrepPlan(supabase, membership.organization_id as string, today, membership.role as string);
  return <PrepPlanPanel result={result} role={membership.role as string} />;
}

export default function PrepPlanPage() {
  return (
    <main className="lablarr-workspace min-h-screen p-4 md:p-8">
      <div className="mx-auto max-w-7xl space-y-6">
        <header className="lablarr-hero rounded-3xl p-6 md:p-8">
          <div className="flex items-start gap-3 sm:gap-4">
            <span className="grid size-10 shrink-0 place-items-center rounded-xl border border-white/20 bg-white/10 sm:size-12">
              <ClipboardList className="size-5 sm:size-6" aria-hidden="true" />
            </span>
            <div>
              <h1 className="text-2xl font-bold tracking-tight sm:text-3xl">แผนเตรียมของพรุ่งนี้</h1>
              <p className="mt-2 max-w-xl text-sm leading-relaxed text-emerald-50">
                พรุ่งนี้ควรทำกี่จาน ต้องใช้วัตถุดิบเท่าไร และของอะไรต้องซื้อเพิ่ม — เปิดดูได้ทุกตำแหน่ง ไม่แสดงราคาหรือกำไร
              </p>
            </div>
          </div>
        </header>
        <Suspense fallback={<LoadingPanel label="กำลังคำนวณแผน…" rows={4} />}>
          <PrepPlanContent />
        </Suspense>
      </div>
    </main>
  );
}
