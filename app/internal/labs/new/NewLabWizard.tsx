"use client";

import Link from "next/link";
import { useMemo, useState } from "react";
import type { StarterTemplate } from "@/config/starter/histopathology";
import { suggestBiopsyPattern, testPattern } from "@/lib/internal/patterns";
import { checkWizard, type WizardInput } from "@/lib/internal/wizard";
import site from "../../../site/site.module.css";
import { createLab, sendTestEmail } from "../../actions";
import styles from "../../internal.module.css";

type Demo = { id: string; name: string; lab_name: string; city: string; email: string; cases_per_month: string | null };

const inAMonth = () => {
  const d = new Date();
  d.setDate(d.getDate() + 30);
  return d.toISOString().slice(0, 10);
};

export default function NewLabWizard({
  starterGlossary,
  starterTemplates,
  plans,
  sections,
  builtInHeadings,
  from,
}: {
  starterGlossary: string[];
  starterTemplates: StarterTemplate[];
  plans: { name: string; caseLimit: number }[];
  sections: { key: string; label: string }[];
  builtInHeadings: Record<string, string[]>;
  from: Demo | null;
}) {
  const [f, setF] = useState<WizardInput>({
    name: from?.lab_name ?? "",
    city: from?.city ?? "",
    report_header: "",
    report_email: "",
    biopsy_pattern: "",
    heading_words: {},
    glossary: starterGlossary,
    templates: starterTemplates,
    test_biopsy_numbers: "",
    status: "trial",
    plan: plans[0].name,
    case_limit: String(plans[0].caseLimit),
    trial_ends_at: inAMonth(),
    invites: [{ email: from?.email ?? "", role: "admin" }],
    demo_request_id: from?.id ?? null,
  });
  const [samples, setSamples] = useState(["", "", ""]);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState<string | null>(null);
  const [message, setMessage] = useState<{ ok: boolean; text: string } | null>(null);
  const [done, setDone] = useState<{ labId: string; invites: { email: string; ok: boolean; error?: string }[] } | null>(null);

  const set = <K extends keyof WizardInput>(k: K, v: WizardInput[K]) => setF((x) => ({ ...x, [k]: v }));
  const suggestion = useMemo(() => (samples.filter((s) => s.trim()).length >= 2 ? suggestBiopsyPattern(samples) : null), [samples]);
  const tested = useMemo(() => testPattern(f.biopsy_pattern, samples), [f.biopsy_pattern, samples]);
  const err = (k: string) => errors[k] && <span className={styles.bad} style={{ fontSize: 13, fontWeight: 400 }}>{errors[k]}</span>;

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setMessage(null);
    const local = checkWizard(f);
    if (!local.ok) {
      setErrors(local.errors);
      setMessage({ ok: false, text: "Please fix the fields marked in red." });
      return;
    }
    setErrors({});
    setBusy("create");
    const r = await createLab(f);
    setBusy(null);
    if (!r.ok) {
      setErrors(r.errors ?? {});
      setMessage({ ok: false, text: r.error });
      return;
    }
    setDone({ labId: r.labId, invites: r.invites });
  };

  if (done) {
    return (
      <div className={styles.panel}>
        <h2 className={styles.h2} style={{ marginTop: 0 }}>
          {f.name} is ready
        </h2>
        <ul>
          {done.invites.map((i) => (
            <li key={i.email} className={i.ok ? styles.ok : styles.bad}>
              {i.ok ? `Invite sent to ${i.email}` : `${i.email}: ${i.error}`}
            </li>
          ))}
        </ul>
        <Link href={`/internal/labs/${done.labId}`} className={site.btn}>
          Open the lab
        </Link>
      </div>
    );
  }

  return (
    <form onSubmit={submit} noValidate>
      <h2 className={styles.h2}>1 · The lab</h2>
      <div className={`${styles.panel} ${styles.formGrid}`}>
        <label className={site.field}>
          Lab name {err("name")}
          <input className={site.input} value={f.name} onChange={(e) => set("name", e.target.value)} />
        </label>
        <label className={site.field}>
          City {err("city")}
          <input className={site.input} value={f.city} onChange={(e) => set("city", e.target.value)} />
        </label>
        <label className={`${site.field} ${styles.full}`}>
          Report header (top of emailed reports; the lab name if empty)
          <input className={site.input} value={f.report_header} onChange={(e) => set("report_header", e.target.value)} placeholder="e.g. Made-up Diagnostics, Department of Pathology" />
        </label>
        <label className={`${site.field} ${styles.full}`}>
          Report email (approved reports go here) {err("report_email")}
          <div className={styles.row}>
            <input className={site.input} type="email" style={{ flex: 1, minWidth: 220 }} value={f.report_email} onChange={(e) => set("report_email", e.target.value)} />
            <button
              type="button"
              className={site.btnOutline}
              disabled={busy === "test"}
              onClick={async () => {
                setBusy("test");
                const r = await sendTestEmail(f.report_email, f.name);
                setBusy(null);
                setMessage(r.ok ? { ok: true, text: `Test email sent to ${f.report_email}.` } : { ok: false, text: r.error });
              }}
            >
              {busy === "test" ? "Sending…" : "Send test email"}
            </button>
          </div>
        </label>
      </div>

      <h2 className={styles.h2}>2 · Biopsy numbers</h2>
      <div className={`${styles.panel} ${styles.formGrid}`}>
        <div className={`${site.field} ${styles.full}`}>
          Three sample numbers from the lab
          <div className={styles.row}>
            {samples.map((s, i) => (
              <input
                key={i}
                aria-label={`Sample number ${i + 1}`}
                className={site.input}
                style={{ width: 160 }}
                value={s}
                onChange={(e) => setSamples((x) => x.map((v, j) => (j === i ? e.target.value : v)))}
                placeholder={["B997/26", "B1003/26", "B12/27"][i]}
              />
            ))}
          </div>
          {suggestion && "pattern" in suggestion && (
            <span className={styles.small}>
              Suggested: <code>{suggestion.pattern}</code>{" "}
              <button type="button" className={site.linkButton} onClick={() => set("biopsy_pattern", suggestion.pattern)}>
                Use it
              </button>
            </span>
          )}
          {suggestion && "error" in suggestion && <span className={styles.bad} style={{ fontWeight: 400 }}>{suggestion.error}</span>}
        </div>
        <label className={`${site.field} ${styles.full}`}>
          Pattern {err("biopsy_pattern")}
          <input className={site.input} value={f.biopsy_pattern} onChange={(e) => set("biopsy_pattern", e.target.value)} placeholder="^B\d{2,5}/\d{2}$" spellCheck={false} />
          {f.biopsy_pattern && !tested.valid && <span className={styles.bad}>Not a valid pattern.</span>}
          {f.biopsy_pattern && tested.valid && tested.matches.length > 0 && (
            <span className={styles.small}>
              {tested.matches.map((m) => (
                <span key={m.sample} className={m.ok ? styles.ok : styles.bad} style={{ marginRight: 12 }}>
                  {m.ok ? "✓" : "✗"} {m.sample}
                </span>
              ))}
            </span>
          )}
        </label>
        <label className={`${site.field} ${styles.full}`}>
          Test biopsy numbers (comma-separated; never used for learning)
          <input className={site.input} value={f.test_biopsy_numbers} onChange={(e) => set("test_biopsy_numbers", e.target.value)} placeholder="e.g. B998/26, B999/26" />
        </label>
      </div>

      <h2 className={styles.h2}>3 · Dictation settings</h2>
      <div className={styles.panel}>
        <p className={styles.small} style={{ marginTop: 0 }}>
          Extra heading words for this lab (optional, comma-separated). The built-in ones always work.
        </p>
        <div className={styles.formGrid}>
          {sections.map((s) => (
            <label key={s.key} className={site.field}>
              {s.label}
              <input className={site.input} value={f.heading_words[s.key] ?? ""} onChange={(e) => set("heading_words", { ...f.heading_words, [s.key]: e.target.value })} />
              <span className={styles.small} style={{ fontWeight: 400 }}>
                Built in: {(builtInHeadings[s.key] ?? []).slice(0, 6).join(", ")}
                {(builtInHeadings[s.key] ?? []).length > 6 ? "…" : ""}
              </span>
            </label>
          ))}
        </div>
        <label className={site.field} style={{ marginTop: 16 }}>
          Starter glossary ({f.glossary.length} words; one per line; the lab can change it later)
          <textarea
            className={`${site.input} ${styles.textarea}`}
            rows={6}
            value={f.glossary.join("\n")}
            onChange={(e) => set("glossary", e.target.value.split("\n"))}
          />
        </label>
        <div style={{ marginTop: 16 }}>
          <div className={styles.row} style={{ justifyContent: "space-between" }}>
            <strong>Starter templates</strong> {err("templates")}
          </div>
          {f.templates.map((t, i) => (
            <div key={i} className={styles.formGrid} style={{ marginTop: 10, paddingTop: 10, borderTop: "1px solid var(--border)" }}>
              <label className={site.field}>
                Name
                <input className={site.input} value={t.name} onChange={(e) => set("templates", f.templates.map((x, j) => (j === i ? { ...x, name: e.target.value } : x)))} />
              </label>
              <label className={site.field}>
                Section
                <select className={site.input} value={t.section_key} onChange={(e) => set("templates", f.templates.map((x, j) => (j === i ? { ...x, section_key: e.target.value } : x)))}>
                  {sections.map((s) => (
                    <option key={s.key} value={s.key}>
                      {s.label}
                    </option>
                  ))}
                </select>
              </label>
              <label className={site.field}>
                What the doctor says
                <input
                  className={site.input}
                  value={t.trigger_phrases.join(", ")}
                  onChange={(e) => set("templates", f.templates.map((x, j) => (j === i ? { ...x, trigger_phrases: e.target.value.split(",") } : x)))}
                />
              </label>
              <label className={`${site.field} ${styles.full}`}>
                Text (blanks in [brackets])
                <textarea className={`${site.input} ${styles.textarea}`} value={t.body} onChange={(e) => set("templates", f.templates.map((x, j) => (j === i ? { ...x, body: e.target.value } : x)))} />
              </label>
              <button type="button" className={site.linkButton} style={{ justifySelf: "start" }} onClick={() => set("templates", f.templates.filter((_, j) => j !== i))}>
                Remove this template
              </button>
            </div>
          ))}
          <button
            type="button"
            className={site.btnOutline}
            style={{ marginTop: 12 }}
            onClick={() => set("templates", [...f.templates, { name: "", section_key: "macroscopy", trigger_phrases: [], body: "" }])}
          >
            Add a template
          </button>
        </div>
      </div>

      <h2 className={styles.h2}>4 · Plan</h2>
      <div className={`${styles.panel} ${styles.formGrid}`}>
        <label className={site.field}>
          Status
          <select className={site.input} value={f.status} onChange={(e) => set("status", e.target.value as "trial" | "active")}>
            <option value="trial">Trial</option>
            <option value="active">Active</option>
          </select>
        </label>
        <label className={site.field}>
          Trial ends {err("trial_ends_at")}
          <input className={site.input} type="date" value={f.trial_ends_at} onChange={(e) => set("trial_ends_at", e.target.value)} />
        </label>
        <label className={site.field}>
          Plan
          <select
            className={site.input}
            value={f.plan}
            onChange={(e) => {
              const p = plans.find((x) => x.name === e.target.value);
              setF((x) => ({ ...x, plan: e.target.value, case_limit: p ? String(p.caseLimit) : x.case_limit }));
            }}
          >
            {plans.map((p) => (
              <option key={p.name} value={p.name}>
                {p.name}
              </option>
            ))}
          </select>
        </label>
        <label className={site.field}>
          Monthly case limit {err("case_limit")}
          <input className={site.input} inputMode="numeric" value={f.case_limit} onChange={(e) => set("case_limit", e.target.value)} />
        </label>
      </div>

      <h2 className={styles.h2}>5 · People to invite</h2>
      <div className={styles.panel}>
        {err("invites")}
        {f.invites.map((inv, i) => (
          <div key={i} className={styles.row} style={{ marginTop: 8 }}>
            <input
              aria-label={`Email ${i + 1}`}
              className={site.input}
              type="email"
              style={{ flex: 1, minWidth: 220 }}
              value={inv.email}
              placeholder="name@lab.com"
              onChange={(e) => set("invites", f.invites.map((x, j) => (j === i ? { ...x, email: e.target.value } : x)))}
            />
            <select
              aria-label={`Role ${i + 1}`}
              className={site.input}
              style={{ width: 140 }}
              value={inv.role}
              onChange={(e) => set("invites", f.invites.map((x, j) => (j === i ? { ...x, role: e.target.value } : x)))}
            >
              <option value="admin">Admin</option>
              <option value="doctor">Doctor</option>
              <option value="staff">Staff</option>
            </select>
            {f.invites.length > 1 && (
              <button type="button" className={site.linkButton} onClick={() => set("invites", f.invites.filter((_, j) => j !== i))}>
                Remove
              </button>
            )}
            {err(`invite_${i}`)}
          </div>
        ))}
        <button type="button" className={site.btnOutline} style={{ marginTop: 12 }} onClick={() => set("invites", [...f.invites, { email: "", role: "doctor" }])}>
          Add a person
        </button>
      </div>

      {message && (
        <p className={message.ok ? site.status : site.formError} role={message.ok ? "status" : "alert"} style={{ marginTop: 20 }}>
          {message.text}
        </p>
      )}
      <button type="submit" className={`${site.btn} ${site.btnLarge}`} style={{ marginTop: 20 }} disabled={busy === "create"} aria-busy={busy === "create"}>
        {busy === "create" ? "Creating the lab…" : "Create lab and send invites"}
      </button>
    </form>
  );
}
