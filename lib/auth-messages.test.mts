import assert from "node:assert/strict";
import test from "node:test";
import { authMessage, isOffline, resetLinkProblem } from "./auth-messages.ts";

const PAGE = "https://shop.example/auth/update-password";

test("a reset link that was not accepted never leads to a password change", () => {
  // The auth client takes the code out of the address once the link is accepted.
  assert.equal(resetLinkProblem(PAGE), null);
  assert.equal(resetLinkProblem(`${PAGE}?from=mail`), null);
  assert.equal(resetLinkProblem(`${PAGE}?code=abc`), "other-browser");
  assert.equal(resetLinkProblem(`${PAGE}#access_token=abc&type=recovery`), "other-browser");
  assert.equal(resetLinkProblem(`${PAGE}?error=access_denied&error_code=otp_expired&error_description=Email+link+is+invalid`), "expired");
  assert.equal(resetLinkProblem(`${PAGE}#error=access_denied&error_code=otp_expired`), "expired");
  assert.equal(resetLinkProblem(`${PAGE}?code=abc&error_code=otp_expired`), "expired");
});

test("errors of the sign-in service are shown in Thai", () => {
  const thai = /^[^A-Za-z]+$/;
  for (const code of ["same_password", "weak_password", "session_not_found", "over_email_send_rate_limit", "signup_disabled"]) {
    assert.match(authMessage({ code, message: "English text" }, "ไม่สำเร็จ"), thai);
    assert.notEqual(authMessage({ code }, "ไม่สำเร็จ"), "ไม่สำเร็จ", code);
  }
  assert.equal(authMessage({ code: "something_new", message: "English text" }, "ไม่สำเร็จ"), "ไม่สำเร็จ");
  assert.equal(authMessage(new Error("English text"), "ไม่สำเร็จ"), "ไม่สำเร็จ");
  assert.equal(authMessage(null, "ไม่สำเร็จ"), "ไม่สำเร็จ");
});

test("no connection is told apart from a refused account", () => {
  assert.equal(isOffline({ name: "AuthRetryableFetchError" }), true);
  assert.equal(isOffline({ name: "AuthSessionMissingError" }), false);
  assert.equal(isOffline(null), false);
  assert.match(authMessage({ name: "AuthRetryableFetchError" }, "x"), /อินเทอร์เน็ต/);
});
