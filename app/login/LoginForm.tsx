"use client";

import Link from "next/link";
import { useActionState, useState } from "react";
import { login, sendPasswordReset, sendSignInLink, type LinkState, type LoginState } from "./actions";
import styles from "../site/site.module.css";

const initialState: LoginState = { error: null };
const initialLink: LinkState = { error: null, sent: false };

export default function LoginForm({ linkFailed = false, startForgot = false }: { linkFailed?: boolean; startForgot?: boolean }) {
  const [mode, setMode] = useState<"login" | "forgot">(startForgot ? "forgot" : "login");
  const [state, formAction, pending] = useActionState(login, initialState);
  const [linkState, linkAction, linkPending] = useActionState(sendSignInLink, initialLink);
  const [resetState, resetAction, resetPending] = useActionState(sendPasswordReset, initialLink);
  const busy = pending || linkPending || resetPending;

  if (mode === "forgot") {
    return (
      <form action={resetAction} className={styles.authForm}>
        <p style={{ margin: 0, color: "var(--muted)", fontSize: 15 }}>
          Enter your email and we&apos;ll send a link to set a new password.
        </p>
        <label className={styles.field}>
          Email
          <input className={styles.input} type="email" name="email" required autoComplete="email" autoFocus />
        </label>
        {resetState.error && (
          <p className={styles.formError} role="alert">
            {resetState.error}
          </p>
        )}
        {resetState.sent && (
          <p className={styles.status} role="status">
            If that address has an account, a reset link is on its way. Open it on this device.
          </p>
        )}
        <button className={`${styles.btn} ${styles.btnLarge}`} type="submit" disabled={resetPending}>
          {resetPending ? "Sending…" : "Email me a reset link"}
        </button>
        <button type="button" className={styles.linkButton} onClick={() => setMode("login")}>
          Back to log in
        </button>
      </form>
    );
  }

  return (
    <form action={formAction} className={styles.authForm}>
      <label className={styles.field}>
        Email
        <input className={styles.input} type="email" name="email" required autoComplete="email" autoFocus />
      </label>
      <div style={{ display: "grid", gap: 6 }}>
        <div className={styles.authRow}>
          <label htmlFor="password" style={{ color: "var(--navy)", fontSize: 14, fontWeight: 600 }}>
            Password
          </label>
          <button type="button" className={styles.linkButton} onClick={() => setMode("forgot")}>
            Forgot password?
          </button>
        </div>
        <input id="password" className={styles.input} type="password" name="password" required autoComplete="current-password" />
      </div>

      {linkFailed && !state.error && !linkState.sent && (
        <p className={styles.formError} role="alert">
          That link didn&apos;t work or has expired. Request a new one, or log in with your password.
        </p>
      )}
      {(state.error || linkState.error) && (
        <p className={styles.formError} role="alert">
          {state.error ?? linkState.error}
        </p>
      )}
      {linkState.sent && (
        <p className={styles.status} role="status">
          Check your email. If that address has an account, a sign-in link is on its way. Open it on this device.
        </p>
      )}

      <button className={`${styles.btn} ${styles.btnLarge}`} type="submit" disabled={busy}>
        {pending ? "Logging in…" : "Log in"}
      </button>
      <div className={styles.divider}>or</div>
      <button className={`${styles.btnOutline} ${styles.btnLarge}`} type="submit" formAction={linkAction} formNoValidate disabled={busy}>
        {linkPending ? "Sending…" : "Email me a sign-in link instead"}
      </button>
      <p className={styles.authFoot}>
        Don&apos;t have an account? <Link href="/#contact" className={styles.textLink}>Book a demo</Link>
      </p>
    </form>
  );
}
