import Link from "next/link";
import { ArrowUpRight, ClipboardList, FolderSearch, PackageOpen } from "lucide-react";
import { redirect } from "next/navigation";
import { Suspense, type ReactNode } from "react";
import { createClient } from "@/lib/supabase/server";
import { hasEnvVars } from "@/lib/utils";
import { readAll } from "@/lib/read-all";

const EXPIRY_DAYS = 7;
const STOCK_QUANTITY_SCALE = 1_000;
const quantity = new Intl.NumberFormat("th-TH", { maximumFractionDigits: 3 });
const bangkokDate = new Intl.DateTimeFormat("sv-SE", { timeZone: "Asia/Bangkok" });
const thaiDate = new Intl.DateTimeFormat("th-TH", {
  dateStyle: "medium",
  timeZone: "Asia/Bangkok",
});


async function readAlerts(supabase: Awaited<ReturnType<typeof createClient>>, organizationId: string) {
  const today = bangkokDate.format(new Date());
  const cutoff = new Date(`${today}T00:00:00Z`);
  cutoff.setUTCDate(cutoff.getUTCDate() + EXPIRY_DAYS);
  const lastExpiryDate = cutoff.toISOString().slice(0, 10);

  const [ingredients, lots, warehouses] = await Promise.all([
    readAll((from, to) =>
      supabase.from("ingredients")
        .select("id, name, base_unit_code, min_stock_qty, is_active", { count: "exact" })
        .eq("organization_id", organizationId)
        .order("id").range(from, to),
    ),
    readAll((from, to) =>
      supabase.from("inventory_lots")
        .select("id, ingredient_id, warehouse_id, lot_code, expiry_date, remaining_qty_base", { count: "exact" })
        .eq("organization_id", organizationId)
        .gt("remaining_qty_base", 0)
        .gte("expiry_date", today)
        .order("id").range(from, to),
    ),
    readAll((from, to) =>
      supabase.from("warehouses")
        .select("id, name, is_active", { count: "exact" })
        .eq("organization_id", organizationId)
        .order("id").range(from, to),
    ),
  ]);

  const ingredientsById = new Map(ingredients.map((item) => [item.id, item]));
  const warehousesById = new Map(warehouses.map((warehouse) => [warehouse.id, warehouse]));
  const usableByIngredient = new Map<string, number>();
  const expiring = lots.flatMap((lot) => {
    const remaining = Number(lot.remaining_qty_base);
    const warehouse = warehousesById.get(lot.warehouse_id);
    if (warehouse?.is_active) {
      // Sum the three-decimal lot quantities as integers to compare the threshold accurately.
      const current = usableByIngredient.get(lot.ingredient_id) ?? 0;
      usableByIngredient.set(lot.ingredient_id, current + Math.round(remaining * STOCK_QUANTITY_SCALE));
    }
    const ingredient = ingredientsById.get(lot.ingredient_id);
    return ingredient && lot.expiry_date <= lastExpiryDate
      ? [{ ...lot, ingredient, remaining, warehouse }]
      : [];
  }).sort((a, b) => a.expiry_date.localeCompare(b.expiry_date) || a.lot_code.localeCompare(b.lot_code));
  const lowStock = ingredients.flatMap((item) => {
    const minimum = Number(item.min_stock_qty);
    const usable = (usableByIngredient.get(item.id) ?? 0) / STOCK_QUANTITY_SCALE;
    return item.is_active && minimum > 0 && usable <= minimum
      ? [{ ...item, minimum, usable }]
      : [];
  }).sort((a, b) => a.usable / a.minimum - b.usable / b.minimum || a.name.localeCompare(b.name, "th"));

  return { lowStock, expiring };
}

function AlertSection({ title, description, count, empty, children }: {
  title: string;
  description: string;
  count: number;
  empty: string;
  children: ReactNode;
}) {
  return (
    <section className="rounded-xl border border-slate-200 bg-white p-5 shadow-sm">
      <div className="flex items-start justify-between gap-3">
        <div>
          <h2 className="text-lg font-semibold text-slate-900">{title}</h2>
          <p className="mt-1 text-sm text-slate-600">{description}</p>
        </div>
        <span className={"shrink-0 rounded-full px-3 py-1 text-sm font-medium " +
          (count ? "bg-amber-100 text-amber-900" : "bg-slate-100 text-slate-700")}>
          {quantity.format(count)}
        </span>
      </div>
      {count > 0 ? (
        <ul className="mt-4 divide-y divide-slate-100">{children}</ul>
      ) : (
        <p className="mt-4 rounded-lg bg-slate-50 p-4 text-sm text-slate-600">{empty}</p>
      )}
    </section>
  );
}

