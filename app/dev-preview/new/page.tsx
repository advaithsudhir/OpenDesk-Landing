import { notFound } from "next/navigation";
import styles from "../../app/ui.module.css";
import { inter } from "../../fonts/fonts";
import { NewCasePreview } from "../previews";

export const dynamic = "force-dynamic";
export const metadata = { title: "Preview — New case", robots: { index: false, follow: false } };

// The report-type switch at the top of the recording sheet. OPENDESK_PREVIEW=1 only.
export default function NewCasePreviewPage() {
  if (process.env.OPENDESK_PREVIEW !== "1") notFound();
  return (
    <div className={`${inter.variable} ${styles.app}`}>
      <NewCasePreview />
    </div>
  );
}
