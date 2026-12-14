"use client";

import { useRouter } from "next/navigation";
import { useActionState, useEffect } from "react";
import { setMyName, type NameState } from "../actions";
import styles from "../../site/site.module.css";

const initial: NameState = { error: null };

export default function NameForm({ current, next }: { current: string; next: string }) {
  const router = useRouter();
  const [state, action, pending] = useActionState(setMyName, initial);

  useEffect(() => {
    if (state.saved) {
      router.replace(next);
      router.refresh();
    }
  }, [state.saved, next, router]);

  return (
    <form action={action} className={styles.authForm}>
      <label className={styles.field}>
        Display name
        <input className={styles.input} name="name" required maxLength={100} autoComplete="name" defaultValue={current} autoFocus />
      </label>
      {state.error && (
        <p className={styles.formError} role="alert">
          {state.error}
        </p>
      )}
      <button className={`${styles.btn} ${styles.btnLarge}`} type="submit" disabled={pending} aria-busy={pending}>
        {pending ? "Saving…" : "Save name"}
      </button>
    </form>
  );
}
