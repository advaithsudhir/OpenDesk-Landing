// eval:lab — measure the CURRENT pipeline's accuracy on a lab's own
// dictations. RUN IT YOURSELF (needs your login + authenticator code):
//
//   npm run eval:lab -- "DAD Lab"
//
// Signs in as you, then — only through the logged support-access path
// (support_lab_cases / support_case_history, allowed by the lab's admin for
// 24 hours, every read logged and visible to them) — reads each real case's
// stored transcript (what speech-to-text heard) and the doctor's final text.
// For each section it re-runs the current pipeline on the LAST recording's
// transcript on its own (the app runs each recording separately; joining them
// would blame the pipeline for text it never heard as one utterance) and scores:
//   - % of sections unchanged vs the doctor's final text
//   - words changed per case (fresh output vs final)
//   - serious errors — judged on what the pipeline itself did (heard → fresh):
//     a dropped/added negation or side, a changed number, or invented text.
//     Doctor edits to the final text are NOT counted as pipeline errors.
//   - regressions — sections where the pipeline now produces something other
//     than the draft it produced at dictation time (the only thing a pipeline
//     change could have broken).
//
// Uses APPROVED final text when the lab has 20+ approved cases; otherwise the
// current text (which the doctor may still change) — it says which. Shows the
// estimated AI cost and asks before spending anything. The lab's glossary,
// templates and settings are read (service role; not patient data) so the run
// matches production; style examples and learned rules are not applied (noted
// in the output). Everything is de-identified and written only to
// private-eval/<lab>/eval-lab.json (git-ignored). Read only: the database
// is never changed. Delete the folder afterwards with:  npm run eval:delete

import { mkdirSync, writeFileSync } from "node:fs";
import { createInterface } from "node:readline";
import { createClient } from "@supabase/supabase-js";
import { deidentifyDeep, leftoverIdentifiers } from "../lib/eval/deidentify.ts";
import { scoreSection, scoreLab } from "../lib/eval/rerunScore.ts";
import { formatOnly } from "../lib/eval/analyze.ts";
import { runPipeline } from "../lib/pipeline/pipeline.ts";
import { getReportType, sectionKeys } from "../config/report-types/index.ts";

const argv = process.argv.slice(2);
const labQuery = (argv.find((a) => !a.startsWith("--")) ?? "").trim();
const assumeYes = argv.includes("--yes");
const REPORT_TYPE = "histopathology";
const INR_PER_USD = 88;
const EST_INR_PER_SECTION = 0.6; // rough; the real token cost is reported at the end
// Round A reached production on 16 Dec 2026. We bucket each case by the day it
// was dictated (in India time) so you can see accuracy before vs after that,
// without ever printing a raw date.
const ROUND_A_DAY = "2026-12-16";
const IST_OFFSET_MS = 5.5 * 60 * 60 * 1000;
const istDay = (iso) => (iso ? new Date(new Date(iso).getTime() + IST_OFFSET_MS).toISOString().slice(0, 10) : null);
const roundBucket = (iso) => {
  const day = istDay(iso);
  if (!day) return "unknown";
  return day < ROUND_A_DAY ? "before Round A (before 16 Dec)" : "Round A and after (16 Dec on)";
};
if (!labQuery) {
  console.error('Usage: npm run eval:lab -- "<lab name>" [--yes]');
  process.exit(1);
}

function ask(question, { hidden = false } = {}) {
  return new Promise((resolve) => {
    const rl = createInterface({ input: process.stdin, output: process.stdout, terminal: true });
    if (hidden) rl._writeToOutput = (s) => rl.output.write(s.includes(question) ? s : "*");
    rl.question(question, (answer) => {
      rl.close();
      if (hidden) process.stdout.write("\n");
      resolve(answer.trim());
    });
  });
}

// --- Sign in (email, password, authenticator code; nothing saved) ---------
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

// --- Find the lab -----------------------------------------------------------
const { data: labs, error: labsError } = await supabase.rpc("internal_labs");
if (labsError) {
  console.error("You don't have access to the internal console functions.");
  process.exit(1);
}
const q = labQuery.toLowerCase();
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

// --- Read each case's transcript + final through the logged support path ----
const raw = [];
for (const c of candidates) {
  const { data, error } = await supabase.rpc("support_case_history", { p_case_id: c.id });
  if (error) {
    console.error(`A case couldn't be read (${error.code}); is migration 20261214000000 run?`);
    process.exit(1);
  }
  raw.push(data);
}

// The app re-runs the pipeline once per recording, and the LAST recording is
// what produced the draft the doctor then edited. So we score the last
// non-undone dictation on its own — never the recordings joined together
// (joining asks the pipeline to clean text it never saw as one utterance, and
// blames it for the difference). We also keep that dictation's own output
// (text_after = the stored draft "a") so we can tell a pipeline change (b≠a)
// apart from the doctor's own edits (a and b both ≠ final c).
const dictatedSections = (r) =>
  r.sections
    .map((s) => {
      const d = s.history.filter((h) => h.source === "dictation" && !h.undone);
      const last = d[d.length - 1];
      const heard = (last?.raw_transcript ?? "").trim();
      const draft = (last?.text_after ?? "").trim();
      return { section_key: s.section_key, heard, draft, final: (s.text ?? "").trim() };
    })
    .filter((s) => s.heard);

