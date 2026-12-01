import styles from "./ui.module.css";

export default function Loading() {
  return (
    <div className={styles.page} style={{ display: "flex", justifyContent: "center", paddingTop: "30vh" }} role="status">
      <span className={styles.spinner} aria-hidden="true" />
      <span className={styles.srOnly}>Loading</span>
    </div>
  );
}
