import type { Metadata } from "next";
import Link from "next/link";
import { redirect } from "next/navigation";
import { createClient } from "@/lib/supabase/server";
import { safeNextPath } from "@/lib/supabase/siteUrl";
import { AuthShell } from "../../login/AuthShell";
import styles from "../../site/site.module.css";
import TwoStepSetup from "./TwoStepSetup";

export const metadata: Metadata = {
  title: "Two-step login — OpenDesk",
  robots: { index: false, follow: false },
};

// Two-step login (an authenticator app). Optional for doctors and admins;
// required for OpenDesk staff (/internal sends them here until it's on).
export default async function SecurityPage({ searchParams }: { searchParams: Promise<{ next?: string; required?: string }> }) {
  const { next, required } = await searchParams;
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) redirect("/login?next=/account/security");

  // OpenDesk staff can't turn it off (my_platform_role exists after the internal-console migration).
  const { data: staffRole } = await supabase.rpc("my_platform_role");
  const isStaff = !!staffRole;
  const back = safeNextPath(next, "/app/settings");

  return (
    <AuthShell>
      <h1 className={styles.h2}>Two-step login</h1>
      <p className={styles.authSub}>
        {isStaff || required
          ? "Required for OpenDesk staff. After your password, you'll type a code from an authenticator app on your phone."
          : "Optional. After your password, you'll type a code from an authenticator app on your phone (Google Authenticator, Microsoft Authenticator, 1Password…)."}
      </p>
      <TwoStepSetup mustKeep={isStaff} next={back} />
      <p className={styles.authFoot}>
        <Link href={back} className={styles.textLink}>
          Back
        </Link>
      </p>
    </AuthShell>
  );
}
