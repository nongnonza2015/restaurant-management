import assert from "node:assert/strict";
import test from "node:test";
import {
  linkedApps, needsCode, qrImage, readAccount, readCode, sendCode, suggestAppName, type LinkedApp, type SignInService,
} from "./second-step.ts";

const app = (id: string, changes: Partial<LinkedApp> = {}): LinkedApp =>
  ({ id, friendly_name: id, factor_type: "totp", status: "verified", created_at: `2026-12-0${id}T00:00:00Z`, ...changes });

test("only confirmed authenticator apps count", () => {
  assert.deepEqual(linkedApps([app("2"), app("1"), app("3", { status: "unverified" }), app("4", { factor_type: "phone" })]).map(({ id }) => id), ["1", "2"]);
  assert.deepEqual(linkedApps(undefined), []);
});

test("the code is asked for after the password, and only from accounts with an app", () => {
  assert.equal(needsCode("aal1", [app("1")]), true);
  assert.equal(needsCode(null, [app("1")]), true);
  assert.equal(needsCode("aal2", [app("1")]), false);
  assert.equal(needsCode("aal1", []), false);
  assert.equal(needsCode("aal1", [app("1", { status: "unverified" })]), false);
});

test("the code is read the way people type it", () => {
  for (const text of ["123456", "123 456", " 123-456 ", "๑๒๓๔๕๖", "๑๒๓ 456"]) assert.equal(readCode(text), "123456", text);
  assert.equal(readCode("012345"), "012345");
  for (const text of ["", "12345", "1234567", "12345a", "abcdef"]) assert.equal(readCode(text), null, text);
});

test("a second app gets a name of its own", () => {
  assert.equal(suggestAppName([]), "โทรศัพท์เครื่องที่ 1");
  assert.equal(suggestAppName(["โทรศัพท์เครื่องที่ 1", undefined]), "โทรศัพท์เครื่องที่ 2");
  assert.equal(suggestAppName(["โทรศัพท์เครื่องที่ 2"]), "โทรศัพท์เครื่องที่ 1");
});

test("a QR code with colours stays a whole picture", () => {
  const url = qrImage('data:image/svg+xml;utf-8,<svg fill="#000"><path d="M0,0"/></svg>');
  assert.equal(url.includes("#"), false);
  assert.equal(decodeURIComponent(url.slice(url.indexOf(",") + 1)), '<svg fill="#000"><path d="M0,0"/></svg>');
});

/** Stands in for supabase.auth. `answers` says per app how the service answers a code. */
function service({ level = "aal1", factors, user = true, answers = {} }: {
  level?: string; factors?: LinkedApp[]; user?: boolean; answers?: Record<string, string | null>;
}) {
  const asked: string[] = [];
  const auth: SignInService = {
    getUser: async () => (user
      ? { data: { user: { id: "u1", email: "owner@example.com", factors } }, error: null }
      : { data: { user: null }, error: { name: "AuthSessionMissingError" } }),
    mfa: {
      getAuthenticatorAssuranceLevel: async () => ({ data: { currentLevel: level } }),
      challengeAndVerify: async ({ factorId }) => {
        asked.push(factorId);
        const code = answers[factorId];
        return { error: code ? { code } : null };
      },
    },
  };
  return { auth, asked };
}

test("the account is read with its apps and whether the code is missing", async () => {
  const { account } = await readAccount(service({ factors: [app("2"), app("1"), app("3", { status: "unverified" })] }).auth);
  assert.deepEqual([account?.id, account?.email, account?.apps.map(({ id }) => id), account?.needsCode], ["u1", "owner@example.com", ["1", "2"], true]);
  assert.deepEqual(account?.unfinished, ["3"]);
  assert.equal((await readAccount(service({ level: "aal2", factors: [app("1")] }).auth)).account?.needsCode, false);
  assert.equal((await readAccount(service({}).auth)).account?.needsCode, false);
  assert.deepEqual(await readAccount(service({ user: false }).auth), { account: null, error: { name: "AuthSessionMissingError" } });
});

test("a code from any of the linked phones is accepted", async () => {
  const second = service({ answers: { a: "mfa_verification_failed", b: null } });
  assert.equal(await sendCode(second.auth, ["a", "b"], "123456"), null);
  assert.deepEqual(second.asked, ["a", "b"]);
  const first = service({});
  assert.equal(await sendCode(first.auth, ["a", "b"], "123456"), null);
  assert.deepEqual(first.asked, ["a"], "the other app is not asked any more");
});

test("a code that fits no phone is refused, and it never passes without an app", async () => {
  const wrong = service({ answers: { a: "mfa_verification_failed", b: "mfa_verification_failed" } });
  assert.deepEqual(await sendCode(wrong.auth, ["a", "b"], "123456"), { code: "mfa_verification_failed" });
  assert.ok(await sendCode(service({}).auth, [], "123456"));
});

test("an app removed elsewhere does not hide a wrong code", async () => {
  const one = service({ answers: { a: "mfa_verification_failed", b: "mfa_factor_not_found" } });
  assert.deepEqual(await sendCode(one.auth, ["a", "b"], "123456"), { code: "mfa_verification_failed" });
  const none = service({ answers: { a: "mfa_factor_not_found", b: "mfa_factor_not_found" } });
  assert.deepEqual(await sendCode(none.auth, ["a", "b"], "123456"), { code: "mfa_factor_not_found" });
});

test("too many tries stops at once", async () => {
  const { auth, asked } = service({ answers: { a: "over_request_rate_limit", b: null } });
  assert.deepEqual(await sendCode(auth, ["a", "b"], "123456"), { code: "over_request_rate_limit" });
  assert.deepEqual(asked, ["a"]);
});
