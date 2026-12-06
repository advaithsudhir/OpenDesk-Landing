import type { Metadata } from "next";
import Link from "next/link";
import { createClient } from "@/lib/supabase/server";
import { SitePage } from "../site/SiteChrome";
import styles from "../site/site.module.css";
import ResetForm from "./ResetForm";

export const metadata: Metadata = {
  title: "Set a new password — OpenDesk",
  robots: { index: false, follow: false },
};

// Opened from the reset email: /auth/callback signs the user in first.
export default async function ResetPasswordPage() {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();

  return (
    <SitePage minimalHeader>
      <div className={styles.authWrap}>
        <div className={styles.authCard}>
          <h1 className={styles.h2}>Set a new password</h1>
          {user ? (
            <>
              <p className={styles.authSub}>For {user.email}.</p>
              <ResetForm />
            </>
          ) : (
            <>
              <p className={styles.authSub}>This reset link has expired or was already used.</p>
              <Link href="/login?forgot=1" className={`${styles.btn} ${styles.btnLarge}`} style={{ width: "100%" }}>
                Request a new link
              </Link>
            </>
          )}
        </div>
      </div>
    </SitePage>
  );
}