const approved = raw.filter((r) => r.case.approved_at);
const useApproved = approved.length >= 20;
const chosen = (useApproved ? approved : raw).filter((r) => dictatedSections(r).length);
console.log(
  useApproved
    ? `Scoring against APPROVED final text (${approved.length} approved cases).`
    : `Fewer than 20 approved cases (${approved.length}); scoring against the CURRENT text, which the doctor may still change.`
);

const sectionCount = chosen.reduce((n, r) => n + dictatedSections(r).length, 0);
if (!sectionCount) {
  console.log("No dictated sections to score. Nothing to do.");
  await supabase.auth.signOut();
  process.exit(0);
}

// --- Cost, then confirm -----------------------------------------------------
const estInr = sectionCount * EST_INR_PER_SECTION;
console.log(
  `\nThis will re-run the pipeline on ${sectionCount} section(s) across ${chosen.length} case(s) using the Claude API.` +
    `\nEstimated cost: about ₹${estInr.toFixed(0)} ($${(estInr / INR_PER_USD).toFixed(2)}). The real token cost is reported at the end.`
);
if (!assumeYes) {
  const go = await ask("Type 'yes' to run it (anything else cancels): ");
  if (go.toLowerCase() !== "yes") {
    console.log("Cancelled. Nothing was spent.");
    await supabase.auth.signOut();
    process.exit(0);
  }
}

// --- Lab config (service role; not patient data) so the run matches prod ----
const admin = createClient(process.env.NEXT_PUBLIC_SUPABASE_URL, process.env.SUPABASE_SERVICE_ROLE_KEY, { auth: { persistSession: false } });
const { data: labRow } = await admin.from("labs").select("glossary, heading_words, biopsy_pattern, match_decimals").eq("id", lab.id).single();
const { data: templates } = await admin.from("section_templates").select("*").eq("lab_id", lab.id);
const rt = getReportType(REPORT_TYPE);
const keys = new Set(sectionKeys(rt));
const labContext = {
  labId: lab.id,
  glossary: labRow?.glossary ?? [],
  templates: (templates ?? []).filter((t) => (t.report_type ?? REPORT_TYPE) === REPORT_TYPE && keys.has(t.section_key)),
  biopsyPattern: labRow?.biopsy_pattern ?? null,
  matchDecimals: labRow?.match_decimals ?? true,
  headingWords: labRow?.heading_words ?? {},
  pastCorrections: [],
  examples: [],
  editRules: [],
  preferences: [],
};

// --- Re-run the pipeline per dictated section and score ---------------------
const usage = [];
const scored = [];
let done = 0;
for (let i = 0; i < chosen.length; i++) {
  const r = chosen[i];
  const sections = [];
  for (const s of dictatedSections(r)) {
    let fresh = "";
    try {
      const res = await runPipeline({
        transcript: s.heard,
        reportType: rt,
        lab: labContext,
        mode: "replace",
        sectionKey: s.section_key,
        existing: {},
      });
      usage.push(...(res.usage ?? []));
      fresh = (res.sections.find((x) => x.section_key === s.section_key)?.text ?? "").trim();
    } catch (err) {
      console.error(`  case ${i + 1} ${s.section_key}: pipeline failed (${err?.message ?? err}) — skipped`);
      continue;
    }
    const sc = scoreSection(s.section_key, s.heard, fresh, s.final);
    // Regression = the pipeline now produces something other than the draft it
    // produced at dictation time (beyond pure formatting). b≠a with the same
    // input is the only thing Rounds A/B could have broken.
    sc.fresh = fresh;
    sc.draft = s.draft;
    sc.regressed = Boolean(s.draft) && !formatOnly(s.draft, fresh);
    sections.push(sc);
    done++;
    process.stdout.write(`\r  re-run ${done}/${sectionCount} sections…`);
  }
  // When this case was dictated: the earliest dictation across its sections
  // (used only to bucket before/after Round A; never written to the file).
  const dictatedAt = r.sections
    .flatMap((s) => s.history.filter((h) => h.source === "dictation").map((h) => h.created_at))
    .filter(Boolean)
    .sort()[0] ?? r.case?.created_at ?? null;
  scored.push({
    caseId: `case-${String(i + 1).padStart(2, "0")}`,
    bucket: roundBucket(dictatedAt),
    heardFinalFresh: dictatedSections(r),
    sections,
  });
}
process.stdout.write("\n");
await supabase.auth.signOut();

const summary = scoreLab(scored.map((c) => ({ caseId: c.caseId, sections: c.sections })));
const regressions = scored.flatMap((c) =>
  c.sections.filter((s) => s.regressed).map((s) => ({ caseId: c.caseId, section: s.section, draft: s.draft, fresh: s.fresh }))
);

