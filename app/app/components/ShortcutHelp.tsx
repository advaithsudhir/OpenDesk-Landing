"use client";

import { useCallback } from "react";
import styles from "../ui.module.css";
import Sheet from "./Sheet";

const SHORTCUTS: [string[], string][] = [
  [["J"], "Next suggestion or issue"],
  [["K"], "Previous suggestion or issue"],
  [["Tab"], "Accept the current suggestion"],
  [["Esc"], "Keep as said (reject the current suggestion)"],
  [["E"], "Correct the selected word or phrase"],
  [["Ctrl", "Z"], "Undo the last change (in a text box with no unsaved typing: undo that section)"],
  [["Ctrl", "Enter"], "Approve and email (when allowed); in a text box: save"],
  [["/"], "Search cases"],
  [["?"], "Show or hide this help"],
];

export default function ShortcutHelp({ holdKeyName, onClose }: { holdKeyName: string; onClose: () => void }) {
  const close = useCallback(() => onClose(), [onClose]);
  return (
    <Sheet
      title="Keyboard shortcuts"
      onEscape={close}
      left={
        <button type="button" className={styles.textButton} onClick={close}>
          Close
        </button>
      }
    >
      <dl className={styles.group} style={{ margin: 0 }}>
        {[...SHORTCUTS, [[holdKeyName], "Hold to dictate, release to process"] as [string[], string]].map(([keys, what]) => (
          <div key={what} className={styles.row} style={{ justifyContent: "space-between" }}>
            <dt style={{ display: "flex", gap: 4 }}>
              {keys.map((k) => (
                <kbd key={k} className={styles.kbd}>
                  {k}
                </kbd>
              ))}
            </dt>
            <dd style={{ margin: 0, textAlign: "right", fontSize: 15 }}>{what}</dd>
          </div>
        ))}
      </dl>
      <p className={styles.hint} style={{ margin: "12px 4px 0" }}>
        Shortcuts don&apos;t fire while you are typing in a box, except Ctrl+Z and Ctrl+Enter.
        The hold key can be changed in Settings (e.g. for a foot pedal).
      </p>
    </Sheet>
  );
}
