import { notFound } from "next/navigation";
import styles from "../../app/ui.module.css";
import { inter } from "../../fonts/fonts";
import { TypePickerPreview } from "../previews";

export const dynamic = "force-dynamic";
export const metadata = { title: "Preview — Type picker", robots: { index: false, follow: false } };

// The report-type picker cards (all five types). OPENDESK_PREVIEW=1 only.
export default function TypePickerPreviewPage() {
  if (process.env.OPENDESK_PREVIEW !== "1") notFound();
  return (
    <div className={`${inter.variable} ${styles.app}`}>
      <TypePickerPreview />
    </div>
  );
}
