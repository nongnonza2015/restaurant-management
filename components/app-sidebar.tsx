"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import {
  Apple,
  ArrowLeftRight,
  Bike,
  Boxes,
  ChartColumn,
  ChefHat,
  FolderSearch,
  Landmark,
  LayoutDashboard,
  PieChart,
  LogOut,
  Menu,
  Package,
  PackagePlus,
  Percent,
  Receipt,
  Ruler,
  ShoppingCart,
  Truck,
  UtensilsCrossed,
  X,
} from "lucide-react";
import type { LucideIcon } from "lucide-react";
import { createClient } from "@/lib/supabase/client";
import { hasEnvVars } from "@/lib/utils";
import { SHOP_NAME, SHOP_NAME_EN } from "@/lib/brand";

// Must match organization_members.role in the database.
export type Role = "owner" | "manager" | "purchasing" | "kitchen";

type NavItem = {
  href: string;
  label: string;
  icon: LucideIcon;
  roles: Role[];
};

type NavGroup = {
  title: string;
  items: NavItem[];
};

const ALL: Role[] = ["owner", "manager", "purchasing", "kitchen"];
const BUYING: Role[] = ["owner", "manager", "purchasing"];
const KITCHEN: Role[] = ["owner", "manager", "kitchen"];
const MANAGEMENT: Role[] = ["owner", "manager"];

const NAV: NavGroup[] = [
  {
    title: "ภาพรวม",
    items: [
      { href: "/dashboard", label: "หน้าหลัก", icon: LayoutDashboard, roles: ALL },
      { href: "/reports", label: "รายงาน", icon: ChartColumn, roles: MANAGEMENT },
      { href: "/cost-analysis", label: "วิเคราะห์ต้นทุน (กราฟ)", icon: PieChart, roles: MANAGEMENT },
    ],
  },
  {
    title: "การเงิน",
    items: [
      { href: "/finance", label: "บัญชีและสถิติ", icon: Landmark, roles: MANAGEMENT },
      { href: "/sales", label: "บันทึกยอดขายรายวัน", icon: Bike, roles: MANAGEMENT },
      { href: "/expenses", label: "รายจ่ายของร้าน", icon: Receipt, roles: MANAGEMENT },
      { href: "/sales-channels", label: "ตั้งค่า GP / ราคาในแอป", icon: Percent, roles: MANAGEMENT },
    ],
  },
  {
    title: "ครัว",
    items: [
      { href: "/production", label: "บันทึกการผลิต", icon: UtensilsCrossed, roles: KITCHEN },
    ],
  },
  {
    title: "คลังสินค้า",
    items: [
      { href: "/inventory", label: "สต็อกคงเหลือ", icon: Boxes, roles: ALL },
      { href: "/stock-receiving", label: "รับสินค้าเข้าคลัง", icon: PackagePlus, roles: BUYING },
      { href: "/stock-movements", label: "เบิก / เคลื่อนไหวสต็อก", icon: ArrowLeftRight, roles: KITCHEN },
    ],
  },
  {
    title: "จัดซื้อ",
    items: [
      { href: "/purchase-orders", label: "ใบสั่งซื้อ (PO)", icon: ShoppingCart, roles: BUYING },
      { href: "/suppliers", label: "ผู้จำหน่าย", icon: Truck, roles: BUYING },
      { href: "/price-compare", label: "แฟ้มเปรียบเทียบราคา", icon: FolderSearch, roles: ALL },
    ],
  },
  {
    title: "ข้อมูลหลัก",
    items: [
      { href: "/ingredients", label: "วัตถุดิบ", icon: Package, roles: ALL },
      { href: "/unit-conversions", label: "การแปลงหน่วย", icon: Ruler, roles: BUYING },
      { href: "/recipes", label: "สูตรอาหาร", icon: ChefHat, roles: ALL },
      { href: "/nutrition", label: "ข้อมูลโภชนาการ", icon: Apple, roles: ALL },
    ],
  },
];

const ROLE_LABELS: Record<Role, string> = {
  owner: "เจ้าของร้าน",
  manager: "ผู้จัดการ",
  purchasing: "ฝ่ายจัดซื้อ",
  kitchen: "ครัว",
};

function isActive(pathname: string, href: string) {
  return pathname === href || pathname.startsWith(href + "/");
}

// Pages that keep their own full-screen layout (no sidebar).
const NO_SIDEBAR_PREFIXES = ["/auth", "/protected"];

function hidesSidebar(pathname: string) {
  return (
    pathname === "/" ||
    NO_SIDEBAR_PREFIXES.some((prefix) => isActive(pathname, prefix))
  );
}

export function AppSidebar() {
  const pathname = usePathname();

  if (!hasEnvVars || hidesSidebar(pathname)) {
    return null;
  }

  return <Sidebar pathname={pathname} />;
}