async function DashboardAlerts() {
  if (!hasEnvVars) {
    return <p role="alert">กรุณาตั้งค่าการเชื่อมต่อ Supabase ในไฟล์ .env.local</p>;
  }

  const supabase = await createClient();
  const { data: auth } = await supabase.auth.getClaims();
  if (!auth?.claims.sub) redirect("/auth/login");

  const { data: membership, error } = await supabase.from("organization_members")
    .select("organization_id").eq("user_id", auth.claims.sub).limit(1).maybeSingle();
  if (error) return <p role="alert" className="text-red-700">โหลดข้อมูลร้านอาหารไม่สำเร็จ กรุณาลองใหม่</p>;
  if (!membership) return <p>ไม่พบข้อมูลร้านอาหารสำหรับบัญชีนี้</p>;

  let alerts: Awaited<ReturnType<typeof readAlerts>>;
  try {
    alerts = await readAlerts(supabase, membership.organization_id);
  } catch {
    return <p role="alert" className="text-red-700">โหลดรายการแจ้งเตือนสต็อกไม่สำเร็จ กรุณาลองใหม่</p>;
  }

  return (
    <div className="grid items-start gap-5 xl:grid-cols-2">
      <AlertSection
        title="วัตถุดิบใกล้หมด"
        description="ยอดที่ยังใช้ได้รวมจากคลังที่เปิดใช้งาน ต่ำกว่าหรือเท่ากับขั้นต่ำที่ตั้งไว้"
        count={alerts.lowStock.length}
        empty="ไม่มีวัตถุดิบที่ถึงระดับขั้นต่ำ"
      >
        {alerts.lowStock.map((item) => (
          <li key={item.id} className="py-3">
            <p className="font-medium text-slate-900">{item.name}</p>
            <p className="text-sm text-slate-600">
              คงเหลือ {quantity.format(item.usable)} / ขั้นต่ำ {quantity.format(item.minimum)} {item.base_unit_code}
            </p>
          </li>
        ))}
      </AlertSection>
      <AlertSection
        title="ล็อตใกล้หมดอายุ"
        description={`ล็อตที่ยังมีของเหลือและหมดอายุตั้งแต่วันนี้ถึง ${EXPIRY_DAYS} วันข้างหน้า`}
        count={alerts.expiring.length}
        empty="ไม่มีล็อตใกล้หมดอายุในช่วงนี้"
      >
        {alerts.expiring.map((lot) => (
          <li key={lot.id} className="py-3">
            <p className="font-medium text-slate-900">{lot.ingredient.name}</p>
            <p className="text-sm text-slate-600">
              ล็อต {lot.lot_code} · เหลือ {quantity.format(lot.remaining)} {lot.ingredient.base_unit_code}
            </p>
            {lot.warehouse && <p className="text-sm text-slate-600">{lot.warehouse.name}</p>}
            <p className="text-sm text-amber-900">
              หมดอายุ {thaiDate.format(new Date(`${lot.expiry_date}T00:00:00Z`))}
            </p>
          </li>
        ))}
      </AlertSection>
    </div>
  );
}

export default function DashboardPage() {
  return (
    <main className="lablarr-workspace min-h-screen p-4 md:p-8">
      <div className="mx-auto max-w-7xl space-y-6">
        <header className="lablarr-hero rounded-3xl p-6 md:p-10">
          <h1 className="text-3xl font-bold md:text-4xl">ภาพรวมร้านลับแล</h1>
          <p className="mt-2 text-sm leading-relaxed text-emerald-50 md:text-base">ดูของที่ต้องเติม ล็อตที่ควรใช้ก่อน และราคาวัตถุดิบจากหลายแหล่ง</p>
        </header>
        <nav aria-label="ทางลัดจัดการร้าน" className="grid gap-3 sm:grid-cols-3">
          {[
            { href: "/inventory", label: "สต็อกคงเหลือ", icon: PackageOpen },
            { href: "/recipes", label: "สูตรและต้นทุนเมนู", icon: ClipboardList },
            { href: "/price-compare", label: "แฟ้มเปรียบเทียบราคา", icon: FolderSearch },
          ].map(({ href, label, icon: Icon }) => (
            <Link key={href} href={href} className="lablarr-panel group flex items-center gap-3 rounded-2xl p-4 text-sm font-semibold text-emerald-950 hover:border-emerald-500">
              <Icon className="h-5 w-5" aria-hidden="true" />
              {label}
              <ArrowUpRight className="ml-auto h-4 w-4 text-emerald-700 transition-transform motion-safe:group-hover:-translate-y-0.5" aria-hidden="true" />
            </Link>
          ))}
        </nav>
        <Suspense fallback={<p role="status" className="text-sm text-slate-600">กำลังโหลดรายการแจ้งเตือน…</p>}>
          <DashboardAlerts />
        </Suspense>
      </div>
    </main>
  );
}
