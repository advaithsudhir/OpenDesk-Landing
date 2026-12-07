import Link from "next/link";
import BrandLogo from "../site/BrandLogo";
import CaseMockup from "../site/CaseMockup";
import styles from "../site/site.module.css";
import auth from "./auth.module.css";

/**
 * Split layout for login, invites and password pages: a calm navy brand
 * panel (with the case screen) on the left, the form on the right. On a
 * phone the panel shrinks to a small header above the form.
 */
export function AuthShell({ children }: { children: React.ReactNode }) {
  return (
    <div className={`${styles.site} ${auth.shell}`}>
      <a href="#auth-main" className={styles.skip}>
        Skip to the form
      </a>
      <aside className={auth.brand}>
        <Link href="/" className={auth.brandLogo} aria-label="OpenDesk home">
          <BrandLogo tone="white" height={30} />
        </Link>
        <div className={auth.brandBody}>
          <p className={auth.brandLine}>Voice reporting for pathology labs</p>
          <div className={auth.brandShot}>
            <CaseMockup />
          </div>
        </div>
      </aside>
      <main id="auth-main" className={auth.formSide}>
        <div className={auth.formBox}>{children}</div>
        <p className={auth.formFooter}>
          <Link href="/privacy">Privacy</Link>
          <span aria-hidden="true"> · </span>
          <Link href="/#contact">Contact</Link>
        </p>
      </main>
    </div>
  );
}
