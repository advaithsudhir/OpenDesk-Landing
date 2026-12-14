"use server";

import { createClient as createPlainClient } from "@supabase/supabase-js";
import { createClient } from "@/lib/supabase/server";

export type NameState = { error: string | null; saved?: boolean };

/** Is `candidate` this account's password? Checked on a throwaway client; no session is kept. */
async function isPassword(email: string, candidate: string): Promise<boolean> {
  const probe = createPlainClient(process.env.NEXT_PUBLIC_SUPABASE_URL!, process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!, {
    auth: { persistSession: false, autoRefreshToken: false },
  });
  const { error } = await probe.auth.signInWithPassword({ email, password: candidate });
  await probe.auth.signOut();
  return !error; // no error = the sign-in worked = it IS the password
}

/** Changes the signed-in user's display name (on all their lab memberships and their profile). */
export async function setMyName(_prev: NameState, formData: FormData): Promise<NameState> {
  const name = String(formData.get("name") || "").trim();
  if (!name) return { error: "Enter a name." };
  if (name.length > 100) return { error: "That name is too long." };

  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user?.email) return { error: "Please log in again." };

  // A display name may be generic; it must never be the account's password.
  if (await isPassword(user.email, name)) {
    return { error: "Your name can't be the same as your password. Please choose a different name." };
  }

  const { error } = await supabase.rpc("set_my_name", { p_name: name });
  if (error) {
    console.error("set_my_name failed", { code: error.code });
    return { error: "Your name couldn't be saved. Please try again." };
  }
  await supabase.auth.updateUser({ data: { full_name: name } });
  return { error: null, saved: true };
}
