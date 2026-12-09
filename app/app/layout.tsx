import type { Metadata, Viewport } from "next";
import { inter } from "../fonts/fonts";
import { getAppContext, PAUSED_MESSAGE } from "@/lib/app/context";
import AppTopBar from "./components/AppTopBar";
import styles from "./ui.module.css";

export const metadata: Metadata = {
  title: "OpenDesk",
  robots: { index: false, follow: false },
};

export const viewport: Viewport = {
  width: "device-width",
  initialScale: 1,
  viewportFit: "cover",
  themeColor: "#FFFFFF",
};

export default async function AppLayout({ children }: { children: React.ReactNode }) {
  const { supabase, user, lab, fullName } = await getAppContext();
  // "Internal" in the menu for OpenDesk staff only.
  const { data: staffRole } = await supabase.rpc("my_platform_role");
  return (
    <div className={`${inter.variable} ${styles.app}`}>
      <AppTopBar labName={lab?.name ?? null} userName={fullName} email={user.email ?? null} isStaff={!!staffRole} />
      {lab?.status === "paused" && (
        <p role="status" className={`${styles.notice} ${styles.noticeAmber}`} style={{ margin: 0, borderRadius: 0, textAlign: "center" }}>
          {PAUSED_MESSAGE}
        </p>
      )}
      {children}
    </div>
  );
}
