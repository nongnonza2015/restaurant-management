// Two-step sign-in with an authenticator app. No imports, tested in second-step.test.mts.
// The database does the enforcing (supabase/migrations/202612250001). This only decides what a page shows.

export type LinkedApp = { id: string; friendly_name?: string; factor_type: string; status: string; created_at: string };

/** The part of `supabase.auth` that is used here, so that the tests can stand in for it. */
export type SignInService = {
  getUser(): Promise<{ data: { user: { id: string; email?: string; factors?: LinkedApp[] } | null }; error: unknown }>;
  mfa: {
    getAuthenticatorAssuranceLevel(): Promise<{ data: { currentLevel: string | null } | null }>;
    challengeAndVerify(params: { factorId: string; code: string }): Promise<{ error: { code?: string } | null }>;
  };
};

/**
 * The authenticator apps this account has linked and confirmed, oldest first.
 * The database counts every confirmed second step. Phone numbers and passkeys cannot be linked from this app: whoever
 * offers them has to ask for them here as well, or those accounts would see an empty shop.
 */
export function linkedApps<T extends LinkedApp>(factors: readonly T[] | null | undefined): T[] {
  return (factors ?? [])
    .filter((factor) => factor.factor_type === "totp" && factor.status === "verified")
    .sort((a, b) => a.created_at.localeCompare(b.created_at));
}

/** True when only the password has been given so far. `level`: "aal1" after a password, "aal2" after the code. */
export function needsCode(level: string | null | undefined, factors: readonly LinkedApp[] | null | undefined) {
  return level !== "aal2" && linkedApps(factors).length > 0;
}

/**
 * Who is signed in, with which apps, and whether the code is still missing. Asks the service, not the browser's copy.
 * `unfinished`: apps that were never confirmed. They count for nothing, but hold on to their names.
 */
export async function readAccount(auth: SignInService) {
  const { data: { user }, error } = await auth.getUser();
  if (!user) return { account: null, error };
  const { data: level } = await auth.mfa.getAuthenticatorAssuranceLevel();
  return {
    account: {
      id: user.id, email: user.email ?? "", apps: linkedApps(user.factors), needsCode: needsCode(level?.currentLevel, user.factors),
      unfinished: (user.factors ?? []).filter((factor) => factor.status !== "verified").map(({ id }) => id),
    },
    error: null,
  };
}

/** The six digits as the service wants them. People type "123 456", and Thai keyboards give Thai digits. */
export function readCode(text: string): string | null {
  const digits = text.replace(/[๐-๙]/g, (digit) => String(digit.charCodeAt(0) - 0x0e50)).replace(/[\s-]/g, "");
  return /^\d{6}$/.test(digits) ? digits : null;
}

/**
 * Tries the code on each app, so nobody has to say which phone it came from. Returns what went wrong, or null.
 * "mfa_factor_not_found" means that none of the apps is linked any more.
 */
export async function sendCode(auth: SignInService, factorIds: readonly string[], code: string) {
  let problem: { code?: string } = { code: "mfa_factor_not_found" };
  for (const factorId of factorIds) {
    const { error } = await auth.mfa.challengeAndVerify({ factorId, code });
    if (!error) return null;
    if (error.code !== "mfa_factor_not_found") problem = error;
    // No connection or too many tries: the next app would only make it worse.
    if (!["mfa_verification_failed", "mfa_factor_not_found"].includes(error.code ?? "")) break;
  }
  return problem;
}

/** A name that is not taken yet: the service refuses two apps with the same name. */
export function suggestAppName(taken: readonly (string | undefined)[]) {
  for (let i = 1; ; i++) {
    const name = `โทรศัพท์เครื่องที่ ${i}`;
    if (!taken.includes(name)) return name;
  }
}

/** The library puts the raw SVG behind "data:", where a "#" would cut the picture off. */
export function qrImage(dataUrl: string) {
  const comma = dataUrl.indexOf(",");
  return `data:image/svg+xml;utf-8,${encodeURIComponent(dataUrl.slice(comma + 1))}`;
}
