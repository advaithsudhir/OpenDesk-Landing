"use client";

import { useActionState } from "react";
import { login, sendSignInLink, type LinkState, type LoginState } from "./actions";
import styles from "../auth.module.css";

const initialState: LoginState = { error: null };
const initialLink: LinkState = { error: null, sent: false };

export default function LoginForm({ linkFailed = false }: { linkFailed?: boolean }) {
  const [state, formAction, pending] = useActionState(login, initialState);
  const [linkState, linkAction, linkPending] = useActionState(sendSignInLink, initialLink);

  return (
    <form action={formAction} style={{ display: "flex", flexDirection: "column", gap: 20 }}>
      <label className={styles.label}>
        Email
        <input
          className={styles.field}
          type="email"
          name="email"
          required
          autoComplete="email"
          autoFocus
        />
      </label>
      <label className={styles.label}>
        Password
        <input
          className={styles.field}
          type="password"
          name="password"
          required
          autoComplete="current-password"
        />
      </label>

      {linkFailed && !state.error && !linkState.sent && (
        <div className={styles.error} role="alert">
          That sign-in link didn&apos;t work or has expired. Request a new one, or log in with your password.
        </div>
      )}
      {(state.error || linkState.error) && (
        <div className={styles.error} role="alert">
          {state.error ?? linkState.error}
        </div>
      )}
      {linkState.sent && (
        <div role="status" style={{ fontSize: 14, lineHeight: 1.5 }}>
          Check your email. If that address has an account, a sign-in link is on its way. Open it on this device.
        </div>
      )}

      <button className={styles.btn} type="submit" disabled={pending || linkPending}>
        {pending ? "Logging in…" : "Log in"}
      </button>
      <button
        className={styles.link}
        type="submit"
        formAction={linkAction}
        formNoValidate
        disabled={pending || linkPending}
        style={{ background: "none", border: 0, padding: 0, cursor: "pointer", fontSize: 14, alignSelf: "center" }}
      >
        {linkPending ? "Sending…" : "Email me a sign-in link instead"}
      </button>
    </form>
  );
}
