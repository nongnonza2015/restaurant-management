"use client";

import { useEffect, useMemo, useState } from "react";
import { useRouter } from "next/navigation";
import { DatabaseBackup, Download, ShieldCheck } from "lucide-react";
import { createClient } from "@/lib/supabase/client";
import { readAll } from "@/lib/read-all";
import { SHOP_NAME_EN } from "@/lib/brand";

// Shop data available for selective recovery, in roughly dependency order.
const TABLES: { name: string; label: string; order?: string[]; ownerOnly?: boolean }[] = [
  { name: "ingredient_categories", label: "หมวดวัตถุดิบ" },
  { name: "ingredients", label: "วัตถุดิบ" },
  { name: "ingredient_unit_conversions", label: "การแปลงหน่วย", order: ["ingredient_id", "unit_code"] },
  { name: "ingredient_nutrition", label: "โภชนาการ" },
  { name: "suppliers", label: "ผู้จำหน่าย" },
  { name: "warehouses", label: "คลัง" },
  { name: "menu_recipes", label: "สูตรอาหาร" },
  { name: "menu_recipe_items", label: "วัตถุดิบในสูตร" },
  { name: "menu_recipe_components", label: "สูตรย่อยในสูตร", order: ["recipe_id", "child_recipe_id"] },
  { name: "purchase_orders", label: "ใบสั่งซื้อ" },
  { name: "purchase_order_items", label: "รายการในใบสั่งซื้อ" },
  { name: "stock_receipts", label: "ใบรับสินค้า" },
  { name: "stock_receipt_items", label: "รายการรับสินค้า" },
  { name: "inventory_lots", label: "ล็อตในคลัง" },
  { name: "inventory_balances", label: "ยอดคงเหลือแยกตามคลัง", order: ["warehouse_id", "ingredient_id"] },
  { name: "stock_issue_requests", label: "คำขอเบิกสต็อก" },
  { name: "stock_movements", label: "ความเคลื่อนไหวสต็อก" },
  { name: "stock_count_requests", label: "การนับสต็อก", order: ["request_id", "lot_id"] },
  { name: "production_batches", label: "การผลิต" },
  { name: "production_batch_items", label: "วัตถุดิบที่ใช้ผลิต" },
  { name: "price_compare_folders", label: "แฟ้มเปรียบเทียบราคา" },
  { name: "price_quotes", label: "ราคาที่จด" },
  { name: "sales_channel_settings", label: "GP ของแอป", order: ["channel"] },
  { name: "channel_menu_prices", label: "ราคาเมนูในแอป", order: ["channel", "recipe_id"] },
  { name: "menu_price_promotions", label: "ราคาโปรโมชันตามช่วงวันที่" },
  { name: "daily_sales_summaries", label: "ยอดขายรายวัน" },
  { name: "daily_sales_items", label: "เมนูที่ขายรายวัน", order: ["summary_id", "recipe_id"] },
  { name: "expenses", label: "รายจ่าย" },
  { name: "true_cost_items", label: "รายการต้นทุนแท้จริง" },
  { name: "true_cost_settings", label: "ตั้งค่าต้นทุนแท้จริง", order: ["organization_id"] },
  { name: "promotions", label: "โปรโมชัน" },
  { name: "channel_ratings", label: "คะแนนรีวิวแอป" },
  { name: "payout_batches", label: "ยอดโอนจากแอป" },
  { name: "accounting_locks", label: "การปิดงวดบัญชี", order: ["organization_id"] },
  { name: "audit_log", label: "ประวัติการแก้ไข (เจ้าของร้านเท่านั้น)", ownerOnly: true },
];

type Result = { name: string; label: string; rows: number; error?: string };

const bangkokStamp = new Intl.DateTimeFormat("sv-SE", {
  timeZone: "Asia/Bangkok", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit",
});
const number = new Intl.NumberFormat("th-TH");