// Before vs after Round A (16 Dec), so we can see whether it changed accuracy.
const byBucket = {};
for (const c of scored) (byBucket[c.bucket] ??= []).push(c);
const bucketSummaries = Object.entries(byBucket).map(([bucket, cs]) => {
  const s = scoreLab(cs.map((c) => ({ caseId: c.caseId, sections: c.sections })));
  return {
    bucket,
    cases: s.cases,
    sections: s.sections,
    unchangedPct: Number(s.unchangedPct.toFixed(1)),
    wordsPerCase: Number(s.wordsPerCase.toFixed(1)),
    serious: s.serious.length,
    regressions: cs.reduce((n, c) => n + c.sections.filter((x) => x.regressed).length, 0),
  };
});

// --- Real cost from token usage ---------------------------------------------
const tok = usage.reduce(
  (t, u) => ({
    in: t.in + (u.input_tokens ?? 0),
    cacheRead: t.cacheRead + (u.cache_read_tokens ?? 0),
    cacheWrite: t.cacheWrite + (u.cache_write_tokens ?? 0),
    out: t.out + (u.output_tokens ?? 0),
  }),
  { in: 0, cacheRead: 0, cacheWrite: 0, out: 0 }
);

// --- De-identify and write (git-ignored) ------------------------------------
const biopsyNumbers = raw.map((r) => r.case.biopsy_no);
const out = deidentifyDeep(
  {
    lab: lab.name,
    note: "eval:lab — current pipeline vs the doctor's final text. De-identified. Do not share or commit.",
    scored_against: useApproved ? "approved final text" : "current text (may still change)",
    uses: "lab glossary, templates and settings; style examples and learned rules not applied",
    summary: {
      cases: summary.cases,
      sections: summary.sections,
      unchanged: summary.unchanged,
      unchangedPct: Number(summary.unchangedPct.toFixed(1)),
      formatOnly: summary.formatOnly,
      wordsPerCase: Number(summary.wordsPerCase.toFixed(1)),
      serious: summary.serious.length,
      seriousByKind: summary.seriousByKind,
      regressions: regressions.length,
    },
    byRound: bucketSummaries,
    serious: summary.serious,
    regressions,
    cases: scored.map((c) => ({
      id: c.caseId,
      sections: c.heardFinalFresh.map((hff, j) => ({
        section_key: hff.section_key,
        heard: hff.heard,
        draft: hff.draft,
        fresh: c.sections[j]?.fresh ?? null,
        final: hff.final,
        status: c.sections[j]?.status ?? "skipped",
        regressed: c.sections[j]?.regressed ?? false,
        wordsChanged: c.sections[j]?.wordsChanged ?? null,
      })),
    })),
  },
  biopsyNumbers
);

const dir = new URL(`../private-eval/${lab.name.toLowerCase().replace(/[^a-z0-9]+/g, "-")}/`, import.meta.url);
mkdirSync(dir, { recursive: true });
const json = JSON.stringify(out, null, 2);
writeFileSync(new URL("eval-lab.json", dir), json);

// --- Report -----------------------------------------------------------------
console.log(`\n── ${lab.name}: current pipeline vs ${useApproved ? "approved" : "current"} final text ──`);
console.log(`Cases: ${summary.cases}   Sections scored: ${summary.sections}`);
console.log(`Sections unchanged: ${summary.unchanged} (${summary.unchangedPct.toFixed(1)}%)   format-only: ${summary.formatOnly}`);
console.log(`Words changed per case: ${summary.wordsPerCase.toFixed(1)}`);
console.log(`Serious errors: ${summary.serious.length}${summary.serious.length ? `  (${Object.entries(summary.seriousByKind).map(([k, n]) => `${k}: ${n}`).join(", ")})` : ""}`);
console.log(`Regressions (pipeline output now differs from the draft it made at dictation time): ${regressions.length}`);
console.log(`\nBefore vs after Round A (16 Dec), by when each case was dictated:`);
for (const b of bucketSummaries) {
  console.log(`  ${b.bucket}: ${b.cases} case(s), ${b.sections} section(s) — unchanged ${b.unchangedPct}%, words/case ${b.wordsPerCase}, serious ${b.serious}, regressions ${b.regressions}`);
}
console.log(
  `\nTokens: ${tok.in} in (+${tok.cacheRead} cached read, ${tok.cacheWrite} cached write), ${tok.out} out.` +
    `  Estimated cost ≈ ₹${estInr.toFixed(0)} ($${(estInr / INR_PER_USD).toFixed(2)}).`
);
console.log(`\nWritten to private-eval/${lab.name.toLowerCase().replace(/[^a-z0-9]+/g, "-")}/eval-lab.json (git ignores it).`);
const leftovers = leftoverIdentifiers(json, biopsyNumbers);
console.log(leftovers.length ? `WARNING: ${leftovers.length} possible identifier(s) left — don't share the file; tell OpenDesk.` : "No obvious identifiers left.");
