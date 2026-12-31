import Link from "next/link";
import BrandLogo from "./BrandLogo";
import { SITE } from "./content";
import styles from "./site.module.css";

export function Logo() {
  return (
    <Link href="/" className={styles.logo} aria-label="OpenDesk home">
      <BrandLogo tone="dark" height={30} markBelow={350} />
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
      <div className={`${styles.container} ${styles.footerTop}`}>
        <div className={styles.footerBrand}>
          <Link href="/" aria-label="OpenDesk home" style={{ lineHeight: 0 }}>
            <BrandLogo tone="white" height={28} />
          </Link>
          <p className={styles.footerMade}>Made in Trivandrum.</p>
        </div>
        <div className={styles.footerCols}>
          <div className={styles.footerCol}>
            <span className={styles.footerHead}>Contact</span>
            <a href={`mailto:${SITE.contactEmail}`}>{SITE.contactEmail}</a>
            {SITE.addressLines.length > 0 && (
              <address className={styles.footerAddress}>
                {SITE.addressLines.map((line) => (
                  <span key={line}>{line}</span>
                ))}
              </address>
            )}
          </div>
          <div className={styles.footerCol}>
            <span className={styles.footerHead}>More</span>
            <Link href="/privacy">Privacy</Link>
            <Link href="/#contact">Book a demo</Link>
            <Link href="/login">Log in</Link>
          </div>
        </div>
      </div>
      <div className={`${styles.container} ${styles.footerBottom}`}>
        <span>© {new Date().getFullYear()} OpenDesk</span>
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
