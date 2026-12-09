import { createServerClient } from "@supabase/ssr";
import { NextResponse, type NextRequest } from "next/server";

export async function middleware(request: NextRequest) {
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
          cookiesToSet.forEach(({ name, value }) => request.cookies.set(name, value));
          response = NextResponse.next({ request });
          cookiesToSet.forEach(({ name, value, options }) =>
            response.cookies.set(name, value, options)
          );
        },
      },
    }
  );

  // Refresh the session so it never silently expires mid-visit.
  const {
    data: { user },
  } = await supabase.auth.getUser();

  const path = request.nextUrl.pathname;
  const go = (pathname: string, search = "") => {
    const url = request.nextUrl.clone();
    url.pathname = pathname;
    url.search = search;
    return NextResponse.redirect(url);
  };
  if (!user && (path.startsWith("/app") || path.startsWith("/account"))) {
    // Keep the whole address (e.g. the Cases list filter), so signing in returns to it.
    return go("/login", `?next=${encodeURIComponent(path + request.nextUrl.search)}`);
  }
  // (/internal: logged-out visitors get the page's 404, never a login prompt.)

  // Two-step login: an authenticator app is set up but its code hasn't been
  // entered in this session yet.
  if (user && (path.startsWith("/app") || path.startsWith("/account") || path.startsWith("/internal"))) {
    const { data: aal } = await supabase.auth.mfa.getAuthenticatorAssuranceLevel();
    if (aal?.nextLevel === "aal2" && aal.currentLevel !== "aal2") {
      return go("/login/verify", `?next=${encodeURIComponent(path + request.nextUrl.search)}`);
    }
  }

  // Signed-in users skip the website and the login page.
  if (user && (path === "/" || path === "/login")) {
    return go("/app");
  }

  return response;
}

export const config = {
  matcher: ["/", "/login", "/app/:path*", "/account/:path*", "/internal/:path*"],
};
