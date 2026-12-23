import { Suspense } from "react";
import Link from "next/link";
import { redirect } from "next/navigation";
import { ArrowRight, History } from "lucide-react";
import { Empty } from "@/components/panel";
import { AUDIT_ACTIONS, AUDIT_TABLES, auditRecipeId, describeActor, formatAuditLabel, summarizeChanges, type AuditRow } from "@/lib/audit";
import { isMissingFeature } from "@/lib/finance";
import { formatThaiDateTime } from "@/lib/format";
import { LoadingPanel } from "@/components/skeleton";
import { createClient } from "@/lib/supabase/server";
import { hasEnvVars } from "@/lib/utils";

type SearchParams = Promise<Record<string, string | string[] | undefined>>;

const PAGE_SIZE = 40;
const ACTION_STYLE: Record<string, string> = {
  INSERT: "bg-emerald-100 text-emerald-900",
  UPDATE: "bg-amber-100 text-amber-900",
  DELETE: "bg-red-100 text-red-800",
};

const first = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v);

async function AuditContent({ searchParams }: { searchParams: SearchParams }) {
  if (!hasEnvVars) return <p role="alert">กรุณาตั้งค่าการเชื่อมต่อ Supabase ในไฟล์ .env.local</p>;
  const supabase = await createClient();
  const { data: auth } = await supabase.auth.getClaims();
  if (!auth?.claims.sub) redirect("/auth/login");

  const { data: membership, error } = await supabase.from("organization_members")
    .select("organization_id, role").eq("user_id", auth.claims.sub).limit(1).maybeSingle();
  if (error) return <p role="alert" className="text-red-700">โหลดข้อมูลร้านไม่สำเร็จ กรุณาลองใหม่</p>;
  if (membership?.role !== "owner") {
    return <p className="rounded-lg bg-amber-50 p-4 text-sm text-amber-800">ประวัติการแก้ไขเปิดให้เจ้าของร้านเท่านั้น</p>;
  }

  const params = await searchParams;
  const table = first(params.table);
  const tableFilter = table && table in AUDIT_TABLES ? table : null;
  const page = Math.max(1, Math.min(10_000, Math.floor(Number(first(params.page))) || 1));
  const from = (page - 1) * PAGE_SIZE;

  let query = supabase.from("audit_log")
    .select("id, at, user_id, table_name, action, label, row_key, old_data, new_data", { count: "exact" })
    .eq("organization_id", membership.organization_id);
  if (tableFilter) query = query.eq("table_name", tableFilter);
  const { data, count, error: readError } = await query
    .order("at", { ascending: false }).order("id", { ascending: false }).range(from, from + PAGE_SIZE - 1);

  if (readError) {
    return (
      <p role="alert" className="rounded-lg bg-amber-50 p-4 text-sm text-amber-800">
        {isMissingFeature(readError)
          ? "ยังไม่มีประวัติการแก้ไข กรุณารันไฟล์ 202612090014_audit_log_and_period_close.sql ใน Supabase (SQL Editor) ก่อน"
          : "โหลดประวัติการแก้ไขไม่สำเร็จ กรุณาลองใหม่"}
      </p>
    );
  }

  const rows = (data ?? []) as AuditRow[];
  // Price changes store the menu's id only. Names are extra: without them the list still works.
  const promotionIds = rows.filter((row) => row.table_name === "menu_price_promotions" && row.row_key && !auditRecipeId(row)).map((row) => row.row_key as string);
  const promotions = promotionIds.length === 0 ? [] : (await supabase.from("menu_price_promotions").select("id, recipe_id")
    .eq("organization_id", membership.organization_id).in("id", [...new Set(promotionIds)])).data ?? [];
  const promotionMenus = new Map(promotions.map((row) => [row.id as string, row.recipe_id as string]));
  const recipeIds = [...new Set(rows.flatMap((row) => auditRecipeId(row, promotionMenus) ?? []))];
  const recipes = recipeIds.length === 0 ? [] : (await supabase.from("menu_recipes").select("id, name")
    .eq("organization_id", membership.organization_id).in("id", recipeIds)).data ?? [];
  const menuNames = new Map(recipes.map((row) => [row.id as string, row.name as string]));
  const total = count ?? rows.length;
  const pages = Math.max(1, Math.ceil(total / PAGE_SIZE));
  const link = (nextPage: number) => ({
    pathname: "/audit",
    query: { ...(tableFilter ? { table: tableFilter } : {}), ...(nextPage > 1 ? { page: String(nextPage) } : {}) },
  });

  return (
    <>
      <nav aria-label="กรองตามประเภท" className="lablarr-panel flex flex-wrap gap-2 rounded-2xl p-4">
        {[["", "ทั้งหมด"], ...Object.entries(AUDIT_TABLES)].map(([value, label]) => {
          const active = (tableFilter ?? "") === value;
          return (
            <Link key={value || "all"} prefetch={false} aria-current={active ? "true" : undefined}
              href={value ? { pathname: "/audit", query: { table: value } } : { pathname: "/audit" }}
              className={`rounded-full border px-3 py-1 text-sm ${active
                ? "border-emerald-300 bg-emerald-50 font-medium text-emerald-800"
                : "border-slate-200 text-slate-700 hover:bg-slate-50"}`}>
              {label}
            </Link>
          );
        })}
      </nav>

      {rows.length === 0 ? (
        <Empty>ยังไม่มีรายการ — เมื่อมีการบันทึกหรือแก้ไขยอดขาย รายจ่าย GP หรือยอดโอน ระบบจะจดไว้ที่นี่โดยอัตโนมัติ</Empty>
      ) : (
        <ol className="space-y-3">
          {rows.map((row) => {
            const changes = summarizeChanges(row);
            const recipeId = auditRecipeId(row, promotionMenus);
            return (
              <li key={row.id} className="lablarr-panel rounded-2xl p-4">
                <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
                  <span className={`rounded-full px-2.5 py-0.5 text-xs font-semibold ${ACTION_STYLE[row.action] ?? "bg-slate-100 text-slate-700"}`}>
                    {AUDIT_ACTIONS[row.action] ?? row.action}
                  </span>
                  <span className="font-semibold text-slate-900">{AUDIT_TABLES[row.table_name] ?? row.table_name}</span>
                  {row.label && <span className="text-sm text-slate-600">{formatAuditLabel(row.label)}</span>}
                  {recipeId && <span className="text-sm font-medium text-slate-800">{menuNames.get(recipeId) ?? "เมนูที่ถูกลบแล้ว"}</span>}
                  <span className="ml-auto text-xs text-slate-500">
                    {formatThaiDateTime(row.at)} · {describeActor(row.user_id, auth.claims.sub as string)}
                  </span>
                </div>
                {changes.length > 0 && (
                  <ul className="mt-2 space-y-1 text-sm">
                    {changes.map((c) => (
                      <li key={c.column} className="flex flex-wrap items-center gap-x-2 text-slate-700">
                        <span className="text-slate-500">{c.column}:</span>
                        {c.from !== null && <span className="text-slate-500 line-through decoration-slate-300">{c.from}</span>}
                        {c.from !== null && c.to !== null && <ArrowRight className="size-3.5 text-slate-400" aria-label="เป็น" />}
                        {c.to !== null && <span className="font-medium text-slate-900">{c.to}</span>}
                      </li>
                    ))}
                  </ul>
                )}
              </li>
            );
          })}
        </ol>
      )}

      {pages > 1 && (
        <nav aria-label="หน้าประวัติ" className="flex items-center justify-between text-sm">
          {page > 1 ? <Link prefetch={false} href={link(page - 1)} className="font-semibold text-emerald-800 underline">← ใหม่กว่า</Link> : <span />}
          <span className="text-slate-600">หน้า {page} จาก {pages} · ทั้งหมด {total} รายการ</span>
          {page < pages ? <Link prefetch={false} href={link(page + 1)} className="font-semibold text-emerald-800 underline">เก่ากว่า →</Link> : <span />}
        </nav>
      )}
    </>
  );
}

