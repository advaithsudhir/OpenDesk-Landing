"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { createClient } from "@/lib/supabase/client";
import styles from "../../site/site.module.css";

export default function VerifyForm({ next }: { next: string }) {
  const router = useRouter();
  const [code, setCode] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    const clean = code.replace(/\s+/g, "");
    if (!/^\d{6}$/.test(clean)) return setError("Enter the 6-digit code from your app.");
    setBusy(true);
    setError(null);
    const supabase = createClient();
    const { data: factors, error: listError } = await supabase.auth.mfa.listFactors();
    const factor = factors?.totp?.find((f) => f.status === "verified");
    if (listError || !factor) {
      setBusy(false);
      return setError("No authenticator app is set up for this account. Contact OpenDesk support.");
    }
    const { error: verifyError } = await supabase.auth.mfa.challengeAndVerify({ factorId: factor.id, code: clean });
    if (verifyError) {
      setBusy(false);
      return setError(
        verifyError.status === 429 ? "Too many tries. Wait a minute and try again." : "That code didn't work. Check the time on your phone and try the newest code."
      );
    }
    router.replace(next);
    router.refresh();
  };

  const signOut = async () => {
    await createClient().auth.signOut();
    router.replace("/login");
  };

  return (
    <form onSubmit={submit} className={styles.authForm}>
      <label className={styles.field}>
        6-digit code
        <input
          className={styles.input}
          inputMode="numeric"
          autoComplete="one-time-code"
          pattern="[0-9 ]*"
          maxLength={7}
          value={code}
          onChange={(e) => setCode(e.target.value)}
          autoFocus
          style={{ fontSize: 22, letterSpacing: "0.2em" }}
        />
      </label>
      {error && (
        <p className={styles.formError} role="alert">
          {error}
        </p>
      )}
      <button className={`${styles.btn} ${styles.btnLarge}`} type="submit" disabled={busy} aria-busy={busy}>
        {busy ? "Checking…" : "Continue"}
      </button>
      <button type="button" className={styles.linkButton} onClick={signOut}>
        Use a different account
      </button>
    </form>
  );
}
