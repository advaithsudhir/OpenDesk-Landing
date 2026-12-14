"use server";

import type { EmailOtpType } from "@supabase/supabase-js";
import { redirect } from "next/navigation";
import { createClient } from "@/lib/supabase/server";

/** "Continue" on the invite page: uses the one-time link and signs the person in. */
export async function continueInvite(formData: FormData): Promise<void> {
  const tokenHash = String(formData.get("th") || "");
  const type = String(formData.get("t") || "") as EmailOtpType;
  if (!tokenHash || (type !== "invite" && type !== "magiclink")) redirect("/accept-invite?expired=1");

  const supabase = await createClient();
  const { error } = await supabase.auth.verifyOtp({ token_hash: tokenHash, type });
  if (error) {
    console.error("accept-invite: link verification failed", { code: error.code, status: error.status });
    redirect("/accept-invite?expired=1");
  }
  redirect("/accept-invite");
}

export type AcceptState = { error: string | null };

/** Name and password, then into the app. */
export async function finishInvite(_prev: AcceptState, formData: FormData): Promise<AcceptState> {
  const name = String(formData.get("name") || "").trim();
  const password = String(formData.get("password") || "");
  if (!name) return { error: "Enter your name." };
  if (name.length > 100) return { error: "That name is too long." };
  if (password.length < 8) return { error: "Use a password of at least 8 characters." };
  // Your name is shown in the app; it must not be your password.
  if (name === password.trim()) return { error: "Your name can't be the same as your password. Please use a different name." };

  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return { error: "This invite has expired. Ask your lab admin to resend it." };

  const { error: pwError } = await supabase.auth.updateUser({ password, data: { full_name: name } });
  if (pwError && pwError.code !== "same_password") {
    if (pwError.code === "weak_password") return { error: "That password is too weak. Try a longer one." };
    console.error("accept-invite: password update failed", { code: pwError.code, status: pwError.status });
    return { error: "Your password couldn't be saved. Please try again." };
  }
  const { error } = await supabase.rpc("accept_invite", { p_full_name: name });
  if (error) {
    console.error("accept-invite: accept_invite failed", { code: error.code });
    return { error: "Your invitation couldn't be completed. Please try again." };
  }
  redirect("/app");
}
