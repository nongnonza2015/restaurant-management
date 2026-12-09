import type { LucideIcon } from "lucide-react";
import type { ReactNode } from "react";

/**
 * Centered message card for full-page states (not found, unexpected error).
 * Presentational only, so it can be used from both server and client files.
 */
export function PageStatus({
  icon: Icon,
  tone = "neutral",
  title,
  children,
  actions,
}: {
  icon: LucideIcon;
  tone?: "neutral" | "warning";
  title: string;
  children: ReactNode;
  actions: ReactNode;
}) {
  return (
    <main className="lablarr-workspace grid min-h-[70vh] place-items-center px-4 py-10">
      <section className="lablarr-panel w-full max-w-md rounded-3xl p-6 text-center sm:p-8">
        <span
          className={`mx-auto grid size-14 place-items-center rounded-2xl ${
            tone === "warning" ? "bg-[#f9eed8] text-amber-900" : "bg-[#e8f2e6] text-emerald-800"
          }`}
        >
          <Icon className="size-7" aria-hidden="true" />
        </span>
        <h1 className="mt-4 text-2xl font-bold text-emerald-950">{title}</h1>
        <div className="mt-2 space-y-2 text-sm leading-relaxed text-slate-600">{children}</div>
        <div className="mt-6 flex flex-wrap justify-center gap-3">{actions}</div>
      </section>
    </main>
  );
}

export const primaryActionClass =
  "inline-flex min-h-11 items-center justify-center gap-2 rounded-xl bg-emerald-800 px-4 text-sm font-semibold text-white transition-colors hover:bg-emerald-900";

export const secondaryActionClass =
  "inline-flex min-h-11 items-center justify-center gap-2 rounded-xl border border-[#dce5d5] bg-[#fffefa] px-4 text-sm font-semibold text-emerald-950 transition-colors hover:bg-[#e8f2e6]";
