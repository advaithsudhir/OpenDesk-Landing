"use client";

import { useState } from "react";
import site from "../../../site/site.module.css";
import { updateLab } from "../../actions";
import styles from "../../internal.module.css";

export default function LabControls({ labId, status, plan, caseLimit, trialEndsAt }: { labId: string; status: string; plan: string; caseLimit: string; trialEndsAt: string }) {
  const [p, setP] = useState(plan);
  const [limit, setLimit] = useState(caseLimit);
  const [trial, setTrial] = useState(trialEndsAt);
  const [busy, setBusy] = useState<string | null>(null);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);

  const run = async (key: string, patch: Parameters<typeof updateLab>[1], ok: string) => {
    setBusy(key);
    setMsg(null);
    const r = await updateLab(labId, patch);
    setBusy(null);
    setMsg(r.ok ? { ok: true, text: ok } : { ok: false, text: r.error });
  };

  return (
    <div style={{ display: "grid", gap: 14 }}>
      <div className={styles.formGrid}>
        <label className={site.field}>
          Plan
          <input className={site.input} value={p} onChange={(e) => setP(e.target.value)} />
        </label>
        <label className={site.field}>
          Monthly case limit
          <input className={site.input} inputMode="numeric" value={limit} onChange={(e) => setLimit(e.target.value)} />
        </label>
        <label className={site.field}>
          Trial ends
          <input className={site.input} type="date" value={trial} onChange={(e) => setTrial(e.target.value)} />
        </label>
      </div>
      <div className={styles.row}>
        <button type="button" className={site.btn} disabled={!!busy} onClick={() => run("plan", { plan: p, case_limit: limit, trial_ends_at: trial }, "Plan saved.")}>
          {busy === "plan" ? "Saving…" : "Save plan"}
        </button>
        {status === "trial" && (
          <button type="button" className={site.btnOutline} disabled={!!busy} onClick={() => run("active", { status: "active" }, "Now active.")}>
            Mark active
          </button>
        )}
        {status !== "paused" ? (
          <button
            type="button"
            className={site.btnOutline}
            disabled={!!busy}
            onClick={() => {
              if (window.confirm("Pause this lab? Its people can still log in and view cases, but can't dictate or send reports.")) {
                void run("pause", { status: "paused" }, "Paused.");
              }
            }}
          >
            {busy === "pause" ? "Pausing…" : "Pause lab"}
          </button>
        ) : (
          <button type="button" className={site.btn} disabled={!!busy} onClick={() => run("resume", { status: "active" }, "Reactivated.")}>
            {busy === "resume" ? "Reactivating…" : "Reactivate lab"}
          </button>
        )}
      </div>
      {msg && (
        <p className={msg.ok ? styles.ok : styles.bad} role={msg.ok ? "status" : "alert"} style={{ margin: 0 }}>
          {msg.text}
        </p>
      )}
    </div>
  );
}
