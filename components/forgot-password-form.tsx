"use client";

import { cn } from "@/lib/utils";
import { createClient } from "@/lib/supabase/client";
import { authMessage } from "@/lib/auth-messages";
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
import { AuthStatus } from "@/components/auth-status";
import Link from "next/link";
import { useState } from "react";

export function ForgotPasswordForm({
  className,
  ...props
}: React.ComponentPropsWithoutRef<"div">) {
  const [email, setEmail] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [success, setSuccess] = useState(false);
  const [isLoading, setIsLoading] = useState(false);

  const handleForgotPassword = async (
    e: React.SubmitEvent<HTMLFormElement>,
  ) => {
    e.preventDefault();
    const supabase = createClient();
    setIsLoading(true);
    setError(null);

    try {
      // The url which will be included in the email. This URL needs to be configured in your redirect URLs in the Supabase dashboard at https://supabase.com/dashboard/project/_/auth/url-configuration
      const { error } = await supabase.auth.resetPasswordForEmail(email, {
        redirectTo: `${window.location.origin}/auth/update-password`,
      });
      if (error) throw error;
      setSuccess(true);
    } catch (error: unknown) {
      setError(authMessage(error, "ส่งลิงก์ไม่สำเร็จ กรุณาลองใหม่"));
    } finally {
      setIsLoading(false);
    }
  };

  return (
    <div className={cn("lablarr-auth-form flex flex-col gap-6", className)} {...props}>
      {success ? (
        <AuthStatus title="ตรวจอีเมลของคุณ">
          <p>หากอีเมลนี้ลงทะเบียนไว้ คุณจะได้รับลิงก์สำหรับตั้งรหัสผ่านใหม่</p>
          <p><strong className="text-emerald-950">เปิดลิงก์ในเครื่องและเบราว์เซอร์นี้</strong> ลิงก์ใช้ได้ครั้งเดียวและมีเวลาจำกัด</p>
        </AuthStatus>
      ) : (
        <Card className="border-0 bg-transparent shadow-none">
          <CardHeader className="px-0 pt-0">
            <CardTitle className="text-2xl leading-tight text-emerald-950 sm:text-3xl" role="heading" aria-level={1}>ลืมรหัสผ่าน</CardTitle>
            <CardDescription>
              กรอกอีเมลที่ใช้สมัครเพื่อรับลิงก์ตั้งรหัสผ่านใหม่
            </CardDescription>
          </CardHeader>
          <CardContent className="px-0 pb-0">
            <form onSubmit={handleForgotPassword}>
              <div className="flex flex-col gap-6">
                <div className="grid gap-2">
                  <Label htmlFor="email">อีเมล</Label>
                  <Input
                    id="email"
                    type="email"
                    autoComplete="email"
                    required
                    value={email}
                    onChange={(e) => setEmail(e.target.value)}
                  />
                </div>
                {error && <p role="alert" className="text-sm text-red-700">{error}</p>}
                <Button type="submit" className="min-h-11 w-full rounded-xl bg-emerald-800 hover:bg-emerald-900" disabled={isLoading}>
                  {isLoading ? "กำลังส่ง…" : "ส่งลิงก์ตั้งรหัสผ่าน"}
                </Button>
              </div>
              <div className="mt-4 text-center text-sm">
                <Link
                  href="/auth/login"
                  className="underline underline-offset-4"
                >
                  กลับไปเข้าสู่ระบบ
                </Link>
              </div>
            </form>
          </CardContent>
        </Card>
      )}
    </div>
  );
}
