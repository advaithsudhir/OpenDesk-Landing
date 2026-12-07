"use client";

import { useState } from "react";
import styles from "../site/site.module.css";

/** A password input with Show / Hide. */
export default function PasswordField({
  id,
  name,
  label,
  autoComplete,
  minLength,
  hint,
  extra,
}: {
  id: string;
  name: string;
  label: string;
  autoComplete: "current-password" | "new-password";
  minLength?: number;
  hint?: string;
  /** Shown at the right of the label (e.g. "Forgot password?"). */
  extra?: React.ReactNode;
}) {
  const [shown, setShown] = useState(false);
  return (
    <div style={{ display: "grid", gap: 6 }}>
      <div className={styles.authRow}>
        <label htmlFor={id} style={{ color: "var(--navy)", fontSize: 14, fontWeight: 600 }}>
          {label}
        </label>
        {extra}
      </div>
      <div style={{ position: "relative" }}>
        <input
          id={id}
          className={styles.input}
          type={shown ? "text" : "password"}
          name={name}
          required
          minLength={minLength}
          autoComplete={autoComplete}
          aria-describedby={hint ? `${id}-hint` : undefined}
          style={{ paddingRight: 72 }}
        />
        <button
          type="button"
          className={styles.linkButton}
          onClick={() => setShown((s) => !s)}
          aria-label={shown ? "Hide password" : "Show password"}
          aria-pressed={shown}
          style={{ position: "absolute", right: 12, top: "50%", transform: "translateY(-50%)", textDecoration: "none" }}
        >
          {shown ? "Hide" : "Show"}
        </button>
      </div>
      {hint && (
        <p id={`${id}-hint`} style={{ margin: 0, color: "var(--muted)", fontSize: 13 }}>
          {hint}
        </p>
      )}
    </div>
  );
}
