"use client";

import { useState } from "react";
import Image from "next/image";
import { SecondStepForm } from "@/components/second-step-form";

/** An app that is being linked. It counts only after its first code. */
export type NewApp = { id: string; qr: string; secret: string; uri: string };

export const quietButton = "inline-flex min-h-11 items-center justify-center rounded-xl border border-[#dce5d5] bg-[#fffefa] px-4 text-sm font-semibold text-emerald-950 hover:bg-[#e8f2e6] disabled:opacity-50";

/** For something that appears in place of the button that was pressed: the keyboard and screen readers go on from there. */
export const focusOnMount = (element: HTMLElement | null) => element?.focus();

/** The three steps from an empty phone to a linked app. */
export function LinkSteps({ app, onDone, onGone, onCancel }: {
  app: NewApp;
  onDone: () => Promise<void>;
  onGone: () => Promise<void>;
  onCancel: () => void;
}) {
  const [copied, setCopied] = useState("");

  async function copySecret() {
    try {
      await navigator.clipboard.writeText(app.secret);
      setCopied("คัดลอกแล้ว");
    } catch {
      setCopied("คัดลอกไม่ได้ ให้เลือกรหัสแล้วคัดลอกเอง");
    }
  }

  return (
    <div className="space-y-5 rounded-xl border border-[#dce5d5] bg-[#fffefa] p-4">
      <ol className="space-y-5 text-sm leading-relaxed text-slate-700">
        <li>
          <h3 ref={focusOnMount} tabIndex={-1} className="font-semibold text-emerald-950 outline-none">1. ติดตั้งแอปในโทรศัพท์</h3>
          <p>Google Authenticator หรือ Microsoft Authenticator ก็ได้ ใช้ฟรีทั้งคู่</p>
        </li>
        <li className="space-y-3">
          <h3 className="font-semibold text-emerald-950">2. กดเพิ่มบัญชีในแอป แล้วสแกนรูปนี้</h3>
          <Image src={app.qr} alt="QR สำหรับสแกนด้วยแอปยืนยันตัวตน" width={224} height={224} unoptimized
            className="rounded-xl border border-[#dce5d5] bg-white p-2" />
          <p className="lg:hidden">
            เปิดหน้านี้ในโทรศัพท์เครื่องเดียวกันอยู่ใช่ไหม{" "}
            <a href={app.uri} className="font-semibold text-emerald-800 underline underline-offset-4">เปิดในแอป</a>
          </p>
          <div>
            <p>สแกนไม่ได้ ให้เลือกใส่รหัสตั้งค่าเองในแอป แล้วใช้รหัสนี้</p>
            <div className="mt-1 flex flex-wrap items-center gap-2">
              <code className="select-all break-all rounded-lg bg-[#f7f8f0] px-3 py-2 text-sm text-slate-900">{app.secret}</code>
              <button type="button" onClick={copySecret} className={quietButton}>คัดลอก</button>
              <span role="status" className="text-slate-900">{copied}</span>
            </div>
            <p className="mt-1 text-xs text-slate-600">ห้ามส่งรูปหรือรหัสตั้งค่านี้ให้ใคร คนที่มีจะสร้างรหัส 6 หลักของบัญชีนี้ได้</p>
          </div>
        </li>
        <li>
          <h3 className="font-semibold text-emerald-950">3. กรอกรหัสที่แอปแสดง</h3>
          <p className="mb-3">เมื่อยืนยันแล้ว เครื่องอื่นที่เข้าสู่ระบบด้วยบัญชีนี้อยู่ต้องเข้าใหม่พร้อมรหัส</p>
          <div className="max-w-sm">
            <SecondStepForm factorIds={[app.id]} button="ยืนยันและเปิดใช้" onDone={onDone} onGone={onGone} />
          </div>
        </li>
      </ol>
      <button type="button" onClick={onCancel} className={quietButton}>ยกเลิก</button>
    </div>
  );
}
