import type { Metadata } from "next";
import PlaceholderPage from "../PlaceholderPage";

export const metadata: Metadata = {
  title: "Templates — OpenDesk",
  robots: { index: false, follow: false },
};

export default function TemplatesPage() {
  return <PlaceholderPage active="templates" heading="Templates" body="No templates yet." />;
}
