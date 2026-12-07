import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { createClient } from "@/lib/supabase/server";
import { safeNextPath } from "@/lib/supabase/siteUrl";
import styles from "../../site/site.module.css";
import { AuthShell } from "../AuthShell";
import VerifyForm from "./VerifyForm";

export const metadata: Metadata = {
  title: "Two-step login — OpenDesk",
  robots: { index: false, follow: false },
};

// Second step of login for accounts with an authenticator app.
export default async function VerifyPage({ searchParams }: { searchParams: Promise<{ next?: string }> }) {
  const { next } = await searchParams;
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) redirect("/login");
  const { data: aal } = await supabase.auth.mfa.getAuthenticatorAssuranceLevel();
  const target = safeNextPath(next);
  if (!aal || aal.nextLevel !== "aal2" || aal.currentLevel === "aal2") redirect(target);

  return (
    <AuthShell>
      <h1 className={styles.h2}>Enter your code</h1>
      <p className={styles.authSub}>Open your authenticator app and type the 6-digit code for OpenDesk.</p>
      <VerifyForm next={target} />
    </AuthShell>
  );
}
