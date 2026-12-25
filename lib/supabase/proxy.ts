import { createServerClient } from "@supabase/ssr";
import { NextResponse, type NextRequest } from "next/server";
import { needsCode, type LinkedApp } from "../second-step";
import { hasEnvVars } from "../utils";

export async function updateSession(request: NextRequest) {
  let supabaseResponse = NextResponse.next({
    request,
  });

  // Only the standalone storefront is public. It never reads a staff session.
  if (!hasEnvVars || request.nextUrl.pathname === "/shop") {
    return supabaseResponse;
  }

  // Comes with every new session cookie: a shared copy of that answer would sign the next visitor in as this one.
  let noStore: Record<string, string> = {};
  const keepOutOfCaches = (response: NextResponse) =>
    Object.entries(noStore).forEach(([name, value]) => response.headers.set(name, value));

  // With Fluid compute, don't put this client in a global environment
  // variable. Always create a new one on each request.
  const supabase = createServerClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY!,
    {
      cookies: {
        getAll() {
          return request.cookies.getAll();
        },
        setAll(cookiesToSet, headers) {
          noStore = headers;
          cookiesToSet.forEach(({ name, value }) =>
            request.cookies.set(name, value),
          );
          supabaseResponse = NextResponse.next({
            request,
          });
          cookiesToSet.forEach(({ name, value, options }) =>
            supabaseResponse.cookies.set(name, value, options),
          );
          keepOutOfCaches(supabaseResponse);
        },
      },
    },
  );

  // Do not run code between createServerClient and
  // supabase.auth.getClaims(). A simple mistake could make it very hard to debug
  // issues with users being randomly logged out.

  // IMPORTANT: If you remove getClaims() and you use server-side rendering
  // with the Supabase client, your users may be randomly logged out.
  const { data } = await supabase.auth.getClaims();
  const user = data?.claims;

  const redirectTo = (pathname: string) => {
    const url = request.nextUrl.clone();
    url.pathname = pathname;
    url.search = "";
    const response = NextResponse.redirect(url);
    // The session may have been refreshed just now: without its cookies the browser would keep the old one.
    supabaseResponse.cookies.getAll().forEach((cookie) => response.cookies.set(cookie));
    keepOutOfCaches(response);
    return response;
  };

  if (
    request.nextUrl.pathname !== "/" &&
    !request.nextUrl.pathname.startsWith("/login") &&
    !request.nextUrl.pathname.startsWith("/auth")
  ) {
    if (!user) return redirectTo("/auth/login");
    // Signed in with only the password while the account has a linked authenticator app. The database gives no shop
    // data until the code has been given, so this only saves the user from empty pages. The apps come from the
    // session cookie, which is good enough for that: /auth/mfa asks the service, and renews the cookie when it is out
    // of date. Reading them the usual way logs a warning on every request.
    if (user.aal !== "aal2") {
      const { data: { session } } = await supabase.auth.getSession();
      const factors: LinkedApp[] | undefined = session && Object.getOwnPropertyDescriptor(session.user, "factors")?.value;
      if (needsCode(user.aal, factors)) return redirectTo("/auth/mfa");
    }
  }

  // IMPORTANT: You *must* return the supabaseResponse object as it is.
  // If you're creating a new response object with NextResponse.next() make sure to:
  // 1. Pass the request in it, like so:
  //    const myNewResponse = NextResponse.next({ request })
  // 2. Copy over the cookies, like so:
  //    myNewResponse.cookies.setAll(supabaseResponse.cookies.getAll())
  // 3. Change the myNewResponse object to fit your needs, but avoid changing
  //    the cookies!
  // 4. Finally:
  //    return myNewResponse
  // If this is not done, you may be causing the browser and server to go out
  // of sync and terminate the user's session prematurely!

  return supabaseResponse;
}
