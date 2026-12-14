"use client";

// The app's top bar, on every /app page.
//   Computer: OpenDesk logo (→ Cases) · lab name · Cases · Templates · Settings · account menu.
//   Phone:    "← Cases" on a case page (the logo elsewhere) · menu button with
//             Cases, Templates, Settings, Two-step login, Internal (staff) and Log out.
// Every target is at least 44 px. Sits under sheets and dialogs.

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import { useListUrl } from "@/lib/app/navState";
import BrandLogo from "../../site/BrandLogo";
import { logout } from "../actions";
import styles from "../ui.module.css";
import { ChevronLeft } from "./Icons";

const LINKS = [
  { href: "/app", label: "Cases", match: (p: string) => p === "/app" || p.startsWith("/app/cases") },
  { href: "/app/templates", label: "Templates", match: (p: string) => p.startsWith("/app/templates") },
  { href: "/app/settings", label: "Settings", match: (p: string) => p.startsWith("/app/settings") },
];

export default function AppTopBar({
  labName,
  userName,
  email,
  isStaff,
  pathnameOverride,
}: {
  labName: string | null;
  userName: string | null;
  email: string | null;
  isStaff: boolean;
  /** For the screenshot preview only (app/dev-preview). */
  pathnameOverride?: string;
}) {
  const current = usePathname();
  const pathname = pathnameOverride ?? current ?? "/app";
  const listUrl = useListUrl();
  const onCase = pathname.startsWith("/app/cases/");
  const [menu, setMenu] = useState<"none" | "account" | "phone">("none");
  const barRef = useRef<HTMLElement | null>(null);
  const who = userName || email || "Your account";

  // Close menus when the page changes, on Escape, or when tapping elsewhere.
  useEffect(() => setMenu("none"), [pathname]);
  useEffect(() => {
    if (menu === "none") return;
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && setMenu("none");
    const onDown = (e: MouseEvent) => !barRef.current?.contains(e.target as Node) && setMenu("none");
    document.addEventListener("keydown", onKey);
    document.addEventListener("mousedown", onDown);
    return () => {
      document.removeEventListener("keydown", onKey);
      document.removeEventListener("mousedown", onDown);
    };
  }, [menu]);

  const accountItems = (
    <>
      <Link href={`/account/name?next=${encodeURIComponent(pathname)}`} className={styles.menuItem} role="menuitem">
        Edit name
      </Link>
      <Link href={`/account/security?next=${encodeURIComponent(pathname)}`} className={styles.menuItem} role="menuitem">
        Two-step login
      </Link>
      {isStaff && (
        <Link href="/internal" className={styles.menuItem} role="menuitem">
          Internal
        </Link>
      )}
      <form action={logout}>
        <button type="submit" className={`${styles.menuItem} ${styles.destructive}`} role="menuitem">
          Log out
        </button>
      </form>
    </>
  );

  return (
    <header className={styles.appBar} ref={barRef}>
      <div className={styles.appBarInner}>
        {/* Phone: back on a case page, the logo elsewhere. Computer: always the logo. */}
        {onCase ? (
          <>
            <Link href={listUrl} className={`${styles.appBarBack} ${styles.appBarPhone}`}>
              <ChevronLeft />
              Cases
            </Link>
            <Link href={listUrl} className={`${styles.appBarLogo} ${styles.appBarWide}`} aria-label="OpenDesk: Cases">
              <BrandLogo tone="dark" height={26} />
            </Link>
          </>
        ) : (
          <Link href="/app" className={styles.appBarLogo} aria-label="OpenDesk: Cases">
            <BrandLogo tone="dark" height={26} />
          </Link>
        )}

        {labName && (
          <span className={`${styles.appBarLab} ${styles.appBarWide}`} title={labName}>
            {labName}
          </span>
        )}

        <nav className={`${styles.appBarNav} ${styles.appBarWide}`} aria-label="Main">
          {LINKS.map((l) => (
            <Link key={l.href} href={l.href === "/app" ? listUrl : l.href} className={styles.appBarLink} aria-current={l.match(pathname) ? "page" : undefined}>
              {l.label}
            </Link>
          ))}
        </nav>

        {/* Computer: account menu. */}
        <div className={`${styles.appBarAccount} ${styles.appBarWide}`}>
          <button
            type="button"
            className={styles.appBarButton}
            aria-haspopup="menu"
            aria-expanded={menu === "account"}
            onClick={() => setMenu((m) => (m === "account" ? "none" : "account"))}
          >
            {who} <span aria-hidden="true">▾</span>
          </button>
          {menu === "account" && (
            <div className={styles.menu} role="menu" aria-label="Account">
              {email && userName && <p className={styles.menuNote}>{email}</p>}
              {accountItems}
            </div>
          )}
        </div>

        {/* Phone: one menu button. */}
        <div className={`${styles.appBarAccount} ${styles.appBarPhone}`}>
          <button
            type="button"
            className={styles.appBarIcon}
            aria-haspopup="menu"
            aria-expanded={menu === "phone"}
            aria-label="Menu"
            onClick={() => setMenu((m) => (m === "phone" ? "none" : "phone"))}
          >
            <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden="true">
              <path d="M4 7h16M4 12h16M4 17h16" />
            </svg>
          </button>
          {menu === "phone" && (
            <div className={`${styles.menu} ${styles.menuWide}`} role="menu" aria-label="Menu">
              <p className={styles.menuNote}>
                {labName ? `${labName} · ` : ""}
                {who}
              </p>
              {LINKS.map((l) => (
                <Link
                  key={l.href}
                  href={l.href === "/app" ? listUrl : l.href}
                  className={styles.menuItem}
                  role="menuitem"
                  aria-current={l.match(pathname) ? "page" : undefined}
                >
                  {l.label}
                </Link>
              ))}
              {accountItems}
            </div>
          )}
        </div>
      </div>
    </header>
  );
}
