"use client";

// The hold-to-talk key for this computer (saved in this browser). Any key
// works, including a USB foot pedal that acts as a key.

import { useEffect, useState } from "react";
import { DEFAULT_HOLD_KEY, getHoldKey, keyLabel, setHoldKey } from "@/lib/app/holdToTalk";
import styles from "../ui.module.css";

export default function HoldKeySetting() {
  const [code, setCode] = useState(DEFAULT_HOLD_KEY);
  const [listening, setListening] = useState(false);

  useEffect(() => setCode(getHoldKey()), []);

  useEffect(() => {
    if (!listening) return;
    const onKey = (e: KeyboardEvent) => {
      if (["Shift", "Control", "Alt", "Meta"].includes(e.key)) return;
      e.preventDefault();
      if (e.code === "Escape") return setListening(false);
      setHoldKey(e.code);
      setCode(e.code);
      setListening(false);
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, [listening]);

  return (
    <>
      <h2 className={styles.groupLabel}>This computer</h2>
      <div className={styles.group}>
        <div className={styles.switchRow}>
          <span id="hold-key-label">
            Hold-to-talk key
            <span className={styles.rowSub} style={{ display: "block", whiteSpace: "normal" }} aria-live="polite">
              {listening ? "Press the key or foot pedal now (Esc to cancel)…" : keyLabel(code)}
            </span>
          </span>
          <span style={{ display: "flex", gap: 4 }}>
            {code !== DEFAULT_HOLD_KEY && !listening && (
              <button
                type="button"
                className={styles.textButton}
                style={{ fontSize: 15 }}
                onClick={() => {
                  setHoldKey(DEFAULT_HOLD_KEY);
                  setCode(DEFAULT_HOLD_KEY);
                }}
              >
                Reset
              </button>
            )}
            <button
              type="button"
              className={`${styles.textButton} ${styles.textButtonStrong}`}
              aria-describedby="hold-key-label"
              onClick={() => setListening((l) => !l)}
            >
              {listening ? "Cancel" : "Change"}
            </button>
          </span>
        </div>
      </div>
      <p className={styles.groupFooter}>
        On a computer, hold this key (when not typing) to dictate, and let go to process. Saved on this computer only.
      </p>
    </>
  );
}
