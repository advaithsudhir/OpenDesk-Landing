// One-time backfill of a lab's learning from its OWN past cases.
//
//   node --env-file=.env.local scripts/backfill-learning.mjs "Lab Name"            (DRY RUN)
//   node --env-file=.env.local scripts/backfill-learning.mjs "Lab Name" --apply    (SAVE)
//   ... --apply --include-unapproved-edits   (also save pairs from edited, un-done cases)
//
// What it does, per lab, per report type — the same reconstruction approval
// uses (lib/report/send.ts learningPayload), across the lab's past cases:
//   - rebuilds the AI's latest DICTATED draft per section from section_history
//     (source = 'dictation') and the doctor's current/approved text from
//     case_sections; the word changes between them are "this lab's usual edits"
//     (mishearing pairs). A correction is only LEARNED when it was made >= 2×.
//   - corrected terms feed the lab's speech-to-text keyterms.
//   - each case's de-identified sections can become a style example.
//
// SCOPE (as chosen): learn PAIRS + corrected terms from any case the doctor has
// EDITED (sent or not); take STYLE EXAMPLES only from APPROVED cases (approved
// _at set — emailed, or marked done after copying). Un-approved text is never
// used as a style model.
//
// SAFETY, by design:
//   - Each lab learns ONLY from its own cases. Never mixes labs.
//   - Skips archived (archived = true) and test (is_test = true) cases.
//   - No AI is called and no patient data leaves the machine.
//   - History tables (section_history, email_log, ai_usage) are READ-ONLY.
//   - DRY RUN is the default and saves nothing. --apply writes only lab_examples
//     / lab_edits, and only for cases that don't already have them:
//       * style examples + pairs for APPROVED cases;
//       * pairs for edited-but-un-approved cases ONLY with
//         --include-unapproved-edits. NOTE: once written, a later "Done" on that
//         case will NOT re-capture it (approve_case guards its lab_edits insert),
//         so its pairs are frozen at today's text. Prefer marking the backlog
//         Done in the app, which captures each case from its final text.
//   - DRY RUN writes the full de-identified detail to
//     private-eval/<lab>/backfill-dryrun.json (git-ignored) and prints only
//     de-identified pairs + counts.

import { mkdirSync, writeFileSync } from "node:fs";
import { createClient } from "@supabase/supabase-js";
import { deidentify, diffEdits, aggregateEditRules, correctedTerms } from "../lib/pipeline/labLearning.ts";
import { leftoverIdentifiers } from "../lib/eval/deidentify.ts";
import { detectSpecimen } from "../config/knowledge/histopathology/index.ts";

const args = process.argv.slice(2);
const apply = args.includes("--apply");
const includeUnapprovedEdits = args.includes("--include-unapproved-edits");
const labName = args.filter((a) => !a.startsWith("--")).join(" ").trim();
if (!labName) {
  console.error('Give the lab name, e.g. node --env-file=.env.local scripts/backfill-learning.mjs "DAD Lab"');
  process.exit(1);
}
const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
if (!url || !key) {
  console.error("Set NEXT_PUBLIC_SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY (use --env-file=.env.local).");
  process.exit(1);
}
const db = createClient(url, key, { auth: { autoRefreshToken: false, persistSession: false } });

// --- The one lab, by name (never widen to others) ------------------------
const { data: labs, error: labErr } = await db.from("labs").select("id, name").ilike("name", labName);
if (labErr) throw new Error(labErr.message);
if (!labs?.length) {
  console.error(`No lab named "${labName}".`);
  process.exit(1);
}
if (labs.length > 1) {
  console.error(`More than one lab matches "${labName}": ${labs.map((l) => l.name).join(", ")}. Use the exact name.`);
  process.exit(1);
}
const lab = labs[0];

// --- This lab's own real (not test, not archived) cases, any status -------
const { data: cases, error: casesErr } = await db
  .from("cases")
  .select("id, biopsy_no, report_type, approved_at")
  .eq("lab_id", lab.id)
  .eq("is_test", false)
  .eq("archived", false)
  .order("report_type")
  .order("created_at");
if (casesErr) throw new Error(casesErr.message);

