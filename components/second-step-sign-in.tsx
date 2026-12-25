"use client";

import { useEffect, useState } from "react";
import { AuthStatus } from "@/components/auth-status";
import { LostPhoneHelp, SecondStepForm } from "@/components/second-step-form";
import { isOffline, isSignedOut } from "@/lib/auth-messages";
import { readAccount } from "@/lib/second-step";
import { createClient } from "@/lib/supabase/client";

type State =
  | { name: "checking" }
  | { name: "failed"; offline: boolean }
  | { name: "code"; email: string; factorIds: string[] };

/** The step between the password and the shop, for accounts with a linked authenticator app. */
export function SecondStepSignIn() {
  const [state, setState] = useState<State>({ name: "checking" });

  // Leaving is always a full page load: whatever was opened before the code has no data in it.
  useEffect(() => {
    let cancelled = false;
    (async () => {
      const { auth } = createClient();
      const { account, error } = await readAccount(auth);
      if (cancelled) return;
      if (account?.needsCode) {
        setState({ name: "code", email: account.email, factorIds: account.apps.map(({ id }) => id) });
        return;
      }
      // Nothing to ask for: the code was given already, or the app was removed on another computer or in Supabase. The
      // proxy goes by the copy of the account in the cookie, which may still list that app. Without a new copy it would
      // send the user straight back here.
      const problem = account ? (await auth.refreshSession()).error : error;
      if (cancelled) return;
      if (!problem) window.location.replace("/dashboard");
      else if (isSignedOut(problem)) window.location.replace("/auth/login");
      else setState({ name: "failed", offline: isOffline(problem) });
    })().catch(() => { if (!cancelled) setState({ name: "failed", offline: false }); });
    return () => { cancelled = true; };
  }, []);

  async function signOut() {
    // Only this browser: somebody who knows just the password must not be able to sign the owner out everywhere.
    await createClient().auth.signOut({ scope: "local" });
    window.location.replace("/auth/login");
  }

  if (state.name === "failed") {
    return (
      <AuthStatus title={state.offline ? "เชื่อมต่อไม่ได้" : "ตรวจบัญชีไม่สำเร็จ"} error>
        <p>{state.offline ? "ตรวจอินเทอร์เน็ตแล้วเปิดหน้านี้ใหม่อีกครั้ง" : "รอสักครู่แล้วเปิดหน้านี้ใหม่ หรือเข้าสู่ระบบอีกครั้ง"}</p>
      </AuthStatus>
    );
  }

  return (
    <div className="flex flex-col gap-6">
      <div className="space-y-1.5">
        <h1 className="text-2xl font-semibold leading-tight tracking-tight text-emerald-950 sm:text-3xl">กรอกรหัสจากแอป</h1>
        <p className="text-sm text-muted-foreground">เปิดแอปยืนยันตัวตนในโทรศัพท์ เช่น Google Authenticator แล้วกรอกรหัสของร้านนี้</p>
      </div>
      {state.name === "checking" ? (
        <p role="status" className="text-sm text-slate-600">กำลังตรวจบัญชี…</p>
      ) : (
        <>
          <SecondStepForm factorIds={state.factorIds} button="เข้าสู่ระบบ" autoFocus
            onDone={() => window.location.replace("/dashboard")} onGone={() => window.location.reload()} />
          <LostPhoneHelp />
        </>
      )}
      <p className="text-sm text-slate-600">
        {state.name === "code" && <>บัญชี <span className="break-all font-medium text-slate-800">{state.email}</span>{" "}</>}
        <button type="button" onClick={signOut} className="underline underline-offset-4">ใช้บัญชีอื่น</button>
      </p>
    </div>
  );
}
