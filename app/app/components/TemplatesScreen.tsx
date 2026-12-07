"use client";

import { useRouter } from "next/navigation";
import { useCallback, useState } from "react";
import { ApiError, sendJson } from "@/lib/app/api";
import { SECTION_LABELS, SECTION_ORDER, type SectionKey } from "@/lib/app/format";
import styles from "../ui.module.css";
import AppBrand from "./AppBrand";
import { ChevronRight, PlusIcon } from "./Icons";
import Sheet from "./Sheet";

export type TemplateRow = {
  id: string;
  name: string;
  trigger_phrases: string[];
  section_key: SectionKey;
  body: string;
};

type Editing = { mode: "new" } | { mode: "edit"; template: TemplateRow } | { mode: "view"; template: TemplateRow };

export default function TemplatesScreen({
  templates,
  labName,
  canEdit,
  loadFailed,
}: {
  templates: TemplateRow[];
  labName: string;
  canEdit: boolean;
  loadFailed: boolean;
}) {
  const [open, setOpen] = useState<Editing | null>(null);

  return (
    <main className={styles.page}>
      <div className={styles.topBar}>
        <AppBrand labName={labName} />
        {canEdit && (
          <button type="button" className={styles.iconButton} onClick={() => setOpen({ mode: "new" })} aria-label="New template">
            <PlusIcon />
          </button>
        )}
      </div>
      <h1 className={styles.largeTitle}>Templates</h1>
      <p className={styles.hint} style={{ margin: "0 4px" }}>
        Standard paragraphs. Say a template&apos;s phrase while dictating, then the values for its blanks.
      </p>

      {loadFailed && <p className={styles.error}>The templates couldn&apos;t be loaded. Reload the page to try again.</p>}

      {templates.length === 0 ? (
        <p className={styles.empty}>{canEdit ? "No templates yet. Tap + to add one." : "No templates yet."}</p>
      ) : (
        <div className={styles.group} style={{ marginTop: 20 }}>
          {templates.map((t) => (
            <button
              key={t.id}
              type="button"
              className={styles.row}
              onClick={() => setOpen(canEdit ? { mode: "edit", template: t } : { mode: "view", template: t })}
            >
              <div className={styles.rowMain}>
                <div className={styles.rowTitle}>{t.name}</div>
                <div className={styles.rowSub}>{SECTION_LABELS[t.section_key]}</div>
                <div className={styles.rowSub}>
                  {t.trigger_phrases.length ? t.trigger_phrases.map((p) => `“${p}”`).join(", ") : "No phrases"}
                </div>
              </div>
              <span className={styles.chevron}>
                <ChevronRight />
              </span>
            </button>
          ))}
        </div>
      )}
      {!canEdit && <p className={styles.groupFooter}>Only doctors and admins can change templates.</p>}

      {open && <TemplateSheet editing={open} onClose={() => setOpen(null)} />}
    </main>
  );
}

function TemplateSheet({ editing, onClose }: { editing: Editing; onClose: () => void }) {
  const router = useRouter();
  const t = editing.mode === "new" ? null : editing.template;
  const readOnly = editing.mode === "view";
  const [name, setName] = useState(t?.name ?? "");
  const [section, setSection] = useState<SectionKey>(t?.section_key ?? "macroscopy");
  const [phrases, setPhrases] = useState(t?.trigger_phrases.join(", ") ?? "");
  const [body, setBody] = useState(t?.body ?? "");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const close = useCallback(() => onClose(), [onClose]);
  const triggerList = phrases
    .split(",")
    .map((p) => p.trim().toLowerCase())
    .filter(Boolean);
  const blanks = [...new Set([...body.matchAll(/\[([^\[\]]+)\]/g)].map((m) => m[1].trim()))];
  const valid = name.trim() && body.trim() && triggerList.length > 0;

  const run = async (fn: () => Promise<unknown>) => {
    setBusy(true);
    setError(null);
    try {
      await fn();
      router.refresh();
      onClose();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Couldn't reach the server. Check your connection.");
      setBusy(false);
    }
  };

  const save = () =>
    run(() => {
      const fields = { name: name.trim(), section_key: section, trigger_phrases: triggerList, body: body.trim() };
      return t ? sendJson("/api/templates", "PATCH", { id: t.id, ...fields }) : sendJson("/api/templates", "POST", fields);
    });

  const remove = () => {
    if (t && window.confirm(`Delete the template “${t.name}”?`)) run(() => sendJson("/api/templates", "DELETE", { id: t.id }));
  };

  return (
    <Sheet
      title={editing.mode === "new" ? "New template" : readOnly ? "Template" : "Edit template"}
      full
      onEscape={close}
      left={
        <button type="button" className={styles.textButton} onClick={close}>
          {readOnly ? "Close" : "Cancel"}
        </button>
      }
      right={
        readOnly ? null : (
          <button type="button" className={`${styles.textButton} ${styles.textButtonStrong}`} onClick={save} disabled={!valid || busy}>
            {busy ? "Saving…" : "Save"}
          </button>
        )
      }
    >
      <div className={styles.group}>
        <div className={styles.fieldBlock}>
          <label htmlFor="tpl-name" className={styles.fieldBlockLabel}>
            Name
          </label>
          <input id="tpl-name" className={styles.fieldBlockInput} value={name} onChange={(e) => setName(e.target.value)} disabled={readOnly} />
        </div>
        <div className={styles.fieldBlock}>
          <label htmlFor="tpl-section" className={styles.fieldBlockLabel}>
            Section
          </label>
          <select
            id="tpl-section"
            className={`${styles.select} ${styles.buttonBlock}`}
            style={{ width: "100%" }}
            value={section}
            onChange={(e) => setSection(e.target.value as SectionKey)}
            disabled={readOnly}
          >
            {SECTION_ORDER.map((k) => (
              <option key={k} value={k}>
                {SECTION_LABELS[k]}
              </option>
            ))}
          </select>
        </div>
        <div className={styles.fieldBlock}>
          <label htmlFor="tpl-phrases" className={styles.fieldBlockLabel}>
            Trigger phrases (comma-separated)
          </label>
          <input
            id="tpl-phrases"
            className={styles.fieldBlockInput}
            value={phrases}
            onChange={(e) => setPhrases(e.target.value)}
            placeholder="routine gall bladder"
            disabled={readOnly}
            aria-describedby="tpl-phrases-hint"
          />
          <p id="tpl-phrases-hint" className={styles.hint}>
            What the doctor says to use this template.
          </p>
        </div>
        <div className={styles.fieldBlock}>
          <label htmlFor="tpl-body" className={styles.fieldBlockLabel}>
            Text
          </label>
          <textarea
            id="tpl-body"
            className={styles.textarea}
            value={body}
            onChange={(e) => setBody(e.target.value)}
            disabled={readOnly}
            aria-describedby="tpl-body-hint"
          />
          <p id="tpl-body-hint" className={styles.hint}>
            Tip: Put values the doctor will say in [square brackets].
            {blanks.length > 0 && ` Blanks: ${blanks.join(", ")}.`}
          </p>
        </div>
      </div>

      {error && (
        <p className={styles.error} role="alert">
          {error}
        </p>
      )}

      {editing.mode === "edit" && (
        <div className={styles.group} style={{ marginTop: 24 }}>
          <button type="button" className={`${styles.row} ${styles.destructive}`} style={{ justifyContent: "center" }} onClick={remove} disabled={busy}>
            Delete template
          </button>
        </div>
      )}
    </Sheet>
  );
}
