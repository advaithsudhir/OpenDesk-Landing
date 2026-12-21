import { notFound } from "next/navigation";
import styles from "../../app/ui.module.css";
import { inter } from "../../fonts/fonts";
import { ConfirmPreview } from "../previews";

export const dynamic = "force-dynamic";
export const metadata = { title: "Preview — Confirm smear", robots: { index: false, follow: false } };

// The confirm screen for a smear: type switch, Fill normal smear, chips.
export default function ConfirmPreviewPage() {
  if (process.env.OPENDESK_PREVIEW !== "1") notFound();
  return (
    <div className={`${inter.variable} ${styles.app}`}>
      <ConfirmPreview />
    </div>
  );
}
