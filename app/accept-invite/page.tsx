import type { Metadata } from "next";
import Link from "next/link";
import { redirect } from "next/navigation";
import { createClient } from "@/lib/supabase/server";
import { AuthShell } from "../login/AuthShell";
import styles from "../site/site.module.css";
import { continueInvite } from "./actions";
import FinishForm from "./FinishForm";
import SubmitButton from "../login/SubmitButton";

export const metadata: Metadata = {
  title: "Join your lab — OpenDesk",
  robots: { index: false, follow: false },
};

// The invite email opens this page with ?th=…&t=…&lab=…. Nothing is used
// until "Continue" is pressed (email scanners open links too). After that
// the person sets their name and password here, then goes to /app.
export default async function AcceptInvitePage({
  searchParams,
}: {
  searchParams: Promise<{ th?: string; t?: string; lab?: string; expired?: string }>;
}) {
  const { th, t, lab, expired } = await searchParams;
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();

  // Signed in (the link was used): pending memberships?
  if (user && !th) {
    const { data: pending } = await supabase
      .from("lab_members")
      .select("*, labs ( name )")
      .eq("user_id", user.id)
      .is("accepted_at", null);
    const rows = (pending ?? []).filter((r) => !r.deactivated_at);
    if (!rows.length) redirect("/app");
    const labName = (rows[0].labs as { name?: string } | null)?.name ?? "your lab";
    return (
      <AuthShell>
        <h1 className={styles.h2}>Join {labName} on OpenDesk</h1>
        <p className={styles.authSub}>Signed in as {user.email}. Add your name and choose a password.</p>
        <FinishForm defaultName={(user.user_metadata?.full_name as string | undefined) ?? ""} />
      </AuthShell>
    );
  }

  if (th && t && !expired) {
    const labName = (lab ?? "").slice(0, 120) || "your lab";
    return (
      <AuthShell>
        <h1 className={styles.h2}>Join {labName} on OpenDesk</h1>
        <p className={styles.authSub}>You&apos;ve been invited to join your lab&apos;s OpenDesk account.</p>
        <form action={continueInvite} className={styles.authForm}>
          <input type="hidden" name="th" value={th} />
          <input type="hidden" name="t" value={t} />
          <SubmitButton busyText="Checking your invite…">Continue</SubmitButton>
        </form>
      </AuthShell>
    );
  }

  return (
    <AuthShell>
      <h1 className={styles.h2}>This invite has expired</h1>
      <p className={styles.authSub}>
        Invite links work once and expire after a while. Ask your lab admin to resend your invite.
      </p>
      <Link href="/login" className={`${styles.btnOutline} ${styles.btnLarge}`} style={{ width: "100%" }}>
        I already have a password: log in
      </Link>
    </AuthShell>
  );
}
