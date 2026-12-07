import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { createClient } from "@/lib/supabase/server";
import { safeNextPath } from "@/lib/supabase/siteUrl";
import styles from "../site/site.module.css";
import { AuthShell } from "./AuthShell";
import LoginForm from "./LoginForm";

export const metadata: Metadata = {
  title: "Log in — OpenDesk",
  description: "Log in to your lab's OpenDesk account.",
  robots: { index: false, follow: true },
};

export default async function LoginPage({
  searchParams,
}: {
  searchParams: Promise<{ error?: string; forgot?: string; next?: string }>;
}) {
  const { error: linkError, forgot, next } = await searchParams;
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (user) redirect("/app");

  return (
    <AuthShell>
      <h1 className={styles.h2}>Log in</h1>
      <p className={styles.authSub}>Sign in to your lab&apos;s OpenDesk account.</p>
      <LoginForm linkFailed={linkError === "link"} startForgot={forgot === "1"} next={safeNextPath(next)} />
    </AuthShell>
  );
}
