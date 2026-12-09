// Private evaluation export (quality review, Part 1). RUN IT YOURSELF:
//
//   npm run eval:export -- "DAD Lab"
//
// Signs in as you (email, password and authenticator code; nothing is
// saved), then, only through the support-access functions (allowed by the
// lab's admin for 24 hours, every call logged and visible to them), reads
// the lab's approved real cases: per section the AI's drafts, what
// speech-to-text heard, edits, suggestions and checks. Everything is
// de-identified (biopsy numbers, ages, dates, names, phones, emails, IDs)
// and written to private-eval/<lab>/export.json, which git ignores. Read
// only: nothing in the database changes.
//
// Delete the export afterwards with:  npm run eval:delete

import { mkdirSync, writeFileSync } from "node:fs";
import { createInterface } from "node:readline";
import { createClient } from "@supabase/supabase-js";
import { deidentifyDeep, leftoverIdentifiers } from "../lib/eval/deidentify.ts";

const labQuery = (process.argv.slice(2).find((a) => !a.startsWith("--")) ?? "").trim();
// Also export real cases that were dictated but not yet approved (marked as not approved).
const includeUnapproved = process.argv.includes("--include-unapproved");
if (!labQuery) {
  console.error('Usage: npm run eval:export -- "<lab name>" [--include-unapproved]');
  process.exit(1);
}

function ask(question, { hidden = false } = {}) {
  return new Promise((resolve) => {
    const rl = createInterface({ input: process.stdin, output: process.stdout, terminal: true });
    if (hidden) {
      rl._writeToOutput = (s) => rl.output.write(s.includes(question) ? s : "*");
    }
    rl.question(question, (answer) => {
      rl.close();
      if (hidden) process.stdout.write("\n");
      resolve(answer.trim());
    });
  });
}

const supabase = createClient(process.env.NEXT_PUBLIC_SUPABASE_URL, process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY, {
  auth: { autoRefreshToken: false, persistSession: false },
});

const email = await ask("Your OpenDesk email: ");
const password = await ask("Password: ", { hidden: true });
const { error: loginError } = await supabase.auth.signInWithPassword({ email, password });
if (loginError) {
  console.error(`Login failed: ${loginError.message}`);
  process.exit(1);
}
const { data: factors } = await supabase.auth.mfa.listFactors();
const factor = factors?.totp?.find((f) => f.status === "verified");
if (!factor) {
  console.error("Two-step login isn't set up on this account (needed for support access).");
  process.exit(1);
}
const code = await ask("6-digit code from your authenticator app: ");
const { error: mfaError } = await supabase.auth.mfa.challengeAndVerify({ factorId: factor.id, code });
if (mfaError) {
  console.error(`Code not accepted: ${mfaError.message}`);
  process.exit(1);
}

const { data: labs, error: labsError } = await supabase.rpc("internal_labs");
if (labsError) {
  console.error("You don't have access to the internal console functions.");
  process.exit(1);
}
const q = labQuery.toLowerCase();
console.log(`
Labs you can see: ${labs.map((l) => `${l.name} (${l.members} member${l.members === 1 ? "" : "s"}, ${l.cases_this_month} real case${l.cases_this_month === 1 ? "" : "s"} this month)`).join("; ")}`);
const exact = labs.filter((l) => l.name.toLowerCase() === q);
const partial = labs.filter((l) => l.name.toLowerCase().includes(q));
const lab = exact[0] ?? (partial.length === 1 ? partial[0] : null);
if (!lab) {
  console.error(partial.length > 1 ? `More than one lab matches "${labQuery}": type the full name.` : `No lab matches "${labQuery}".`);
  process.exit(1);
}
console.log(`\nLab: ${lab.name}`);

