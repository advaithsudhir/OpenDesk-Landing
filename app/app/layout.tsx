import type { Metadata, Viewport } from "next";
import { Inter } from "next/font/google";
import styles from "./ui.module.css";

const inter = Inter({ subsets: ["latin"], variable: "--font-inter", display: "swap" });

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

export default function AppLayout({ children }: { children: React.ReactNode }) {
  return <div className={`${inter.variable} ${styles.app}`}>{children}</div>;
}
