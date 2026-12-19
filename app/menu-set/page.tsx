import { Suspense } from "react";
import { redirect } from "next/navigation";
import { Soup } from "lucide-react";
import { LoadingPanel } from "@/components/skeleton";
import { APP_CHANNELS, isMissingFeature } from "@/lib/finance";
import { PACKAGING_GROUP } from "@/lib/menu-set";
import { EXTRAS, STARTER_MENU } from "@/lib/starter-menu";
import { createClient } from "@/lib/supabase/server";
import { hasEnvVars } from "@/lib/utils";
import { MenuSetPlanner } from "./menu-set-planner";

/** LINE MAN, Grab and ShopeeFood in 2026: 30% + 7% VAT. Used until the shop has saved its own rates. */
const USUAL_GP = 32.1;

// The shop's own ingredient category for each group of the set, found by a word in its name. None is ever created.
const CATEGORY_WORDS: Record<string, string[]> = {
  "ข้าว": ["ข้าว", "ธัญพืช", "ของแห้ง"],
  "เนื้อสัตว์": ["เนื้อ", "โปรตีน"],
  "ผัก": ["ผัก"],
  "เครื่องปรุง": ["เครื่องปรุง", "ซอส"],
  [PACKAGING_GROUP]: ["บรรจุ", "แพ็ก", "แพ็ค", "กล่อง"],
};

// The recipes are read here, on the server, so that they are only ever sent to a signed-in owner or manager.
async function MenuSetContent() {
  if (!hasEnvVars) return <p role="alert">กรุณาตั้งค่าการเชื่อมต่อ Supabase ในไฟล์ .env.local</p>;
  const supabase = await createClient();
  const { data: auth } = await supabase.auth.getClaims();
  if (!auth?.claims.sub) redirect("/auth/login");

  const { data: membership, error } = await supabase.from("organization_members")
    .select("organization_id, role").eq("user_id", auth.claims.sub).limit(1).maybeSingle();
  if (error) return <p role="alert" className="text-red-700">โหลดข้อมูลร้านไม่สำเร็จ กรุณาลองใหม่</p>;
  if (membership?.role !== "owner" && membership?.role !== "manager") {
    return <p className="rounded-lg bg-amber-50 p-4 text-sm text-amber-800">หน้านี้เปิดให้เจ้าของร้านและผู้จัดการ</p>;
  }
  const organizationId = membership.organization_id as string;

  const [ingredients, recipes, categories, channels, installed] = await Promise.all([
    supabase.from("ingredients").select("id, name, base_unit_code").eq("organization_id", organizationId).order("name"),
    supabase.from("menu_recipes").select("id, name, recipe_code, yield_unit_code").eq("organization_id", organizationId),
    supabase.from("ingredient_categories").select("id, name").eq("organization_id", organizationId).eq("is_active", true).order("name"),
    supabase.from("sales_channel_settings").select("channel, gp_percent").eq("organization_id", organizationId),
    supabase.from("true_cost_items").select("id").eq("organization_id", organizationId).limit(1),
  ]);
  if (ingredients.error || recipes.error || categories.error) {
    return <p role="alert" className="text-red-700">โหลดวัตถุดิบและสูตรของร้านไม่สำเร็จ กรุณาลองใหม่</p>;
  }

  const rates = ((channels.data ?? []) as { channel: string; gp_percent: number }[])
    .filter((row) => (APP_CHANNELS as readonly string[]).includes(row.channel)).map((row) => Number(row.gp_percent));
  const categoryIds = Object.fromEntries(Object.entries(CATEGORY_WORDS).map(([group, words]) =>
    [group, categories.data.find((row) => words.some((word) => row.name.includes(word)))?.id as string | undefined]));

  return (
    <MenuSetPlanner set={STARTER_MENU} extras={EXTRAS} organizationId={organizationId}
      ingredients={ingredients.data} recipes={recipes.data} categoryIds={categoryIds}
      gpPercent={rates.length > 0 ? Math.max(...rates) : USUAL_GP} needsSql={isMissingFeature(installed.error)} />
  );
}

export default function MenuSetPage() {
  return (
    <main className="lablarr-workspace min-h-screen p-4 md:p-8">
      <div className="mx-auto max-w-7xl space-y-6">
        <header className="lablarr-hero rounded-3xl p-6 md:p-8">
          <div className="flex items-start gap-3 sm:gap-4">
            <span className="grid size-10 shrink-0 place-items-center rounded-xl border border-white/20 bg-white/10 sm:size-12">
              <Soup className="size-5 sm:size-6" aria-hidden="true" />
            </span>
            <div>
              <h1 className="text-2xl font-bold tracking-tight sm:text-3xl">ชุดเมนู everyday healthy</h1>
              <p className="mt-2 max-w-2xl text-sm leading-relaxed text-emerald-50">
                อาหารไทยที่อยากกินทุกวัน แต่เปลี่ยนวัตถุดิบให้ดีขึ้น น้ำมันรำข้าว ผักโครงการหลวง เครื่องปรุงคีโต
                ทุกเมนูใช้ของชุดเดียวกัน ซื้อน้อยอย่าง เตรียมครั้งเดียว ของเหลือทิ้งน้อย
              </p>
            </div>
          </div>
        </header>
        <Suspense fallback={<LoadingPanel label="กำลังโหลดชุดเมนู…" rows={6} />}>
          <MenuSetContent />
        </Suspense>
      </div>
    </main>
  );
}
