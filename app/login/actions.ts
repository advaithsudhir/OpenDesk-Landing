"use server";

import { redirect } from "next/navigation";
import { createClient } from "@/lib/supabase/server";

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
