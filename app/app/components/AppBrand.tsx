import BrandLogo from "../../site/BrandLogo";
import styles from "../ui.module.css";

/** The app's top-bar brand: the OpenDesk logo, then the lab's name. */
export default function AppBrand({ labName }: { labName: string }) {
  return (
    <span className={styles.appBrand}>
      <BrandLogo tone="dark" height={28} />
      <span className={styles.labName} title={labName}>
        {labName}
      </span>
    </span>
  );
}
