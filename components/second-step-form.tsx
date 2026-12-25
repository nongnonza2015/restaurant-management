"use client";

import { useId, useRef, useState } from "react";
import Link from "next/link";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { authMessage, isSignedOut } from "@/lib/auth-messages";
import { readCode, sendCode } from "@/lib/second-step";
import { createClient } from "@/lib/supabase/client";

/** Asks for the six digits an authenticator app shows. A code from any of the given apps will do. */
export function SecondStepForm({ factorIds, button, autoFocus, onDone, onGone, onCancel }: {
  factorIds: readonly string[];
  button: string;
  autoFocus?: boolean;
  /** The code was right. The form stays busy: what comes next takes its place. */
  onDone: () => void | Promise<void>;
  /** None of the apps is linked any more: removed in another window or on another computer. */
  onGone: () => void | Promise<void>;
  /** Adds a cancel button. It waits while a code is being checked: by then it may be too late to cancel. */
  onCancel?: () => Promise<void>;
}) {
  const id = useId();
  const input = useRef<HTMLInputElement>(null);
  const [text, setText] = useState("");
  const [error, setError] = useState<{ text: string; signedOut?: boolean } | null>(null);
  const [busy, setBusy] = useState<"code" | "cancel" | null>(null);

  const handleSubmit = async (e: React.SubmitEvent<HTMLFormElement>) => {
    e.preventDefault();
    const code = readCode(text);
    if (!code) {
      setError({ text: "กรอกตัวเลข 6 หลักที่แอปแสดงอยู่" });
      return;
    }
    setBusy("code");
    setError(null);
    try {
      const problem = await sendCode(createClient().auth, factorIds, code);
      if (!problem) return await onDone();
      if (problem.code === "mfa_factor_not_found") return await onGone();
      throw problem;
    } catch (problem) {
      // Giving the code on one computer signs out the others that are still waiting for theirs.
      setError(isSignedOut(problem)
        ? { text: "การเข้าสู่ระบบในเครื่องนี้ถูกปิดแล้ว อาจเพราะเพิ่งกรอกรหัสในเครื่องอื่น", signedOut: true }
        : { text: authMessage(problem, "ตรวจรหัสไม่สำเร็จ กรุณาลองใหม่") });
      setText("");
      setBusy(null);
      input.current?.focus();
    }
  };

  return (
    <form onSubmit={handleSubmit} className="grid gap-4">
      <div className="grid gap-2">
        <Label htmlFor={id}>รหัส 6 หลักจากแอป</Label>
        <Input
          ref={input}
          id={id}
          type="text"
          inputMode="numeric"
          autoComplete="one-time-code"
          autoFocus={autoFocus}
          required
          value={text}
          onChange={(e) => setText(e.target.value)}
          aria-invalid={error !== null}
          aria-describedby={error ? `${id}-error` : undefined}
          className="min-h-12 rounded-xl border-[#c8d5c4] bg-[#fffefa] text-lg tabular-nums tracking-[0.25em] md:text-lg"
        />
      </div>
      {error && (
        <p id={`${id}-error`} role="alert" className="text-sm text-red-700">
          {error.text}
          {error.signedOut && <>{" "}<Link href="/auth/login" className="font-semibold underline underline-offset-4">เข้าสู่ระบบใหม่</Link></>}
        </p>
      )}
      <Button type="submit" className="min-h-11 w-full rounded-xl bg-emerald-800 hover:bg-emerald-900" disabled={busy !== null}>
        {busy === "code" ? "กำลังตรวจรหัส…" : button}
      </Button>
      {onCancel && (
        <Button type="button" variant="outline" disabled={busy !== null} onClick={() => { setBusy("cancel"); void onCancel(); }}
          className="min-h-11 w-full rounded-xl border-[#dce5d5] bg-[#fffefa] text-emerald-950 hover:bg-[#e8f2e6]">
          {busy === "cancel" ? "กำลังยกเลิก…" : "ยกเลิก"}
        </Button>
      )}
    </form>
  );
}

/** What to do without the phone. Nobody can skip the code from inside the app. */
export function LostPhoneHelp() {
  return (
    <details className="text-sm leading-relaxed text-slate-700">
      <summary className="cursor-pointer py-2 font-semibold text-emerald-900">โทรศัพท์หายหรือเปิดแอปไม่ได้</summary>
      <ul className="list-disc space-y-1 pl-5">
        <li>ถ้าผูกแอปไว้สองเครื่อง ใช้รหัสจากเครื่องที่เหลือได้เลย</li>
        <li>ถ้าไม่มีเครื่องเหลือ ให้ผู้ดูแลระบบเปิด Supabase → Authentication → Users → เลือกบัญชีนี้ → Remove MFA factors แล้วเข้าสู่ระบบด้วยรหัสผ่านและผูกแอปใหม่</li>
      </ul>
    </details>
  );
}