// Cases that already have learning rows (so we don't double-write).
const { data: haveEx } = await db.from("lab_examples").select("case_id").eq("lab_id", lab.id);
const { data: haveEd } = await db.from("lab_edits").select("case_id").eq("lab_id", lab.id);
const haveExSet = new Set((haveEx ?? []).map((r) => r.case_id));
const haveEdSet = new Set((haveEd ?? []).map((r) => r.case_id));

// Reconstruct one case's edits + final sections, the same as approval.
async function reconstruct(c) {
  const { data: secs } = await db.from("case_sections").select("id, section_key, text").eq("case_id", c.id);
  const sections = secs ?? [];
  if (!sections.length) return null;
  const { data: history } = await db
    .from("section_history")
    .select("section_id, text_after, seq, created_at")
    .in("section_id", sections.map((s) => s.id))
    .eq("source", "dictation");
  const latestDraft = new Map();
  for (const h of (history ?? []).sort((a, b) => (a.seq ?? 0) - (b.seq ?? 0) || (a.created_at < b.created_at ? -1 : 1))) {
    latestDraft.set(h.section_id, h.text_after ?? "");
  }
  const clean = (t) => deidentify(t ?? "", c.biopsy_no ?? "");
  const finalSections = {};
  const edits = [];
  for (const s of sections) {
    const finalText = clean(s.text);
    finalSections[s.section_key] = finalText;
    const draft = latestDraft.get(s.id);
    if (draft === undefined) continue; // typed by hand: no AI draft to compare
    const aiText = clean(draft);
    const changes = diffEdits(aiText, finalText);
    edits.push({ section_key: s.section_key, ai_text: aiText, final_text: finalText, changes });
  }
  const specimen = detectSpecimen(`${finalSections.nature_of_specimen ?? ""}\n${finalSections.macroscopy ?? ""}`);
  const edited = edits.some((e) => e.changes.length > 0);
  return { finalSections, edits, specimen, edited };
}

// --- Walk the cases, grouped by report type -------------------------------
const byType = new Map();
const biopsyNumbers = cases.map((c) => c.biopsy_no).filter(Boolean);
let processed = 0;
for (const c of cases) {
  const r = await reconstruct(c);
  if (!r) continue;
  processed++;
  const type = c.report_type ?? "histopathology";
  if (!byType.has(type)) byType.set(type, { approved: [], editedUnapproved: [], approvedPairs: [], unapprovedPairs: [] });
  const g = byType.get(type);
  const approved = !!c.approved_at;
  const rec = { case_id: c.id, biopsy_no: c.biopsy_no, specimen: r.specimen, sections: r.finalSections, edits: r.edits, edited: r.edited };
  if (approved) {
    g.approved.push(rec);
    for (const e of r.edits) g.approvedPairs.push(...e.changes);
  } else if (r.edited) {
    g.editedUnapproved.push(rec);
    for (const e of r.edits) g.unapprovedPairs.push(...e.changes);
  }
}

// --- Dry-run report: full detail to file; de-identified summary to screen --
const report = { lab: lab.name, generated_at: new Date().toISOString(), processed_cases: processed, scope: "pairs from edited, examples from approved", types: {} };
console.log(`\nBackfill — ${lab.name}`);
console.log(`Real (non-test, non-archived) cases processed: ${processed}\n`);

const printPairs = (rules) => {
  if (!rules.length) return console.log("    (none seen >= 2×)");
  for (const r of rules) {
    const leftover = [...leftoverIdentifiers(r.from, biopsyNumbers), ...leftoverIdentifiers(r.to, biopsyNumbers)];
    const from = leftover.length ? "[redacted]" : r.from;
    const to = leftover.length ? "[redacted]" : r.to;
    console.log(`    “${from}” → “${to}”   ×${r.count}`);
  }
};

