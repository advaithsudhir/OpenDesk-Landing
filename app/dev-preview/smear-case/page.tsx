import { notFound } from "next/navigation";
import AppTopBar from "../../app/components/AppTopBar";
import styles from "../../app/ui.module.css";
import { inter } from "../../fonts/fonts";
import { SmearCasePreview } from "../previews";

export const dynamic = "force-dynamic";
export const metadata = { title: "Preview — Smear case", robots: { index: false, follow: false } };

// A peripheral-smear case page with made-up content. OPENDESK_PREVIEW=1 only.
export default function SmearCasePreviewPage() {
  if (process.env.OPENDESK_PREVIEW !== "1") notFound();
  return (
    <div className={`${inter.variable} ${styles.app}`}>
      <AppTopBar labName="Made-up Test Lab" userName="Dr Test" email="test@example.test" isStaff={false} pathnameOverride="/app/cases/c-test" />
      <SmearCasePreview />
    </div>
  );
}
