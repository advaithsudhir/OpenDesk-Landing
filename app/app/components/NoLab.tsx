import BrandLogo from "../../site/BrandLogo";
import styles from "../ui.module.css";
import { logout } from "../actions";

export default function NoLab() {
  return (
    <main className={styles.page}>
      <h1 className={styles.largeTitle} style={{ paddingTop: 44 }}>
        <BrandLogo tone="dark" height={36} />
      </h1>
      <div className={styles.group}>
        <p className={styles.row}>You&apos;re not part of a lab yet. Ask your lab admin to add you.</p>
      </div>
      <form action={logout} style={{ marginTop: 24 }}>
        <button type="submit" className={`${styles.button} ${styles.buttonBlock}`}>
          Log out
        </button>
      </form>
    </main>
  );
}
