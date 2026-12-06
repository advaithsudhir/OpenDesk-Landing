import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { createClient } from "@/lib/supabase/server";
import { SitePage } from "../site/SiteChrome";
import styles from "../site/site.module.css";
import LoginForm from "./LoginForm";

export const metadata: Metadata = {
  title: "Log in — OpenDesk",
  description: "Log in to your lab's OpenDesk account.",
  robots: { index: false, follow: true },
};

export default async function LoginPage({ searchParams }: { searchParams: Promise<{ error?: string; forgot?: string }> }) {
  const { error: linkError, forgot } = await searchParams;
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (user) redirect("/app");

  return (
    <SitePage minimalHeader>
      <div className={styles.authWrap}>
        <div className={styles.authCard}>
          <h1 className={styles.h2}>Log in</h1>
          <p className={styles.authSub}>Sign in to your lab&apos;s OpenDesk account.</p>
          <LoginForm linkFailed={linkError === "link"} startForgot={forgot === "1"} />
        </div>
      </div>
    </SitePage>
  );
}
