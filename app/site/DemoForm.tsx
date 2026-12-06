"use client";

import { useEffect, useRef, useState } from "react";
import { CASE_VOLUMES } from "@/lib/site/demoRequest";
import styles from "./site.module.css";

export default function DemoForm() {
  const [state, setState] = useState<"idle" | "sending" | "sent">("idle");
  const [error, setError] = useState<string | null>(null);
  const started = useRef(0);
  const thanksRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    started.current = Date.now();
  }, []);
  useEffect(() => {
    if (state === "sent") thanksRef.current?.focus();
  }, [state]);

  const submit = async (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    setError(null);
    setState("sending");
    const data = Object.fromEntries(new FormData(e.currentTarget).entries());
    try {
      const res = await fetch("/api/demo-request", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ ...data, started: started.current }),
      });
      const json = (await res.json().catch(() => ({}))) as { error?: string };
      if (!res.ok) throw new Error(json.error ?? "Your request couldn't be sent. Please try again.");
      setState("sent");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Your request couldn't be sent. Please try again.");
      setState("idle");
    }
  };

  if (state === "sent") {
    return (
      <div className={styles.thanks} ref={thanksRef} tabIndex={-1} role="status">
        <h3 className={styles.h3}>Thank you.</h3>
        <p style={{ margin: 0, color: "var(--muted)" }}>
          We&apos;ve received your request and will be in touch soon to arrange a demo.
        </p>
      </div>
    );
  }

  return (
    <form className={styles.form} onSubmit={submit} noValidate={false} aria-describedby="demo-note">
      <label className={styles.field}>
        Your name
        <input className={styles.input} name="name" autoComplete="name" required maxLength={100} />
      </label>
      <label className={styles.field}>
        Lab name
        <input className={styles.input} name="lab" autoComplete="organization" required maxLength={150} />
      </label>
      <label className={styles.field}>
        City
        <input className={styles.input} name="city" autoComplete="address-level2" required maxLength={80} />
      </label>
      <label className={styles.field}>
        Phone
        <input className={styles.input} name="phone" type="tel" autoComplete="tel" inputMode="tel" required maxLength={30} />
      </label>
      <label className={styles.field}>
        Email
        <input className={styles.input} name="email" type="email" autoComplete="email" required maxLength={200} />
      </label>
      <label className={styles.field}>
        Cases per month
        <select className={styles.input} name="cases" required defaultValue="">
          <option value="" disabled>
            Choose…
          </option>
          {CASE_VOLUMES.map((v) => (
            <option key={v} value={v}>
              {v}
            </option>
          ))}
        </select>
      </label>
      {/* Hidden from people; bots fill it in. */}
      <div className={styles.honeypot} aria-hidden="true">
        <label>
          Website
          <input name="website" tabIndex={-1} autoComplete="off" />
        </label>
      </div>
      {error && (
        <p className={`${styles.formError} ${styles.formFull}`} role="alert">
          {error}
        </p>
      )}
      <div className={styles.formFull}>
        <button type="submit" className={`${styles.btn} ${styles.btnLarge}`} disabled={state === "sending"} style={{ width: "100%" }}>
          {state === "sending" ? "Sending…" : "Book a demo"}
        </button>
      </div>
      <p id="demo-note" className={`${styles.formNote} ${styles.formFull}`}>
        We use these details only to arrange your demo.
      </p>
    </form>
  );
}
