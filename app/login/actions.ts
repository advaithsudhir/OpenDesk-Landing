"use server";

import { redirect } from "next/navigation";
import { createClient } from "@/lib/supabase/server";
import { currentSiteUrl } from "@/lib/supabase/siteUrl";

export type LoginState = { error: string | null };

export async function login(
  _prevState: LoginState,
  formData: FormData
): Promise<LoginState> {
  const email = String(formData.get("email") || "").trim();
  const password = String(formData.get("password") || "");

  if (!email || !password) {
    return { error: "Enter your email and password." };
  }

  const supabase = await createClient();
  const { error } = await supabase.auth.signInWithPassword({ email, password });

  if (error) {
    if (error.code === "invalid_credentials") {
      return { error: "Incorrect email or password." };
    }
    // Anything else (unconfirmed email, bad Supabase URL/key, network) is
    // not the user's typing: log the real reason so it shows in the server
    // log instead of hiding behind "incorrect password".
    console.error("login: Supabase signInWithPassword failed", {
      status: error.status,
      code: error.code,
      message: error.message,
    });
    if (error.code === "email_not_confirmed") {
      return { error: "This email address hasn't been confirmed yet." };
    }
    return { error: "We couldn't log you in just now. Please try again, or contact your lab admin." };
  }

  redirect("/app");
}

export type LinkState = { error: string | null; sent: boolean };

/**
 * Emails a sign-in link (magic link). The link points back to the site
 * this page was opened on, so it works on production, Vercel previews and
 * localhost alike. Only existing users: no sign-ups from here. The answer
 * is the same whether or not the email belongs to a user.
 */
export async function sendSignInLink(_prev: LinkState, formData: FormData): Promise<LinkState> {
  const email = String(formData.get("email") || "").trim();
  if (!email) return { error: "Enter your email first.", sent: false };

  const site = await currentSiteUrl();
  const supabase = await createClient();
  const { error } = await supabase.auth.signInWithOtp({
    email,
    options: { shouldCreateUser: false, emailRedirectTo: `${site}/auth/callback?next=/app` },
  });
  if (error) {
    if (error.status === 429) return { error: "Too many links requested. Please wait a minute and try again.", sent: false };
    // "User not found" and similar: don't reveal whether the address has an account.
    console.error("login: sign-in link failed", { status: error.status, code: error.code });
  }
  return { error: null, sent: true };
}