function Sidebar({ pathname }: { pathname: string }) {
  const router = useRouter();
  const [role, setRole] = useState<Role | null>(null);
  const [email, setEmail] = useState("");
  const [open, setOpen] = useState(false);

  useEffect(() => {
    let cancelled = false;

    // Created in the effect (browser only) so the root layout can be
    // prerendered at build time without Supabase env vars.
    const supabase = createClient();

    async function loadRole() {
      const {
        data: { user },
      } = await supabase.auth.getUser();

      if (cancelled || !user) return;

      setEmail(user.email ?? "");

      const { data } = await supabase
        .from("organization_members")
        .select("role")
        .eq("user_id", user.id)
        .limit(1)
        .maybeSingle();

      if (!cancelled && data?.role) {
        setRole(data.role as Role);
      }
    }

    loadRole();

    return () => {
      cancelled = true;
    };
  }, []);

  // Close the mobile drawer whenever the page changes.
  useEffect(() => {
    setOpen(false);
  }, [pathname]);

  async function signOut() {
    await createClient().auth.signOut();
    router.replace("/auth/login");
  }

  const groups = NAV.map((group) => ({
    ...group,
    items: group.items.filter((item) => role ? item.roles.includes(role) : item.roles === ALL),
  })).filter((group) => group.items.length > 0);

  const content = (
    <div className="flex h-full flex-col">
      <div className="flex items-center justify-between border-b border-slate-200 px-5 py-4">
        <Link href="/dashboard" className="leading-tight">
          <span className="block text-lg font-bold text-emerald-800">{SHOP_NAME}</span>
          <span className="block text-xs font-medium tracking-wide text-slate-500">{SHOP_NAME_EN} · ระบบจัดการร้าน</span>
        </Link>

        <button
          type="button"
          onClick={() => setOpen(false)}
          className="rounded-md p-1.5 text-slate-500 hover:bg-slate-100 lg:hidden"
          aria-label="ปิดเมนู"
        >
          <X className="h-5 w-5" />
        </button>
      </div>

      <nav className="flex-1 space-y-6 overflow-y-auto px-3 py-5">
        {groups.map((group) => (
          <div key={group.title}>
            <p className="mb-2 px-3 text-xs font-semibold uppercase tracking-wide text-slate-400">
              {group.title}
            </p>

            <ul className="space-y-1">
              {group.items.map((item) => {
                const active = isActive(pathname, item.href);
                const Icon = item.icon;

                return (
                  <li key={item.href}>
                    <Link
                      href={item.href}
                      aria-current={active ? "page" : undefined}
                      className={
                        "flex items-center gap-3 rounded-lg px-3 py-2.5 text-sm font-medium transition " +
                        (active
                          ? "bg-blue-50 text-blue-700"
                          : "text-slate-600 hover:bg-slate-100 hover:text-slate-900")
                      }
                    >
                      <Icon className="h-4 w-4 shrink-0" />
                      {item.label}
                    </Link>
                  </li>
                );
              })}
            </ul>
          </div>
        ))}
      </nav>

      <div className="border-t border-slate-200 p-4">
        {email && (
          <p className="truncate text-sm font-medium text-slate-800" title={email}>
            {email}
          </p>
        )}

        {role && (
          <p className="mt-0.5 text-xs text-slate-500">{ROLE_LABELS[role] ?? role}</p>
        )}

        <button
          type="button"
          onClick={signOut}
          className="mt-3 flex w-full items-center justify-center gap-2 rounded-lg border border-slate-200 px-3 py-2 text-sm font-medium text-slate-600 hover:bg-slate-50"
        >
          <LogOut className="h-4 w-4" />
          ออกจากระบบ
        </button>
      </div>
    </div>
  );

  return (
    <>
      {/* Mobile top bar */}
      <div className="sticky top-0 z-30 flex items-center gap-3 border-b border-slate-200 bg-white px-4 py-3 lg:hidden">
        <button
          type="button"
          onClick={() => setOpen(true)}
          className="rounded-md p-1.5 text-slate-600 hover:bg-slate-100"
          aria-label="เปิดเมนู"
        >
          <Menu className="h-5 w-5" />
        </button>
        <span className="text-sm font-semibold text-emerald-800">{SHOP_NAME} <span className="font-normal text-slate-500">{SHOP_NAME_EN}</span></span>
      </div>

      {/* Mobile drawer */}
      {open && (
        <div className="fixed inset-0 z-40 lg:hidden">
          <div
            className="absolute inset-0 bg-slate-900/40"
            onClick={() => setOpen(false)}
            aria-hidden="true"
          />
          <aside className="absolute inset-y-0 left-0 w-72 max-w-[85%] bg-[#fffefa] shadow-xl">
            {content}
          </aside>
        </div>
      )}

      {/* Desktop sidebar */}
      <aside className="sticky top-0 hidden h-screen w-64 shrink-0 border-r border-[#dce5d5] bg-[#fffefa] lg:block">
        {content}
      </aside>
    </>
  );
}
