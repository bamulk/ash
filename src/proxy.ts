import { NextResponse, type NextRequest } from "next/server";
import { createServerClient } from "@supabase/ssr";
import { claimsOptions } from "@/lib/supabase/signing-keys";

export async function proxy(request: NextRequest) {
  let response = NextResponse.next({ request });

  const supabase = createServerClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!,
    {
      cookies: {
        getAll() {
          return request.cookies.getAll();
        },
        setAll(cookiesToSet) {
          cookiesToSet.forEach(({ name, value }) =>
            request.cookies.set(name, value)
          );
          response = NextResponse.next({ request });
          cookiesToSet.forEach(({ name, value, options }) =>
            response.cookies.set(name, value, options)
          );
        },
      },
    }
  );

  // Checked locally against the project's public key: no network call
  // unless the session needs refreshing.
  const { data: claimsData, error: claimsError } =
    await supabase.auth.getClaims(undefined, claimsOptions());
  const user = !claimsError && claimsData?.claims?.sub ? claimsData.claims : null;

  const { pathname } = request.nextUrl;
  const isAuthRoute = pathname.startsWith("/login");
  // PWA assets must be reachable without auth: Chrome fetches the manifest
  // and service worker before the user signs in (or even before they have
  // a session), and the offline fallback page is shown when the network
  // is down — including, possibly, before the redirect-to-login completes.
  const isPwaAsset =
    pathname === "/sw.js" ||
    pathname === "/manifest.webmanifest" ||
    pathname === "/offline.html";
  // Unsubscribe links are clicked from marketing emails by people with
  // no app session, so the whole /unsubscribe/<token> flow is public.
  // The public lead-capture API and the Vercel cron are both guarded by
  // their own shared secrets (WEBSITE_LEAD_SECRET / CRON_SECRET) rather
  // than a Supabase session, so they stay out of the auth redirect.
  // The Muse connector (exactly /api/mcp) is guarded by its own key in the
  // Authorization header, checked in the database on every request, and
  // never reads the session.
  const isPublicRoute =
    pathname.startsWith("/unsubscribe/") ||
    pathname.startsWith("/api/leads/") ||
    pathname.startsWith("/api/cron/") ||
    pathname === "/api/mcp";

  // A redirect is a brand-new response. If getClaims() refreshed the
  // session, the new cookies sit on `response` and must go out with the
  // redirect too, or the browser follows it with the old refresh token.
  const redirectTo = (url: URL) => {
    const redirect = NextResponse.redirect(url);
    response.cookies.getAll().forEach((cookie) => redirect.cookies.set(cookie));
    return redirect;
  };

  if (!user && !isAuthRoute && !isPwaAsset && !isPublicRoute) {
    const url = request.nextUrl.clone();
    url.pathname = "/login";
    return redirectTo(url);
  }
  if (user && isAuthRoute) {
    const url = request.nextUrl.clone();
    url.pathname = "/";
    return redirectTo(url);
  }

  return response;
}

export const config = {
  matcher: ["/((?!_next/static|_next/image|favicon.ico|.*\\.(?:svg|png|jpg|jpeg|gif|webp)$).*)"],
};