const { data: list, error: listError } = await supabase.rpc("support_lab_cases", { p_lab_id: lab.id });
if (listError) {
  console.error("This lab hasn't allowed support access, or it has ended. Ask the lab's admin: Settings → OpenDesk support access.");
  process.exit(1);
}
const candidates = list.filter((c) => !c.is_test);
console.log(`Real cases: ${candidates.length} (test cases skipped: ${list.length - candidates.length})`);

const raw = [];
const tally = { approved: 0, dictatedNotApproved: 0, neverDictated: 0 };
for (const c of candidates) {
  const { data, error } = await supabase.rpc("support_case_history", { p_case_id: c.id });
  if (error) {
    console.error(`A case couldn't be read (${error.code}); is migration 20261214000000 run?`);
    process.exit(1);
  }
  const dictated = data.sections.some((s) => s.history.some((h) => h.source === "dictation"));
  if (data.case.approved_at) {
    tally.approved++;
    raw.push(data);
  } else if (dictated) {
    tally.dictatedNotApproved++;
    if (includeUnapproved) raw.push(data);
  } else tally.neverDictated++;
}
console.log(`  approved (Approve and email): ${tally.approved}; dictated but not approved yet: ${tally.dictatedNotApproved}; never dictated: ${tally.neverDictated}`);
if (!tally.approved) {
  console.log(
    includeUnapproved
      ? "  No approved cases: exporting the dictated ones (marked as not approved; the doctor may still change them)."
      : "  No approved cases, so nothing to compare with the doctor's final text. To use the dictated cases anyway, add --include-unapproved."
  );
}
const { data: feedback } = await supabase.rpc("support_lab_feedback", { p_lab_id: lab.id });
await supabase.auth.signOut();

// De-identify. Case ids become case-01, case-02 …; dates and times are dropped.
const biopsyNumbers = raw.map((r) => r.case.biopsy_no);
const cases = raw.map((r, i) => ({
  id: `case-${String(i + 1).padStart(2, "0")}`,
  approved: !!r.case.approved_at,
  sections: r.sections.map((s) => ({
    section_key: s.section_key,
    text: s.text,
    raw_transcript: s.raw_transcript,
    check_issues: (s.check_issues ?? []).map((x) => ({ source: x.source, type: x.type })),
    suggestions: s.suggestions ?? [],
    history: s.history.map((h) => ({
      seq: h.seq,
      source: h.source,
      raw_transcript: h.raw_transcript,
      text_before: h.text_before,
      text_after: h.text_after,
      suggestions_before: (h.suggestions_before ?? []).map((g) => ({ kind: g.kind, current_text: g.current_text, suggested_text: g.suggested_text })),
      undone: h.undone,
    })),
  })),
  unplaced: r.unplaced.map((u) => ({ text: u.text, resolution: u.resolution, moved_to: u.moved_to, likely_section: u.likely_section })),
}));
const out = deidentifyDeep(
  {
    lab: lab.name,
    note: "De-identified export for OpenDesk's private quality review. Do not share or commit.",
    cases,
    feedback: (feedback ?? []).map((f) => ({ kind: f.kind, heard_text: f.heard_text, suggested_text: f.suggested_text, final_text: f.final_text, accepted: f.accepted })),
  },
  biopsyNumbers
);

const dir = new URL(`../private-eval/${lab.name.toLowerCase().replace(/[^a-z0-9]+/g, "-")}/`, import.meta.url);
mkdirSync(dir, { recursive: true });
const json = JSON.stringify(out, null, 2);
writeFileSync(new URL("export.json", dir), json);

const leftovers = leftoverIdentifiers(json, biopsyNumbers);
console.log(`Cases exported: ${cases.length} (approved: ${cases.filter((c) => c.approved).length}); suggestion outcomes: ${out.feedback.length}`);
console.log(`Written to private-eval/ (git ignores it).`);
// Counted, never printed: if any are left, fix the patterns and export again.
console.log(leftovers.length ? `WARNING: ${leftovers.length} possible identifier(s) left. Don't share the export; tell OpenDesk so the patterns can be fixed.` : "No obvious identifiers left.");
