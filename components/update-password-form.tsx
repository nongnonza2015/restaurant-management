"use client";

import { cn } from "@/lib/utils";
import { createClient } from "@/lib/supabase/client";
import { authMessage, isOffline, resetLinkProblem, type LinkProblem } from "@/lib/auth-messages";
import { readAccount } from "@/lib/second-step";
import { AuthStatus } from "@/components/auth-status";
import { LostPhoneHelp, SecondStepForm } from "@/components/second-step-form";
import { Button } from "@/components/ui/button";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";

type Refusal = LinkProblem | "signed-out" | "offline";
type Account = { id: string; email: string };
type Step =
  | { name: "checking" }
  | { name: "refused"; why: Refusal }
  | { name: "code"; account: Account; factorIds: string[] }
  | { name: "ready"; account: Account };

const REFUSED: Record<Refusal, { title: string; text: string }> = {
  expired: { title: "ลิงก์นี้หมดอายุแล้ว", text: "ลิงก์ตั้งรหัสผ่านใช้ได้ครั้งเดียวและมีเวลาจำกัด ขอลิงก์ใหม่แล้วเปิดจากอีเมลฉบับล่าสุด" },
  "other-browser": { title: "เปิดลิงก์นี้ที่นี่ไม่ได้", text: "ลิงก์ต้องเปิดในเครื่องและเบราว์เซอร์เดียวกับที่กดขอ และใช้ได้ครั้งเดียว ขอลิงก์ใหม่จากเครื่องนี้ แล้วเปิดอีเมลในเครื่องนี้" },
  "signed-out": { title: "ต้องเปิดหน้านี้จากลิงก์ในอีเมล", text: "กรอกอีเมลในหน้าลืมรหัสผ่าน แล้วเปิดลิงก์ที่ได้รับในเครื่องนี้" },
  offline: { title: "เชื่อมต่อไม่ได้", text: "ตรวจอินเทอร์เน็ตแล้วเปิดหน้านี้ใหม่อีกครั้ง" },
};

/** Whose password this page would change. A link that was not accepted must never fall back to the account that happens to be signed in. */
async function readStep(): Promise<Step> {
  const { auth } = createClient();
  await auth.initialize(); // uses the link in the address first
  const problem = resetLinkProblem(window.location.href);
  if (problem) return { name: "refused", why: problem };
  const { account, error } = await readAccount(auth);
  if (!account) return { name: "refused", why: isOffline(error) ? "offline" : "signed-out" };
  // The link in the e-mail counts as the password only: an account with a linked app has to give its code as well.
  return account.needsCode ? { name: "code", account, factorIds: account.apps.map(({ id }) => id) } : { name: "ready", account };
}

export function UpdatePasswordForm({
  className,
  ...props
}: React.ComponentPropsWithoutRef<"div">) {
  const [step, setStep] = useState<Step>({ name: "checking" });
  const [password, setPassword] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [isLoading, setIsLoading] = useState(false);
  const router = useRouter();

  useEffect(() => {
    let cancelled = false;
    readStep()
      .catch((): Step => ({ name: "refused", why: "offline" }))
      .then((next) => { if (!cancelled) setStep(next); });
    return () => { cancelled = true; };
  }, []);

  const handleUpdatePassword = async (
    e: React.SubmitEvent<HTMLFormElement>,
  ) => {
    e.preventDefault();
    if (step.name !== "ready") return;
    const supabase = createClient();
    setIsLoading(true);
    setError(null);

    try {
      // Another tab may have signed in as someone else since this page was opened.
      const { data: { session } } = await supabase.auth.getSession();
      if (session?.user.id !== step.account.id) {
        setStep(await readStep());
        setError("บัญชีที่เข้าสู่ระบบในเครื่องนี้เปลี่ยนไป กรุณาตรวจอีเมลด้านบนก่อนบันทึก");
        return;
      }
      const { error } = await supabase.auth.updateUser({ password });
      if (error) throw error;
      router.push("/dashboard");
    } catch (error: unknown) {
      setError(authMessage(error, "บันทึกรหัสผ่านไม่สำเร็จ กรุณาลองใหม่"));
    } finally {
      setIsLoading(false);
    }
  };

  const readAgain = async () => setStep(await readStep());

  if (step.name === "refused") {
    const { title, text } = REFUSED[step.why];
    return (
      <AuthStatus title={title} error>
        <p>{text}</p>
        {step.why !== "offline" && (
          <p><Link href="/auth/forgot-password" className="font-semibold text-emerald-900 underline underline-offset-4">ขอลิงก์ตั้งรหัสผ่านใหม่</Link></p>
        )}
      </AuthStatus>
    );
  }

  return (
    <div className={cn("lablarr-auth-form flex flex-col gap-6", className)} {...props}>
      <Card className="border-0 bg-transparent shadow-none">
        <CardHeader className="px-0 pt-0">
          <CardTitle className="text-2xl leading-tight text-emerald-950 sm:text-3xl" role="heading" aria-level={1}>ตั้งรหัสผ่านใหม่</CardTitle>
          <CardDescription>
            ใช้รหัสผ่านใหม่นี้สำหรับเข้าสู่ระบบครั้งถัดไป
          </CardDescription>
        </CardHeader>
        <CardContent className="px-0 pb-0">
          {step.name === "checking" ? (
            <p role="status" className="text-sm text-slate-600">กำลังตรวจลิงก์…</p>
          ) : step.name === "code" ? (
            <div className="grid gap-4">
              <p className="text-sm text-slate-700">
                บัญชี <strong className="break-all text-emerald-950">{step.account.email}</strong> เปิดรหัสชั้นที่สองไว้ กรอกรหัสจากแอปในโทรศัพท์ก่อนตั้งรหัสผ่านใหม่
              </p>
              <SecondStepForm factorIds={step.factorIds} button="ตรวจรหัส" autoFocus onDone={readAgain} onGone={readAgain} />
              <LostPhoneHelp />
            </div>
          ) : (
            <form onSubmit={handleUpdatePassword}>
              <div className="flex flex-col gap-6">
                <div className="grid gap-1 rounded-xl border border-emerald-100 bg-emerald-50 px-4 py-3 text-sm text-emerald-950">
                  <p>รหัสผ่านใหม่ของบัญชี</p>
                  <p className="break-all font-bold">{step.account.email}</p>
                  <p className="text-emerald-900">ถ้าไม่ใช่บัญชีของคุณ อย่ากดบันทึก</p>
                </div>
                <div className="grid gap-2">
                  <Label htmlFor="password">รหัสผ่านใหม่</Label>
                  <Input
                    id="password"
                    type="password"
                    autoComplete="new-password"
                    required
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                  />
                </div>
                {error && <p role="alert" className="text-sm text-red-700">{error}</p>}
                <Button type="submit" className="min-h-11 w-full rounded-xl bg-emerald-800 hover:bg-emerald-900" disabled={isLoading}>
                  {isLoading ? "กำลังบันทึก…" : "บันทึกรหัสผ่านใหม่"}
                </Button>
              </div>
            </form>
          )}
        </CardContent>
      </Card>
    </div>
  );
}
