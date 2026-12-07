import type { Metadata, Viewport } from "next";
import { inter } from "../fonts/fonts";
import { getAppContext, PAUSED_MESSAGE } from "@/lib/app/context";
import styles from "./ui.module.css";


export const metadata: Metadata = {
  title: "OpenDesk",
  robots: { index: false, follow: false },
};

export const viewport: Viewport = {
  width: "device-width",
  initialScale: 1,
  viewportFit: "cover",
  themeColor: "#F2F2F7",
};

export default async function AppLayout({ children }: { children: React.ReactNode }) {
  const { lab } = await getAppContext();
  return (
    <div className={`${inter.variable} ${styles.app}`}>
      {lab?.status === "paused" && (
        <p role="status" className={`${styles.notice} ${styles.noticeAmber}`} style={{ margin: 0, borderRadius: 0, textAlign: "center" }}>
          {PAUSED_MESSAGE}
        </p>
      )}
      {children}
    </div>
  );
}
