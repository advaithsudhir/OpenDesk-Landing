// GET /auth/callback
// Where Supabase email links (magic link, invite, password reset) land.
// Finishes the sign-in on whichever site the link points to (production,
// a Vercel preview or localhost), then goes to ?next= (a same-site path),
// default /app. Handles both link styles Supabase can send:
//   ?code=…                    (the default, PKCE: open it in the same browser)
//   ?token_hash=…&type=email   (works on any device; needs the email template set up)

import { NextResponse } from "next/server";
import type { EmailOtpType } from "@supabase/supabase-js";
import { createClient } from "@/lib/supabase/server";
import { safeNextPath } from "@/lib/supabase/siteUrl";

export async function GET(request: Request) {
  const url = new URL(request.url);
  const next = safeNextPath(url.searchParams.get("next"));
  const code = url.searchParams.get("code");
  const tokenHash = url.searchParams.get("token_hash");
  const type = url.searchParams.get("type") as EmailOtpType | null;

  const supabase = await createClient();
  let ok = false;
  if (code) {
    const { error } = await supabase.auth.exchangeCodeForSession(code);
    ok = !error;
    if (error) console.error("auth callback: code exchange failed", { code: error.code, status: error.status });
  } else if (tokenHash && type) {
    const { error } = await supabase.auth.verifyOtp({ token_hash: tokenHash, type });
    ok = !error;
    if (error) console.error("auth callback: link verification failed", { code: error.code, status: error.status });
  }

  return NextResponse.redirect(new URL(ok ? next : "/login?error=link", url.origin));
}
