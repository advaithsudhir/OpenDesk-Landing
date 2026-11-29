import type { Metadata } from "next";
import PlaceholderPage from "../PlaceholderPage";

export const metadata: Metadata = {
  title: "Settings — OpenDesk",
  robots: { index: false, follow: false },
};

export default function SettingsPage() {
  return <PlaceholderPage active="settings" heading="Settings" body="Nothing to configure yet." />;
}
