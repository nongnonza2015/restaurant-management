export type LinkProblem = "expired" | "other-browser";

/**
 * Why the link in the address may not be used to set a password, or null when nothing is wrong with it.
 * Ask after the auth client has started: a link that worked has its code taken out of the address by then.
 * Without this check the page would change the password of whoever is signed in on this computer.
 */
export function resetLinkProblem(href: string): LinkProblem | null {
  const { searchParams, hash } = new URL(href);
  const inHash = new URLSearchParams(hash.replace(/^#/, ""));
  const has = (name: string) => searchParams.has(name) || inHash.has(name);
  if (["error", "error_code", "error_description"].some(has)) return "expired";
  return ["code", "access_token", "token_hash"].some(has) ? "other-browser" : null;
}

const MESSAGES: Record<string, string> = {
  same_password: "รหัสผ่านใหม่ต้องไม่ซ้ำกับรหัสเดิม",
  weak_password: "รหัสผ่านนี้สั้นหรือเดาง่ายเกินไป ลองให้ยาวขึ้นและผสมตัวเลข",
  session_expired: "หมดเวลาแล้ว กรุณาขอลิงก์ใหม่",
  session_not_found: "หมดเวลาแล้ว กรุณาขอลิงก์ใหม่",
  reauthentication_needed: "เข้าสู่ระบบไว้นานแล้ว กรุณาเข้าสู่ระบบใหม่ก่อนเปลี่ยนรหัสผ่าน",
  over_email_send_rate_limit: "ขอลิงก์บ่อยเกินไป รอสักครู่แล้วลองใหม่",
  over_request_rate_limit: "ลองบ่อยเกินไป รอสักครู่แล้วลองใหม่",
  email_address_invalid: "อีเมลนี้ใช้ไม่ได้ กรุณาตรวจตัวสะกด",
  user_already_exists: "อีเมลนี้มีบัญชีอยู่แล้ว ลองเข้าสู่ระบบหรือกดลืมรหัสผ่าน",
  email_exists: "อีเมลนี้มีบัญชีอยู่แล้ว ลองเข้าสู่ระบบหรือกดลืมรหัสผ่าน",
  signup_disabled: "ร้านปิดรับสมัครบัญชีใหม่แล้ว กรุณาติดต่อเจ้าของร้าน",
};

/** True when the request never got an answer from the server, so nothing is known about the account. */
export const isOffline = (error: unknown) => (error as { name?: string } | null)?.name === "AuthRetryableFetchError";

/** What to show for an error of the sign-in service, which answers in English. */
export function authMessage(error: unknown, fallback: string): string {
  if (isOffline(error)) return "เชื่อมต่อไม่ได้ กรุณาตรวจอินเทอร์เน็ตแล้วลองใหม่";
  return MESSAGES[(error as { code?: string } | null)?.code ?? ""] ?? fallback;
}
