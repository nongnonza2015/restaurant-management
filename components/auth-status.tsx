import Link from "next/link";
import { ArrowLeft, CircleAlert, MailCheck } from "lucide-react";
import type { ReactNode } from "react";

export function AuthStatus({ title, children, error = false }: {
  title: string;
  children: ReactNode;
  error?: boolean;
}) {
  const Icon = error ? CircleAlert : MailCheck;
  return (
    <section className="space-y-4">
      <span className={`inline-grid size-12 place-items-center rounded-2xl ${error ? "bg-amber-100 text-amber-900" : "bg-emerald-100 text-emerald-900"}`}>
        <Icon className="size-6" aria-hidden="true" />
      </span>
      <h1 className="text-2xl font-bold leading-tight tracking-tight text-emerald-950 sm:text-3xl">{title}</h1>
      <div className="space-y-3 text-sm leading-relaxed text-slate-600">{children}</div>
      <Link href="/auth/login" className="inline-flex min-h-11 items-center gap-2 rounded-xl bg-emerald-800 px-4 text-sm font-semibold text-white hover:bg-emerald-900">
        <ArrowLeft className="size-4" aria-hidden="true" />
        กลับไปเข้าสู่ระบบ
      </Link>
    </section>
  );
}
