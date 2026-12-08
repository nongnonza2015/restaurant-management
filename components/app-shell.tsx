import { Suspense } from "react";
import { AppSidebar } from "@/components/app-sidebar";

// The sidebar reads the URL (usePathname), which Next.js 16 with Cache
// Components only allows inside <Suspense>. The page content itself is not
// wrapped, so pages prerender as before. AppSidebar hides itself on pages
// that keep their own layout (home, /auth, /protected).
export function AppShell({ children }: { children: React.ReactNode }) {
  return (
    <div className="min-h-screen lg:flex">
      <Suspense fallback={null}>
        <AppSidebar />
      </Suspense>
      <div className="min-w-0 flex-1">{children}</div>
    </div>
  );
}
