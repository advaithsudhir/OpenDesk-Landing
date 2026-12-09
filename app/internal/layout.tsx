import type { Metadata } from "next";
import Link from "next/link";
import { requireStaff } from "@/lib/internal/staff";
import { createClient } from "@/lib/supabase/server";
import BrandLogo from "../site/BrandLogo";
import site from "../site/site.module.css";
import styles from "./internal.module.css";

// The internal console for OpenDesk staff. Not linked from anywhere;
// everyone else gets a 404 (requireStaff), and search engines are told
// not to index it.
// The title is set only for staff: everyone else gets the standard 404
// title, so nothing reveals that the console exists.
export async function generateMetadata(): Promise<Metadata> {
  const supabase = await createClient();
  const { data: role } = await supabase.rpc("my_platform_role");
  return {
    title: role ? "OpenDesk internal" : "404: This page could not be found.",
    robots: { index: false, follow: false, nocache: true },
  };
}

export const dynamic = "force-dynamic";

export default async function InternalLayout({ children }: { children: React.ReactNode }) {
  const { user, role } = await requireStaff();
  return (
    <div className={site.site}>
      <header className={styles.top}>
        <span className={styles.brand}>
          <BrandLogo tone="white" height={28} />
          <small>Internal</small>
        </span>
        <nav className={styles.nav} aria-label="Internal">
          <Link href="/internal">Labs</Link>
          <Link href="/internal/labs/new">New lab</Link>
          <Link href="/internal/demo-requests">Demo requests</Link>
          <Link href="/internal/audit">Audit log</Link>
          <Link href="/app">Open the app</Link>
        </nav>
        <span className={styles.who}>
          {user.email} · {role}
        </span>
      </header>
      <main className={styles.main}>{children}</main>
    </div>
  );
}
