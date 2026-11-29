import Link from "next/link";
import LogoutButton from "./LogoutButton";
import { ink, sage, sageDeep, stone, line } from "../theme";

const navItems = [
  { href: "/app", label: "Cases", key: "cases" },
  { href: "/app/templates", label: "Templates", key: "templates" },
  { href: "/app/settings", label: "Settings", key: "settings" },
] as const;

export type NavKey = (typeof navItems)[number]["key"];

export default function AppHeader({ active, labName }: { active: NavKey; labName: string | null }) {
  return (
    <header
      style={{
        display: "flex",
        alignItems: "center",
        justifyContent: "space-between",
        padding: "20px 32px",
        borderBottom: `1px solid ${line}`,
        gap: 16,
        flexWrap: "wrap",
      }}
    >
      <div style={{ display: "flex", alignItems: "center", gap: 24, flexWrap: "wrap" }}>
        <div style={{ display: "flex", alignItems: "baseline", gap: 16 }}>
          <Link href="/app" style={{ fontSize: 17, color: ink, letterSpacing: "0.01em", textDecoration: "none" }}>
            open<span style={{ color: sage }}>•</span>desk
          </Link>
          {labName && (
            <span style={{ fontSize: 13, color: stone, borderLeft: `1px solid ${line}`, paddingLeft: 16 }}>
              {labName}
            </span>
          )}
        </div>
        <nav style={{ display: "flex", flexWrap: "wrap", gap: 4 }}>
          {navItems.map((item) => (
            <Link
              key={item.key}
              href={item.href}
              style={{
                fontSize: 13.5,
                fontWeight: 600,
                padding: "8px 12px",
                borderRadius: 6,
                textDecoration: "none",
                color: active === item.key ? sageDeep : stone,
                background: active === item.key ? "rgba(124,152,133,.14)" : "transparent",
              }}
            >
              {item.label}
            </Link>
          ))}
        </nav>
      </div>
      <LogoutButton />
    </header>
  );
}
