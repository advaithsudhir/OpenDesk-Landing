import { notFound, redirect } from "next/navigation";
import { createClient } from "@/lib/supabase/server";

/**
 * For every /internal page and action. Not OpenDesk staff (or logged
 * out): a plain 404. Staff without two-step login in this session: the
 * code prompt, or setting it up if they don't have it yet. The database
 * checks the same again in every internal function.
 */
export async function requireStaff(next = "/internal") {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) notFound();
  const { data: role, error } = await supabase.rpc("my_platform_role");
  if (error || !role) notFound();
  const { data: aal } = await supabase.auth.mfa.getAuthenticatorAssuranceLevel();
  if (aal?.currentLevel !== "aal2") {
    if (aal?.nextLevel === "aal2") redirect(`/login/verify?next=${encodeURIComponent(next)}`);
    redirect(`/account/security?required=1&next=${encodeURIComponent(next)}`);
  }
  return { supabase, user, role: role as "owner" | "support" };
}
