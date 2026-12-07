"use client";

import { useRouter } from "next/navigation";
import { useCallback, useEffect, useState } from "react";
import { createClient } from "@/lib/supabase/client";
import styles from "../../site/site.module.css";

type Enrolling = { factorId: string; qr: string; secret: string };

export default function TwoStepSetup({ mustKeep, next }: { mustKeep: boolean; next: string }) {
  const router = useRouter();
  const [state, setState] = useState<"loading" | "off" | "on">("loading");
  const [factorId, setFactorId] = useState<string | null>(null);
  const [enrolling, setEnrolling] = useState<Enrolling | null>(null);
  const [code, setCode] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState<string | null>(null);

  const load = useCallback(async () => {
    const { data } = await createClient().auth.mfa.listFactors();
    const verified = data?.totp?.find((f) => f.status === "verified");
    setFactorId(verified?.id ?? null);
    setState(verified ? "on" : "off");
  }, []);
  useEffect(() => {
    void load();
  }, [load]);

  const start = async () => {
    setBusy(true);
    setError(null);
    const supabase = createClient();
    // Leftover unfinished set-ups would block a new one.
    const { data } = await supabase.auth.mfa.listFactors();
    for (const f of data?.all ?? []) if (f.status !== "verified") await supabase.auth.mfa.unenroll({ factorId: f.id });
    const { data: e, error: err } = await supabase.auth.mfa.enroll({ factorType: "totp", friendlyName: `OpenDesk ${new Date().toISOString().slice(0, 10)}` });
    setBusy(false);
    if (err || !e) return setError("Two-step login couldn't be started. Please try again.");
    setEnrolling({ factorId: e.id, qr: e.totp.qr_code, secret: e.totp.secret });
  };

  const confirm = async (ev: React.FormEvent) => {
    ev.preventDefault();
    if (!enrolling) return;
    const clean = code.replace(/\s+/g, "");
    if (!/^\d{6}$/.test(clean)) return setError("Enter the 6-digit code from your app.");
    setBusy(true);
    setError(null);
    const { error: err } = await createClient().auth.mfa.challengeAndVerify({ factorId: enrolling.factorId, code: clean });
    setBusy(false);
    if (err) return setError("That code didn't work. Check the time on your phone and try the newest code.");
    setEnrolling(null);
    setCode("");
    setDone("Two-step login is on. You'll be asked for a code each time you log in.");
    await load();
    router.refresh();
  };

  const turnOff = async () => {
    if (!factorId || mustKeep) return;
    if (!window.confirm("Turn off two-step login? You'll log in with your password only.")) return;
    setBusy(true);
    setError(null);
    const { error: err } = await createClient().auth.mfa.unenroll({ factorId });
    setBusy(false);
    if (err) return setError("It couldn't be turned off. Log out and in again (with your code), then try again.");
    setDone("Two-step login is off.");
    await load();
    router.refresh();
  };

  if (state === "loading") return <p className={styles.status}>Checking…</p>;

  return (
    <div className={styles.authForm}>
      {done && (
        <p className={styles.status} role="status">
          {done}
        </p>
      )}
      {error && (
        <p className={styles.formError} role="alert">
          {error}
        </p>
      )}

      {state === "on" && (
        <>
          <p style={{ margin: 0 }}>
            <strong>On.</strong> Your account asks for a code from your authenticator app after your password.
          </p>
          {mustKeep ? (
            <p style={{ margin: 0, color: "var(--muted)", fontSize: 14 }}>OpenDesk staff must keep two-step login on.</p>
          ) : (
            <button type="button" className={`${styles.btnOutline} ${styles.btnLarge}`} onClick={turnOff} disabled={busy}>
              {busy ? "Turning off…" : "Turn off two-step login"}
            </button>
          )}
          <a href={next} className={`${styles.btn} ${styles.btnLarge}`}>
            Continue
          </a>
        </>
      )}

      {state === "off" && !enrolling && (
        <button type="button" className={`${styles.btn} ${styles.btnLarge}`} onClick={start} disabled={busy} aria-busy={busy}>
          {busy ? "Starting…" : "Set up two-step login"}
        </button>
      )}

      {enrolling && (
        <form onSubmit={confirm} className={styles.authForm}>
          <ol style={{ margin: 0, paddingLeft: 20, display: "grid", gap: 8, fontSize: 15 }}>
            <li>Open your authenticator app and scan this code.</li>
            <li>Type the 6-digit code it shows.</li>
          </ol>
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src={enrolling.qr} alt="QR code to add OpenDesk to your authenticator app" width={184} height={184} style={{ background: "#fff", border: "1px solid var(--border)", borderRadius: 12, padding: 8 }} />
          <p style={{ margin: 0, color: "var(--muted)", fontSize: 13, overflowWrap: "anywhere" }}>
            Can&apos;t scan? Enter this key in the app: <code>{enrolling.secret}</code>
          </p>
          <label className={styles.field}>
            6-digit code
            <input className={styles.input} inputMode="numeric" autoComplete="one-time-code" maxLength={7} value={code} onChange={(e) => setCode(e.target.value)} autoFocus />
          </label>
          <button className={`${styles.btn} ${styles.btnLarge}`} type="submit" disabled={busy} aria-busy={busy}>
            {busy ? "Checking…" : "Turn on two-step login"}
          </button>
        </form>
      )}
    </div>
  );
}
