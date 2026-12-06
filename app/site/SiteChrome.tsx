import Link from "next/link";
import styles from "./site.module.css";

export function Logo() {
  return (
    <Link href="/" className={styles.logo} aria-label="OpenDesk home">
      <span className={styles.logoMark} aria-hidden="true" />
      <span className={styles.logoText}>OpenDesk</span>
    </Link>
  );
}

/** Header for the public pages. `minimal`: logo only on the right side's buttons (login page). */
export function SiteHeader({ minimal = false }: { minimal?: boolean }) {
  return (
    <header className={styles.header}>
      <div className={`${styles.container} ${styles.headerInner}`}>
        <Logo />
        {!minimal && (
          <nav className={styles.nav} aria-label="Main">
            <Link href="/#how-it-works">How it works</Link>
            <Link href="/#security">Security</Link>
            <Link href="/#pricing">Pricing</Link>
            <Link href="/#contact">Contact</Link>
          </nav>
        )}
        <div className={styles.headerActions}>
          {!minimal && (
            <Link href="/login" className={styles.btnOutline}>
              Log in
            </Link>
          )}
          <Link href="/#contact" className={styles.btn}>
            <span className={styles.longLabel}>Book a demo</span>
            <span className={styles.shortLabel} aria-hidden="true">
              Book demo
            </span>
          </Link>
        </div>
      </div>
    </header>
  );
}

export function SiteFooter() {
  return (
    <footer className={styles.footer}>
      <div className={`${styles.container} ${styles.footerInner}`}>
        <span>© {new Date().getFullYear()} OpenDesk</span>
        <nav className={styles.footerLinks} aria-label="Footer">
          <Link href="/privacy">Privacy</Link>
          <Link href="/#contact">Contact</Link>
          <Link href="/login">Log in</Link>
        </nav>
      </div>
    </footer>
  );
}

/** Page wrapper with the skip link, header and footer. */
export function SitePage({ children, minimalHeader = false }: { children: React.ReactNode; minimalHeader?: boolean }) {
  return (
    <div className={styles.site}>
      <a href="#main" className={styles.skip}>
        Skip to content
      </a>
      <SiteHeader minimal={minimalHeader} />
      <main id="main">{children}</main>
      <SiteFooter />
    </div>
  );
}
