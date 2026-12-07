"use server";

import { redirect } from "next/navigation";
import { createClient } from "@/lib/supabase/server";
import { currentSiteUrl, safeNextPath } from "@/lib/supabase/siteUrl";

export type LoginState = { error: string | null };

export async function login(_prevState: LoginState, formData: FormData): Promise<LoginState> {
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
      return { error: "This email address hasn't been confirmed yet. Open the invitation email first." };
    }
    if (error.status === 429) {
      return { error: "Too many attempts. Please wait a minute and try again." };
    }
    return { error: "We couldn't log you in just now. Please try again, or contact your lab admin." };
  }

  // Two-step login: an authenticator app is set up, so ask for its code.
  const next = safeNextPath(String(formData.get("next") || ""));
  const { data: aal } = await supabase.auth.mfa.getAuthenticatorAssuranceLevel();
  if (aal?.nextLevel === "aal2" && aal.currentLevel !== "aal2") {
    redirect(`/login/verify?next=${encodeURIComponent(next)}`);
  }
  redirect(next);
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
    if (error.status === 429) return { error: "Too many emails requested. Please wait a minute and try again.", sent: false };
    // "User not found" and similar: don't reveal whether the address has an account.
    console.error("login: sign-in link failed", { status: error.status, code: error.code });
  }
  return { error: null, sent: true };
}

/**
 * "Forgot password?": emails a reset link that signs the user in and opens
 * /reset-password. Same answer whether or not the address has an account.
 */
export async function sendPasswordReset(_prev: LinkState, formData: FormData): Promise<LinkState> {
  const email = String(formData.get("email") || "").trim();
  if (!email) return { error: "Enter your email first.", sent: false };

  const site = await currentSiteUrl();
  const supabase = await createClient();
  const { error } = await supabase.auth.resetPasswordForEmail(email, {
    redirectTo: `${site}/auth/callback?next=/reset-password`,
  });
  if (error) {
    if (error.status === 429) return { error: "Too many emails requested. Please wait a minute and try again.", sent: false };
    console.error("login: password reset email failed", { status: error.status, code: error.code });
  }
  return { error: null, sent: true };
}

export type ResetState = { error: string | null };

/** Sets a new password for the user signed in by the reset link. */
export async function setNewPassword(_prev: ResetState, formData: FormData): Promise<ResetState> {
  const password = String(formData.get("password") || "");
  const confirm = String(formData.get("confirm") || "");
  if (password.length < 8) return { error: "Use at least 8 characters." };
  if (password !== confirm) return { error: "The two passwords don't match." };

  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return { error: "This reset link has expired. Request a new one from the login page." };

  const { error } = await supabase.auth.updateUser({ password });
  if (error) {
    if (error.code === "same_password") return { error: "Choose a password different from your old one." };
    if (error.code === "weak_password") return { error: "That password is too weak. Try a longer one." };
    console.error("reset-password: update failed", { status: error.status, code: error.code });
    return { error: "Your password couldn't be changed. Please try again." };
  }
  redirect("/app");
}
