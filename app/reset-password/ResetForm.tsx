"use client";

import { useActionState } from "react";
import { setNewPassword, type ResetState } from "../login/actions";
import styles from "../site/site.module.css";

const initial: ResetState = { error: null };

export default function ResetForm() {
  const [state, action, pending] = useActionState(setNewPassword, initial);
  return (
    <form action={action} className={styles.authForm}>
      <label className={styles.field}>
        New password
        <input className={styles.input} type="password" name="password" required minLength={8} autoComplete="new-password" autoFocus />
      </label>
      <label className={styles.field}>
        Type it again
        <input className={styles.input} type="password" name="confirm" required minLength={8} autoComplete="new-password" />
      </label>
      {state.error && (
        <p className={styles.formError} role="alert">
          {state.error}
        </p>
      )}
      <button className={`${styles.btn} ${styles.btnLarge}`} type="submit" disabled={pending}>
        {pending ? "Saving…" : "Save and continue"}
      </button>
    </form>
  );
}
