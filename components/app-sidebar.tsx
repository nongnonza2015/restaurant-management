"use client";

import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import {
  Apple,
  ArrowLeftRight,
  Banknote,
  Bike,
  Boxes,
  Calculator,
  ChartColumn,
  ChefHat,
  ClipboardList,
  DatabaseBackup,
  FolderSearch,
  History,
  Landmark,
  LayoutDashboard,
  Lightbulb,
  Megaphone,
  Leaf,
  PieChart,
  LogOut,
  Menu,
  Package,
  PackagePlus,
  Percent,
  Receipt,
  Ruler,
  ShieldCheck,
  ShoppingCart,
  Soup,
  Truck,
  UtensilsCrossed,
  X,
} from "lucide-react";
import type { LucideIcon } from "lucide-react";
import { isSignedOut } from "@/lib/auth-messages";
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
const OWNER: Role[] = ["owner"];

const NAV: NavGroup[] = [
  {
    title: "ภาพรวม",
    items: [
      { href: "/dashboard", label: "หน้าหลัก", icon: LayoutDashboard, roles: ALL },
      { href: "/reports", label: "รายงาน", icon: ChartColumn, roles: MANAGEMENT },
      { href: "/cost-analysis", label: "วิเคราะห์ต้นทุน (กราฟ)", icon: PieChart, roles: MANAGEMENT },
      { href: "/menu-insights", label: "วิเคราะห์เมนู / เตรียมของ", icon: Lightbulb, roles: MANAGEMENT },
    ],
  },
  {
    title: "การเงิน",
    items: [
      { href: "/finance", label: "บัญชีและสถิติ", icon: Landmark, roles: MANAGEMENT },
      { href: "/sales", label: "บันทึกยอดขายรายวัน", icon: Bike, roles: MANAGEMENT },
      { href: "/payouts", label: "ยอดโอนจากแอป", icon: Banknote, roles: MANAGEMENT },
      { href: "/expenses", label: "รายจ่ายของร้าน", icon: Receipt, roles: MANAGEMENT },
      { href: "/true-cost", label: "ต้นทุนแท้จริงต่อกล่อง", icon: Calculator, roles: MANAGEMENT },
      { href: "/sales-channels", label: "ตั้งค่า GP / ราคาในแอป", icon: Percent, roles: MANAGEMENT },
      { href: "/marketing", label: "โปรโมชันและรีวิว", icon: Megaphone, roles: MANAGEMENT },
    ],
  },
  {
    title: "ครัว",
    items: [
      { href: "/prep-plan", label: "แผนเตรียมของ", icon: ClipboardList, roles: ALL },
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
      { href: "/menu-set", label: "ชุดเมนูพร้อมใช้", icon: Soup, roles: MANAGEMENT },
      { href: "/nutrition", label: "ข้อมูลโภชนาการ", icon: Apple, roles: ALL },
      { href: "/backup", label: "สำรองข้อมูล", icon: DatabaseBackup, roles: MANAGEMENT },
      { href: "/audit", label: "ประวัติการแก้ไข", icon: History, roles: OWNER },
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
    pathname === "/shop" ||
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
  const [role, setRole] = useState<Role | null>(null);
  const [email, setEmail] = useState("");
  // The drawer is open for exactly the page it was opened on, so navigating
  // closes it without an effect that resets state.
  const [openedOn, setOpenedOn] = useState<string | null>(null);
  const open = openedOn === pathname;
  const setOpen = (next: boolean) => setOpenedOn(next ? pathname : null);

  useEffect(() => {
    let cancelled = false;

    // Created in the effect (browser only) so the root layout can be
    // prerendered at build time without Supabase env vars.
    const supabase = createClient();

    async function loadRole() {
      const {
        data: { user },
        error,
      } = await supabase.auth.getUser();

      if (cancelled) return;
      if (!user) {
        // Signed out from another computer (new password, second step linked). The proxy may not notice until the
        // token runs out, and every page would say that this account has no shop.
        if (isSignedOut(error)) window.location.replace("/auth/login");
        return;
      }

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

  const drawer = useRef<HTMLDialogElement>(null);

  // Keep the modal and scroll lock in sync with the drawer and viewport changes.
  useEffect(() => {
    const dialog = drawer.current;
    if (!dialog || !open) return;
    const desktop = window.matchMedia("(min-width: 1024px)");
    // The open button only exists below lg, so a desktop match means there is nothing to show.
    if (desktop.matches) return;
    const closeOnDesktop = (event: MediaQueryListEvent) => {
      if (event.matches) setOpenedOn(null);
    };
    desktop.addEventListener("change", closeOnDesktop);
    const overflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    dialog.showModal();
    return () => {
      desktop.removeEventListener("change", closeOnDesktop);
      document.body.style.overflow = overflow;
      if (dialog.open) dialog.close();
    };
  }, [open]);

  async function signOut() {
    const { auth } = createClient();
    const { error } = await auth.signOut();
    // Without a connection the library keeps the session: this computer must be signed out all the same.
    if (error) await auth.signOut({ scope: "local" });
    // A full page load, so that nothing of this account stays in memory for the next person.
    window.location.replace("/auth/login");
  }

  const groups = NAV.map((group) => ({
    ...group,
    items: group.items.filter((item) => role ? item.roles.includes(role) : item.roles === ALL),
  })).filter((group) => group.items.length > 0);

  const content = (
    <div className="lablarr-sidebar flex h-full flex-col bg-[#fffefa]">
      <div className="flex items-center justify-between border-b border-[#e8ede4] px-4 py-5">
        <Link href="/dashboard" className="flex min-w-0 items-center gap-3 rounded-lg">
          <span className="grid size-10 shrink-0 place-items-center rounded-xl bg-[#174b35] text-[#faf5e7]">
            <Leaf className="size-5" aria-hidden="true" />
          </span>
          <span className="min-w-0 leading-tight">
            <span className="block text-xl font-bold text-emerald-950">{SHOP_NAME}</span>
            <span className="mt-0.5 block text-xs font-medium tracking-wider text-slate-600">{SHOP_NAME_EN}</span>
          </span>
        </Link>

        <button
          type="button"
          onClick={() => setOpen(false)}
          className="grid size-11 place-items-center rounded-xl text-emerald-950 hover:bg-[#e8f2e6] lg:hidden"
          aria-label="ปิดเมนู"
        >
          <X className="h-5 w-5" />
        </button>
      </div>

      <nav aria-label="เมนูจัดการร้าน" className="flex-1 space-y-5 overflow-y-auto px-3 py-4">
        {groups.map((group) => (
          <div key={group.title}>
            <p className="mb-1.5 px-3 text-xs font-semibold text-slate-600">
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
                        "flex min-h-10 items-center gap-3 rounded-xl px-3 py-2 text-sm transition-colors " +
                        (active
                          ? "bg-[#e4efdf] font-bold text-[#16462f]"
                          : "font-medium text-slate-700 hover:bg-[#f0f4eb] hover:text-emerald-950")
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

      <div className="border-t border-[#e8ede4] bg-[#f7f8f0] p-4">
        {email && (
          <p className="truncate text-sm font-medium text-slate-800" title={email}>
            {email}
          </p>
        )}

        {role && (
          <p className="mt-0.5 text-xs text-slate-500">{ROLE_LABELS[role] ?? role}</p>
        )}

        <Link
          href="/security"
          aria-current={pathname === "/security" ? "page" : undefined}
          className="mt-2 flex min-h-10 items-center gap-2 rounded-lg text-sm font-medium text-emerald-900 hover:underline"
        >
          <ShieldCheck className="h-4 w-4 shrink-0" aria-hidden="true" />
          รหัสชั้นที่สอง
        </Link>

        <button
          type="button"
          onClick={signOut}
          className="mt-1 flex w-full items-center justify-center gap-2 rounded-lg border border-slate-200 px-3 py-2 text-sm font-medium text-slate-600 hover:bg-slate-50"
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
      <div className="lablarr-sidebar sticky top-0 z-30 flex items-center gap-3 border-b border-[#dce5d5] bg-[#fffefa] px-4 py-2 lg:hidden">
        <button
          type="button"
          onClick={() => setOpen(true)}
          className="grid size-11 place-items-center rounded-xl bg-[#edf4e9] text-emerald-950 hover:bg-[#e4efdf]"
          aria-label="เปิดเมนู"
          aria-expanded={open}
          aria-controls="lablarr-mobile-menu"
        >
          <Menu className="h-5 w-5" />
        </button>
        <Link href="/dashboard" className="rounded-lg text-base font-bold text-emerald-950">{SHOP_NAME} <span className="ml-1 text-xs font-medium tracking-wider text-slate-600">{SHOP_NAME_EN}</span></Link>
      </div>

      {/* Mobile drawer */}
      <dialog
        ref={drawer}
        id="lablarr-mobile-menu"
        aria-label="เมนูจัดการร้าน"
        onCancel={() => setOpen(false)}
        onClick={(event) => { if (event.target === event.currentTarget) setOpen(false); }}
        className="fixed inset-y-0 left-0 right-auto m-0 h-dvh max-h-none w-72 max-w-[85vw] rounded-r-2xl p-0 shadow-xl backdrop:bg-[#11271e]/60 lg:hidden"
      >
        {open && content}
      </dialog>

      {/* Desktop sidebar */}
      <aside className="sticky top-0 hidden h-dvh w-64 shrink-0 border-r border-[#dce5d5] bg-[#fffefa] lg:block">
        {content}
      </aside>
    </>
  );
}
