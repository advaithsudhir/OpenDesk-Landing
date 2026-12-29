import { notFound } from "next/navigation";
import styles from "../../app/ui.module.css";
import { inter } from "../../fonts/fonts";
import { WeeklyEditSummaryPreview } from "../previews";

export const dynamic = "force-dynamic";
export const metadata = { title: "Preview — Weekly edit summary", robots: { index: false, follow: false } };

// The internal console's weekly edit summary panel, with made-up counts only.
// OPENDESK_PREVIEW=1 only.
export default function WeeklyEditSummaryPreviewPage() {
  if (process.env.OPENDESK_PREVIEW !== "1") notFound();
  return (
    <div className={`${inter.variable} ${styles.app}`}>
      <div style={{ maxWidth: 760, margin: "0 auto", padding: 24 }}>
        <h2 className={styles.h2} style={{ marginTop: 0 }}>
          Weekly edit summary
        </h2>
        <WeeklyEditSummaryPreview />
      </div>
    </div>
  );
}