export default function BackupPage() {
  const router = useRouter();
  const supabase = useMemo(() => createClient(), []);
  const [organizationId, setOrganizationId] = useState("");
  const [allowedRole, setAllowedRole] = useState<"owner" | "manager" | false | null>(null);
  const [working, setWorking] = useState(false);
  const [progress, setProgress] = useState("");
  const [results, setResults] = useState<Result[]>([]);
  const [error, setError] = useState("");

  useEffect(() => {
    let cancelled = false;
    (async () => {
      const { data: { user } } = await supabase.auth.getUser();
      if (cancelled) return;
      if (!user) { router.replace("/auth/login"); return; }
      const { data: member } = await supabase.from("organization_members")
        .select("organization_id, role").eq("user_id", user.id).limit(1).maybeSingle();
      if (cancelled) return;
      if (member?.role === "owner" || member?.role === "manager") {
        setAllowedRole(member.role);
        setOrganizationId(member.organization_id as string);
      } else {
        setAllowedRole(false);
      }
    })();
    return () => { cancelled = true; };
  }, [supabase, router]);

  async function handleDownload() {
    if (!organizationId || !allowedRole || working) return;
    setWorking(true); setError(""); setResults([]);
    const data: Record<string, unknown[]> = {};
    const done: Result[] = [];
    for (const table of TABLES) {
      if (table.ownerOnly && allowedRole !== "owner") {
        done.push({ ...table, rows: 0, error: "ต้องใช้บัญชีเจ้าของร้าน" });
        continue;
      }
      setProgress(`กำลังอ่าน ${table.label}…`);
      try {
        // Page in unique key order within the organization.
        const rows = await readAll<Record<string, unknown>>((from, to) => {
          let query = supabase.from(table.name)
            .select("*", { count: "exact" }).eq("organization_id", organizationId);
          for (const column of table.order ?? ["id"]) query = query.order(column);
          return query.range(from, to);
        });
        data[table.name] = rows;
        done.push({ ...table, rows: rows.length });
      } catch (e) {
        // A table the account cannot read (or that does not exist yet) is reported, not fatal.
        done.push({ ...table, rows: 0, error: e instanceof Error ? e.message : String(e) });
      }
    }
    if (done.every((r) => r.error)) {
      setError("อ่านข้อมูลไม่ได้เลย กรุณาลองใหม่หรือเข้าสู่ระบบอีกครั้ง");
      setProgress("");
      setWorking(false);
      return;
    }
    const stamp = bangkokStamp.format(new Date()).replace(" ", "_").replace(":", "");
    const file = {
      format: "lablarr-backup",
      version: 1,
      created_at: new Date().toISOString(),
      organization_id: organizationId,
      tables: data,
      unavailable_tables: done.filter((r) => r.error).map((r) => r.name),
    };
    const blob = new Blob([JSON.stringify(file)], { type: "application/json" });
    const link = document.createElement("a");
    link.href = URL.createObjectURL(blob);
    link.download = `${SHOP_NAME_EN}-backup-${stamp}.json`;
    link.click();
    URL.revokeObjectURL(link.href);
    setResults(done);
    setProgress("");
    setWorking(false);
  }

  const totalRows = results.reduce((sum, r) => sum + r.rows, 0);
  const failed = results.filter((r) => r.error);

  return (
    <main className="lablarr-workspace min-h-screen p-4 md:p-8">
      <div className="mx-auto max-w-4xl space-y-6">
        <header className="lablarr-hero rounded-3xl p-6 md:p-8">
          <div className="flex items-start gap-3 sm:gap-4">
            <span className="grid size-10 shrink-0 place-items-center rounded-xl border border-white/20 bg-white/10 sm:size-12">
              <DatabaseBackup className="size-5 sm:size-6" aria-hidden="true" />
            </span>
            <div>
              <h1 className="text-2xl font-bold tracking-tight sm:text-3xl">สำรองข้อมูล</h1>
              <p className="mt-2 max-w-lg text-sm leading-relaxed text-emerald-50">
                ดาวน์โหลดข้อมูลของร้านตามสิทธิ์ที่อ่านได้ เพื่อใช้กู้ข้อมูลบางรายการหากลบผิด
              </p>
            </div>
          </div>
        </header>

        {allowedRole === false ? (
          <p className="rounded-lg bg-amber-50 p-4 text-sm text-amber-800">หน้านี้เปิดให้เจ้าของร้านและผู้จัดการ</p>
        ) : allowedRole === null ? (
          <p role="status" className="text-sm text-slate-600">กำลังโหลด…</p>
        ) : (
          <>
            <section className="lablarr-panel space-y-4 rounded-2xl p-5">
              <h2 className="text-lg font-bold text-emerald-950">ดาวน์โหลดไฟล์สำรองตอนนี้</h2>
              <p className="text-sm leading-relaxed text-slate-700">
                ไฟล์ <code>.json</code> รวมวัตถุดิบ สูตร ยอดคงเหลือ ประวัติการเบิกและการผลิต ใบสั่งซื้อ ยอดขาย รายจ่าย และแฟ้มราคา
                หากต้องกู้ทั้งระบบ ให้ใช้ไฟล์สำรองฐานข้อมูลจากงานสำรองอัตโนมัติ
              </p>
              <div className="flex flex-wrap items-center gap-3">
                <button type="button" onClick={handleDownload} disabled={working || !organizationId}
                  className="inline-flex min-h-11 items-center gap-2 rounded-xl bg-emerald-800 px-4 text-sm font-semibold text-white hover:bg-emerald-900 disabled:opacity-50">
                  <Download className="size-4" aria-hidden="true" /> {working ? "กำลังเตรียมไฟล์…" : "ดาวน์โหลดไฟล์สำรอง"}
                </button>
                {progress && <p role="status" className="text-sm text-slate-600">{progress}</p>}
              </div>
              {error && <p role="alert" className="rounded-lg bg-red-50 p-3 text-sm text-red-700">{error}</p>}
              {results.length > 0 && !error && (
                <div className="space-y-2">
                  <p role="status" className={`rounded-lg p-3 text-sm ${failed.length ? "bg-amber-50 text-amber-900" : "bg-emerald-50 text-emerald-900"}`}>
                    {failed.length ? "ดาวน์โหลดข้อมูลบางส่วนแล้ว" : "ดาวน์โหลดแล้ว"} รวม {number.format(totalRows)} รายการ จาก {results.length - failed.length} ตาราง
                  </p>
                  {failed.length > 0 && (
                    <p className="text-xs text-amber-800">
                      อ่านไม่ได้ {failed.length} ตาราง: {failed.map((r) => r.label).join(", ")} (อาจยังไม่ได้ใช้งาน หรือบัญชีนี้ไม่มีสิทธิ์อ่าน)
                    </p>
                  )}
                  <details className="text-sm text-slate-700">
                    <summary className="cursor-pointer font-medium text-emerald-900">ดูจำนวนรายการแต่ละตาราง</summary>
                    <ul className="mt-2 grid gap-x-6 gap-y-1 sm:grid-cols-2">
                      {results.map((r) => (
                        <li key={r.name} className="flex justify-between gap-2 border-b border-[#edf1e9] py-1">
                          <span>{r.label}</span>
                          <span className="tabular-nums text-slate-600">{r.error ? "—" : number.format(r.rows)}</span>
                        </li>
                      ))}
                    </ul>
                  </details>
                </div>
              )}
            </section>

            <section className="lablarr-panel space-y-3 rounded-2xl p-5 text-sm leading-relaxed text-slate-700">
              <h2 className="flex items-center gap-2 text-lg font-bold text-emerald-950">
                <ShieldCheck className="size-5 text-emerald-700" aria-hidden="true" /> ระบบป้องกันข้อมูลที่มีอยู่
              </h2>
              <ul className="list-disc space-y-1 pl-5">
                <li>แต่ละร้านเห็นเฉพาะข้อมูลของตัวเอง และแต่ละตำแหน่งแก้ได้เฉพาะส่วนที่เกี่ยวข้อง (ตั้งไว้ในฐานข้อมูล)</li>
                <li>การลบยอดขาย รายจ่าย แฟ้มราคา มีกล่องให้ยืนยันก่อนทุกครั้ง</li>
                <li>ยอดขายเก็บต้นทุนและ GP ณ วันที่ขาย แก้สูตรทีหลังก็ไม่ทำให้ตัวเลขเก่าเปลี่ยน</li>
                <li>สำรองอัตโนมัติทุกคืน (ถ้าตั้งค่าแล้ว ดูคู่มือหัวข้อ &quot;สำรองข้อมูล&quot;) ไฟล์เข้ารหัส เก็บย้อนหลัง 30 วัน</li>
              </ul>
              <p className="rounded-lg bg-[#f7f8f0] p-3 text-xs text-slate-600">
                ถ้าต้องการกู้ข้อมูลกลับ ให้ส่งไฟล์สำรองให้ผู้ดูแลระบบ ห้ามแก้ไฟล์เอง
                ไฟล์นี้มีข้อมูลของร้าน ควรเก็บไว้ในที่ที่คนนอกเปิดไม่ได้
              </p>
            </section>
          </>
        )}
      </div>
    </main>
  );
}
