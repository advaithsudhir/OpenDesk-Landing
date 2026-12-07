"use client";

import { useActionState } from "react";
import PasswordField from "../login/PasswordField";
import styles from "../site/site.module.css";
import { finishInvite, type AcceptState } from "./actions";

const initial: AcceptState = { error: null };

export default function FinishForm({ defaultName }: { defaultName: string }) {
  const [state, action, pending] = useActionState(finishInvite, initial);
  return (
    <form action={action} className={styles.authForm}>
      <label className={styles.field}>
        Your name
        <input className={styles.input} name="name" required maxLength={100} autoComplete="name" defaultValue={defaultName} autoFocus />
      </label>
      <PasswordField id="new-password" name="password" label="Choose a password" autoComplete="new-password" minLength={8} hint="At least 8 characters." />
      {state.error && (
        <p className={styles.formError} role="alert">
          {state.error}
        </p>
      )}
      <button type="submit" className={`${styles.btn} ${styles.btnLarge}`} disabled={pending}>
        {pending ? "Saving…" : "Join and continue"}
      </button>
    </form>
  );
}
