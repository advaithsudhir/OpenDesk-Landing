import Link from "next/link";
import styles from "../ui.module.css";
import { CasesIcon, SettingsIcon, TemplatesIcon } from "./Icons";

const TABS = [
  { key: "cases", href: "/app", label: "Cases", Icon: CasesIcon },
  { key: "templates", href: "/app/templates", label: "Templates", Icon: TemplatesIcon },
  { key: "settings", href: "/app/settings", label: "Settings", Icon: SettingsIcon },
] as const;

export type TabKey = (typeof TABS)[number]["key"];

export default function TabBar({ active }: { active: TabKey }) {
  return (
    <nav className={styles.tabBar} aria-label="Main">
      {TABS.map(({ key, href, label, Icon }) => (
        <Link
          key={key}
          href={href}
          className={`${styles.tab} ${active === key ? styles.tabActive : ""}`}
          aria-current={active === key ? "page" : undefined}
        >
          <Icon />
          {label}
        </Link>
      ))}
    </nav>
  );
}
