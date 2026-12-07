"use client";

import { useFormStatus } from "react-dom";
import styles from "../site/site.module.css";

/** A submit button that shows a busy label while its form is sending. */
export default function SubmitButton({ children, busyText, outline = false }: { children: React.ReactNode; busyText: string; outline?: boolean }) {
  const { pending } = useFormStatus();
  return (
    <button type="submit" className={`${outline ? styles.btnOutline : styles.btn} ${styles.btnLarge}`} disabled={pending} aria-busy={pending}>
      {pending ? busyText : children}
    </button>
  );
}