export default function AuditPage({ searchParams }: { searchParams: SearchParams }) {
  return (
    <main className="lablarr-workspace min-h-screen p-4 md:p-8">
      <div className="mx-auto max-w-4xl space-y-6">
        <header className="lablarr-hero rounded-3xl p-6 md:p-8">
          <div className="flex items-start gap-3 sm:gap-4">
            <span className="grid size-10 shrink-0 place-items-center rounded-xl border border-white/20 bg-white/10 sm:size-12">
              <History className="size-5 sm:size-6" aria-hidden="true" />
            </span>
            <div>
              <h1 className="text-2xl font-bold tracking-tight sm:text-3xl">ประวัติการแก้ไข</h1>
              <p className="mt-2 max-w-xl text-sm leading-relaxed text-emerald-50">
                ใครแก้ยอดขาย รายจ่าย GP หรือยอดโอน เมื่อไหร่ และค่าเดิมคืออะไร — ระบบจดให้อัตโนมัติ ลบหรือแก้ย้อนหลังไม่ได้ · เห็นเฉพาะเจ้าของร้าน
              </p>
            </div>
          </div>
        </header>
        <Suspense fallback={<LoadingPanel label="กำลังโหลดประวัติ…" rows={4} />}>
          <AuditContent searchParams={searchParams} />
        </Suspense>
      </div>
    </main>
  );
}
