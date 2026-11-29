import type { Metadata } from "next";
import PlaceholderPage from "./PlaceholderPage";

export const metadata: Metadata = {
  title: "Cases — OpenDesk",
  robots: { index: false, follow: false },
};

export default function CasesPage() {
  return <PlaceholderPage active="cases" heading="Cases" body="No cases yet." />;
}
