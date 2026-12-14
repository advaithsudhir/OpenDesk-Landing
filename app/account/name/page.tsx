import type { Metadata } from "next";
import Link from "next/link";
import { redirect } from "next/navigation";
import { getAppContext } from "@/lib/app/context";
import { safeNextPath } from "@/lib/supabase/siteUrl";
import { AuthShell } from "../../login/AuthShell";
import styles from "../../site/site.module.css";
import NameForm from "./NameForm";

export const metadata: Metadata = {
  title: "Your name — OpenDesk",
  robots: { index: false, follow: false },
};

export default async function EditNamePage({ searchParams }: { searchParams: Promise<{ next?: string }> }) {
  const { next } = await searchParams;
  const { user, fullName } = await getAppContext();
  if (!user) redirect("/login?next=/account/name");
  const back = safeNextPath(next, "/app/settings");
  return (
    <AuthShell>
      <h1 className={styles.h2}>Your name</h1>
      <p className={styles.authSub}>This is shown in OpenDesk (top right, and next to your edits). It can be a generic name.</p>
      <NameForm current={fullName ?? ""} next={back} />
      <p className={styles.authFoot}>
        <Link href={back} className={styles.textLink}>
          Back
        </Link>
      </p>
    </AuthShell>
  );
}
