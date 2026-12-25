"use client";

import { useCallback, useEffect, useLayoutEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { ShieldAlert, ShieldCheck, Smartphone } from "lucide-react";
import { authMessage, isSignedOut } from "@/lib/auth-messages";
import { SHOP_NAME_EN } from "@/lib/brand";
import { isMissingFeature } from "@/lib/finance";
import { focusOnMount } from "@/lib/focus";
import { formatThaiDateTime } from "@/lib/format";
import { qrImage, readAccount, suggestAppName, type LinkedApp } from "@/lib/second-step";
import { createClient } from "@/lib/supabase/client";
import { LinkSteps, quietButton, type NewApp } from "./link-steps";

/** `enforced`: does the database ask for the code as well? null = that could not be checked. */
type Status = { apps: LinkedApp[]; enforced: boolean | null };

const primaryButton = "inline-flex min-h-11 items-center justify-center rounded-xl bg-emerald-800 px-4 text-sm font-semibold text-white hover:bg-emerald-900 disabled:opacity-50";

async function readStatus() {
  try {
    const supabase = createClient();
    const [{ account, error }, check] = await Promise.all([readAccount(supabase.auth), supabase.rpc("second_step_enforced")]);
    const enforced = check.error ? (isMissingFeature(check.error) ? false : null) : check.data === true;
    return { account, error, enforced };
  } catch (error) {
    return { account: null, error, enforced: null };
  }
}

/** Removes an app. This sign-in may have been confirmed with it, so it gets a new token that says what is left. */
async function unlink(factorId: string) {
  const { auth } = createClient();
  const { error } = await auth.mfa.unenroll({ factorId });
  if (error) throw error;
  await auth.refreshSession();
}

const REPLACED = "การผูกครั้งนี้ใช้ไม่ได้แล้ว เพราะมีการผูกแอปจากหน้าต่างอื่น ถ้ายังต้องการผูกเครื่องนี้ ให้เริ่มใหม่";
const suggestedName = (apps: readonly LinkedApp[]) => suggestAppName(apps.map((app) => app.friendly_name));

export default function SecurityPage() {
  const router = useRouter();
  /** null = not known: still loading, or the last try to read it failed. */
  const [status, setStatus] = useState<Status | null>(null);
  const [name, setName] = useState<string | null>(null);
  const [newApp, setNewApp] = useState<NewApp | null>(null);
  const [working, setWorking] = useState(false);
  const [error, setError] = useState("");
  const [message, setMessage] = useState("");

  const show = useCallback(({ account, error: problem, enforced }: Awaited<ReturnType<typeof readStatus>>) => {
    if (account?.needsCode) router.replace("/auth/mfa");
    else if (account) setStatus({ apps: account.apps, enforced });
    else if (isSignedOut(problem)) router.replace("/auth/login");
    else {
      // What was read before may no longer be true, and this page must not be wrong about who is protected.
      setStatus(null);
      setError(authMessage(problem, "โหลดสถานะไม่สำเร็จ กรุณาลองใหม่"));
    }
  }, [router]);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      const now = await readStatus();
      if (!cancelled) show(now);
    })();
    return () => { cancelled = true; };
  }, [show]);

  // The page keeps its state while another page is open. What it said about the last step is old news by then.
  useLayoutEffect(() => () => { setMessage(""); setError(""); }, []);

  const quiet = () => { setError(""); setMessage(""); };

  async function startLinking() {
    setWorking(true); quiet();
    try {
      // Another window may have linked an app since this page was opened.
      const now = await readStatus();
      show(now);
      if (!now.account || now.account.needsCode) return;
      const { mfa } = createClient().auth;
      // A try that was given up halfway still holds its name.
      for (const factorId of now.account.unfinished) await mfa.unenroll({ factorId });
      const { data, error: refused } = await mfa.enroll({
        factorType: "totp", friendlyName: name?.trim() || suggestedName(now.account.apps), issuer: SHOP_NAME_EN,
      });
      if (refused) throw refused;
      setNewApp({ id: data.id, qr: qrImage(data.totp.qr_code), secret: data.totp.secret, uri: data.totp.uri });
    } catch (problem) {
      setError(authMessage(problem, "เริ่มผูกแอปไม่สำเร็จ กรุณาลองใหม่"));
    } finally {
      setWorking(false);
    }
  }

  /**
   * Ends the steps with the new status in place, so that the page never shows the old one in between. Returns whether
   * the app is linked, as the service says; null when it could not be asked (`show` tells that).
   */
  async function endLinking(app: NewApp) {
    const now = await readStatus();
    setNewApp(null); setName(null);
    show(now);
    return now.account && now.account.apps.some(({ id }) => id === app.id);
  }

  async function finishLinking(app: NewApp) {
    const linked = await endLinking(app);
    if (linked === false) setError(REPLACED);
    else setMessage("ผูกแอปแล้ว ครั้งหน้าที่เข้าสู่ระบบต้องกรอกรหัสจากแอปด้วย");
  }

  async function linkingReplaced(app: NewApp) {
    await endLinking(app);
    setError(REPLACED);
  }

  async function giveUp(app: NewApp) {
    quiet();
    await unlink(app.id).catch(() => null);
    // The code may have been accepted before, with an answer that never arrived. Whoever is told that nothing was
    // linked deletes the account from the phone, and cannot sign in again.
    const linked = await endLinking(app);
    if (linked) setError("ยกเลิกไม่ทัน เครื่องนี้ผูกกับบัญชีแล้ว อย่าเพิ่งลบบัญชีออกจากแอปในโทรศัพท์ ถ้าไม่ต้องการใช้ ให้กดลบในรายการ");
    else if (linked === false) setMessage("ยกเลิกแล้ว ยังไม่ได้ผูกเครื่องนี้");
  }

  async function retry() {
    quiet();
    show(await readStatus());
  }

  async function remove(app: LinkedApp) {
    const label = app.friendly_name || "แอปที่ผูกไว้";
    if (!window.confirm(status?.apps.length === 1
      ? `ลบ "${label}"?\nบัญชีนี้จะเหลือแค่รหัสผ่าน ใครรู้รหัสผ่านก็เปิดข้อมูลร้านได้`
      : `ลบ "${label}"?\nรหัสจากเครื่องนี้จะใช้ไม่ได้อีก และอาจต้องกรอกรหัสจากเครื่องที่เหลือทันที`)) return;
    setWorking(true); quiet();
    try {
      await unlink(app.id);
      setMessage(`ลบ "${label}" แล้ว`);
    } catch (problem) {
      setError(authMessage(problem, "ลบไม่สำเร็จ กรุณาลองใหม่"));
    }
    show(await readStatus());
    setWorking(false);
  }

  return (
    <main className="lablarr-workspace min-h-screen p-4 md:p-8">
      <div className="mx-auto max-w-3xl space-y-6">
        <header className="lablarr-hero rounded-3xl p-6 md:p-8">
          <div className="flex items-start gap-3 sm:gap-4">
            <span className="grid size-10 shrink-0 place-items-center rounded-xl border border-white/20 bg-white/10 sm:size-12">
              <ShieldCheck className="size-5 sm:size-6" aria-hidden="true" />
            </span>
            <div>
              <h1 className="text-2xl font-bold tracking-tight sm:text-3xl">รหัสชั้นที่สอง</h1>
              <p className="mt-2 max-w-xl text-sm leading-relaxed text-emerald-50">
                หลังใส่รหัสผ่าน ระบบจะขอรหัส 6 หลักจากแอปในโทรศัพท์ คนที่รู้แค่รหัสผ่านจึงเปิดข้อมูลร้านไม่ได้
              </p>
            </div>
          </div>
        </header>

        {error && <p ref={focusOnMount} tabIndex={-1} role="alert" className="rounded-lg bg-red-50 p-3 text-sm text-red-700 outline-none">{error}</p>}
        {message && <p ref={focusOnMount} tabIndex={-1} role="status" className="rounded-lg bg-emerald-50 p-3 text-sm text-emerald-800 outline-none">{message}</p>}
        {status && status.enforced !== true && (
          <p className="rounded-lg bg-amber-50 p-3 text-sm text-amber-900">
            {status.enforced === false
              ? "ฐานข้อมูลยังไม่ได้ติดตั้งส่วนที่บังคับรหัส ตอนนี้กันได้แค่หน้าเว็บ ให้ผู้ดูแลระบบรันไฟล์ supabase/pending/RUN-2026-12-25.sql ใน Supabase (SQL Editor)"
              : "ตรวจไม่ได้ว่าฐานข้อมูลบังคับรหัสอยู่หรือไม่ โหลดหน้าใหม่เพื่อตรวจอีกครั้ง"}
          </p>
        )}

        {status === null ? (
          error ? <button type="button" onClick={retry} className={quietButton}>ลองใหม่</button>
            : <p role="status" className="text-sm text-slate-600">กำลังโหลด…</p>
        ) : (
          <section className="lablarr-panel space-y-4 rounded-2xl p-5">
            {status.apps.length === 0 ? (
              <div className="flex items-start gap-3">
                <ShieldAlert className="mt-0.5 size-5 shrink-0 text-amber-700" aria-hidden="true" />
                <div>
                  <h2 className="text-lg font-bold text-emerald-950">บัญชีนี้ยังไม่ได้เปิด</h2>
                  <p className="mt-1 text-sm leading-relaxed text-slate-700">
                    แนะนำให้บัญชีเจ้าของร้านเปิดไว้ เพราะเห็นเงินทั้งหมดและแก้ข้อมูลได้ทุกส่วน
                  </p>
                </div>
              </div>
            ) : (
              <>
                <h2 className="flex items-center gap-2 text-lg font-bold text-emerald-950">
                  <ShieldCheck className="size-5 shrink-0 text-emerald-700" aria-hidden="true" /> เปิดใช้แล้ว
                </h2>
                <ul className="divide-y divide-[#edf1e9] border-y border-[#edf1e9]">
                  {status.apps.map((app) => (
                    <li key={app.id} className="flex items-center gap-3 py-2">
                      <Smartphone className="size-5 shrink-0 text-emerald-800" aria-hidden="true" />
                      <div className="min-w-0 flex-1">
                        <p className="break-words font-medium text-slate-900">{app.friendly_name || "แอปที่ผูกไว้"}</p>
                        <p className="text-xs text-slate-600">ผูกเมื่อ {formatThaiDateTime(app.created_at)}</p>
                      </div>
                      <button type="button" onClick={() => remove(app)} disabled={working}
                        aria-label={`ลบ ${app.friendly_name || "แอปที่ผูกไว้"}`}
                        className="min-h-11 shrink-0 rounded-lg px-3 text-sm font-semibold text-red-700 hover:bg-red-50 disabled:opacity-50">
                        ลบ
                      </button>
                    </li>
                  ))}
                </ul>
                {status.apps.length === 1 && (
                  <p className="text-sm text-slate-700">ผูกเครื่องที่สองไว้ด้วย ถ้าเครื่องแรกหายจะยังเข้าสู่ระบบได้</p>
                )}
              </>
            )}

            {newApp ? (
              <LinkSteps key={newApp.id} app={newApp} onDone={() => finishLinking(newApp)} onGone={() => linkingReplaced(newApp)}
                onCancel={() => giveUp(newApp)} />
            ) : (
              <div className="flex flex-wrap items-end gap-3">
                <label className="min-w-0 flex-1 basis-56 text-sm font-medium text-slate-800">
                  ชื่อเครื่อง
                  <input type="text" value={name ?? suggestedName(status.apps)} maxLength={40} onChange={(event) => setName(event.target.value)}
                    className="mt-1 min-h-11 w-full rounded-xl border border-[#c8d5c4] bg-[#fffefa] px-3 text-base font-normal md:text-sm" />
                </label>
                <button type="button" onClick={startLinking} disabled={working} className={status.apps.length === 0 ? primaryButton : quietButton}>
                  {working ? "กำลังทำงาน…" : status.apps.length === 0 ? "ผูกแอปกับบัญชีนี้" : "ผูกเครื่องเพิ่ม"}
                </button>
              </div>
            )}
          </section>
        )}

        <section className="lablarr-panel space-y-3 rounded-2xl p-5 text-sm leading-relaxed text-slate-700">
          <h2 className="text-lg font-bold text-emerald-950">เปลี่ยนโทรศัพท์หรือโทรศัพท์หาย</h2>
          <ul className="list-disc space-y-1 pl-5">
            <li><strong>เปลี่ยนเครื่อง:</strong> ผูกเครื่องใหม่ให้เสร็จก่อน แล้วค่อยลบเครื่องเก่า</li>
            <li><strong>หาย แต่ผูกไว้สองเครื่อง:</strong> เข้าสู่ระบบด้วยรหัสจากเครื่องที่เหลือ แล้วลบเครื่องที่หายในหน้านี้</li>
            <li>
              <strong>ไม่มีเครื่องเหลือ:</strong> เปิด Supabase → Authentication → Users → เลือกบัญชี → Remove MFA factors
              แล้วเข้าสู่ระบบด้วยรหัสผ่าน เปลี่ยนรหัสผ่าน และผูกแอปใหม่
            </li>
          </ul>
        </section>
      </div>
    </main>
  );
}
