"use client";

import { useActionState } from "react";
import { setNewPassword, type ResetState } from "../login/actions";
import PasswordField from "../login/PasswordField";
import styles from "../site/site.module.css";

const initial: ResetState = { error: null };

export default function ResetForm() {
  const [state, action, pending] = useActionState(setNewPassword, initial);
  return (
    <form action={action} className={styles.authForm}>
      <PasswordField id="new-password" name="password" label="New password" autoComplete="new-password" minLength={8} hint="At least 8 characters." />
      <PasswordField id="confirm-password" name="confirm" label="Type it again" autoComplete="new-password" minLength={8} />
      {state.error && (
        <p className={styles.formError} role="alert">
          {state.error}
        </p>
      )}
      <button className={`${styles.btn} ${styles.btnLarge}`} type="submit" disabled={pending} aria-busy={pending}>
        {pending ? "Saving…" : "Save and continue"}
      </button>
    </form>
  );
}