for (const [type, g] of byType) {
  const approvedRules = aggregateEditRules(g.approvedPairs);
  const allRules = aggregateEditRules([...g.approvedPairs, ...g.unapprovedPairs]);
  const newExamples = g.approved.filter((c) => !haveExSet.has(c.case_id));
  const newApprovedEdits = g.approved.filter((c) => c.edited && !haveEdSet.has(c.case_id));
  const newUnapprovedEdits = g.editedUnapproved.filter((c) => !haveEdSet.has(c.case_id));

  report.types[type] = {
    approved_cases: g.approved.length,
    edited_unapproved_cases: g.editedUnapproved.length,
    would_save_now: {
      style_examples_new: newExamples.length,
      edit_rows_new_approved: newApprovedEdits.length,
    },
    with_include_unapproved_edits: { edit_rows_new_unapproved: newUnapprovedEdits.length },
    learned_pairs_approved_only: approvedRules,
    learned_pairs_if_backlog_marked_done: allRules,
    corrected_terms_approved_only: correctedTerms(approvedRules),
    corrected_terms_full: correctedTerms(allRules),
    style_examples: g.approved.map((c) => ({ case_id: c.case_id, specimen_type: c.specimen.specimen_type, site: c.specimen.site, sections: c.sections })),
  };

  console.log(`── ${type} ──`);
  console.log(`  approved cases: ${g.approved.length}   edited-but-not-done cases: ${g.editedUnapproved.length}`);
  console.log(`  WOULD SAVE NOW (approved only): ${newExamples.length} style example(s), ${newApprovedEdits.length} edit row(s).`);
  console.log(`  learned corrections from APPROVED cases (>= 2×):`);
  printPairs(approvedRules);
  console.log(`  corrected terms (approved) -> speech-to-text: ${correctedTerms(approvedRules).join(", ") || "(none)"}`);
  console.log(`\n  Full picture once the backlog is marked Done in the app:`);
  console.log(`  learned corrections (approved + the ${g.editedUnapproved.length} edited cases):`);
  printPairs(allRules);
  console.log(`  corrected terms (full) -> speech-to-text: ${correctedTerms(allRules).join(", ") || "(none)"}`);
  console.log(`  (--include-unapproved-edits would also save ${newUnapprovedEdits.length} edit row(s) now, frozen at today's text.)\n`);
}

const slug = lab.name.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");
const dir = `private-eval/${slug}`;
mkdirSync(dir, { recursive: true });
const outPath = `${dir}/backfill-dryrun.json`;
writeFileSync(outPath, JSON.stringify(report, null, 2));
console.log(`Full de-identified detail (incl. example wording) written to ${outPath} (git-ignored).`);

if (!apply) {
  console.log("\nDRY RUN — nothing was saved. Review it with the doctor, then re-run with --apply.");
  process.exit(0);
}

// --- --apply: write only NEW learning rows --------------------------------
console.log("\n--apply: saving learning rows (history tables are never touched)…");
let savedExamples = 0;
let savedEditRows = 0;
async function saveEdits(labId, type, rec) {
  for (const e of rec.edits) {
    if (!e.changes.length) continue;
    const { error } = await db.from("lab_edits").insert({
      lab_id: labId, report_type: type, case_id: rec.case_id,
      section_key: e.section_key, ai_text: e.ai_text, final_text: e.final_text, changes: e.changes,
    });
    if (error) console.error(`  lab_edits insert failed (${error.code}).`);
    else savedEditRows++;
  }
}
for (const [type, g] of byType) {
  for (const c of g.approved) {
    if (!haveExSet.has(c.case_id)) {
      const { error } = await db.from("lab_examples").insert({
        lab_id: lab.id, report_type: type, case_id: c.case_id,
        specimen_type: c.specimen.specimen_type, site: c.specimen.site, sections: c.sections,
      });
      if (error) console.error(`  lab_examples insert failed (${error.code}).`);
      else savedExamples++;
    }
    if (c.edited && !haveEdSet.has(c.case_id)) await saveEdits(lab.id, type, c);
  }
  if (includeUnapprovedEdits) {
    for (const c of g.editedUnapproved) {
      if (!haveEdSet.has(c.case_id)) await saveEdits(lab.id, type, c);
    }
  }
}
console.log(`Saved ${savedExamples} style example(s) and ${savedEditRows} edit row(s). History tables were not touched.`);
console.log("Re-run eval:lab before/after if you want the before-and-after on this lab.");
