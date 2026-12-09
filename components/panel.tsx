import type { LucideIcon } from "lucide-react";
import type { ReactNode } from "react";

/** Titled card with an icon tile: the building block of the insight / report pages. Server-safe. */
export function Panel({ icon: Icon, title, description, children }: {
  icon: LucideIcon; title: string; description: string; children: ReactNode;
}) {
  return (
    <section className="lablarr-panel space-y-4 rounded-2xl p-4 sm:p-5">
      <div className="flex items-start gap-3">
        <span className="grid size-10 shrink-0 place-items-center rounded-xl bg-[#e8f2e6] text-emerald-800">
          <Icon className="size-5" aria-hidden="true" />
        </span>
        <div>
          <h2 className="text-lg font-bold text-emerald-950 sm:text-xl">{title}</h2>
          <p className="mt-0.5 text-sm text-slate-600">{description}</p>
        </div>
      </div>
      {children}
    </section>
  );
}

/** Quiet placeholder inside a Panel when there is nothing to show yet. */
export function Empty({ children }: { children: ReactNode }) {
  return <p className="rounded-xl bg-[#f7f8f0] p-4 text-sm text-slate-600">{children}</p>;
}
