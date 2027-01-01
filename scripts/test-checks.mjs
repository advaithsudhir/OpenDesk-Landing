// Self-tests for the plain-code parts of the pipeline. No AI, no database,
// no cost: run them any time.
//
//   npm run test:checks

import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { fnac, fluidCytology, histopathology, papSmear, peripheralSmear, REPORT_TYPES, sectionKeys, sttContextFor } from "../config/report-types/index.ts";
import { visibleReportTypes } from "../lib/app/reportTypes.ts";
import { checkTemplateUse, fillTemplate, formatCytologyCategory, isFillerOnly, normaliseDimensions, normaliseTnmStaging, runReportChecks, findNonLatin, trailingDiagnosisClause, isImpressionLeadInOmission, isCompoundTermFlag } from "../reportChecks.ts";
import { MISSING_REASON, resolveAssignments } from "../lib/pipeline/assign.ts";
import { findBiopsyNumber, formatCytologyNumber, formatSmearNumber, isBiopsyLeadOnly, removeWordSequence, spokenToId } from "../lib/pipeline/biopsy.ts";
import { stripPatientLead } from "../lib/pipeline/patientDetails.ts";
import { segmentTranscript, withoutHint } from "../lib/pipeline/segment.ts";
import { cleanSpecimenLabel, labelIsAutomatic, specimenLabelFrom } from "../lib/pipeline/specimen.ts";
import { buildSttTerms, estimateTokens, MAX_TERM_TOKENS, MAX_TERMS } from "../lib/pipeline/sttTerms.ts";
import { ABBREVIATIONS, COMPOUND_TERMS, detectSpecimen, KNOWLEDGE_PACK_STATUS, MISHEARINGS as HISTO_MISHEARINGS, packKeyterms, POLYP_TERMS, SCRIPT_FIXES } from "../config/knowledge/histopathology/index.ts";
import { MISHEARINGS as HAEM_MISHEARINGS } from "../config/knowledge/haematology/index.ts";
import { aggregateEditRules, correctedTerms, deidentify, diffEdits, editSummary, findMishearings, formatExamples, invertedFindingSuggestions, pickExamples } from "../lib/pipeline/labLearning.ts";
import { renderReview, REVIEW_PATH } from "./build-knowledge-review.mjs";
import { BACKUP_MARK, transcribe } from "../lib/pipeline/stt.ts";
import { loadLabContext } from "../lib/pipeline/server.ts";
import { levelFromRms, NoSoundWatch } from "../lib/app/micLevel.ts";
import { buildReportEmail, reportSections, reportSectionsHtml, reportSectionsHtmlTwoColumn, reportSectionsText, reportSubject } from "../lib/report/email.ts";
import { sendIdempotencyKey, sendReport } from "../lib/report/send.ts";
import { checkDemoRequest, demoRequestEmail, DEMO_REQUEST_TO, RateLimiter } from "../lib/site/demoRequest.ts";
import { fitsSection, isGrossMicroSwap } from "../lib/pipeline/sectionFit.ts";
import { isSafePreference, isPluralChange, classifyPreference, candidatePreferences, applyLabPreferences, learnedWordingFlags, suggestPreferences, starterCandidates, STARTER_PREFERENCES } from "../lib/pipeline/preferences.ts";
import { wordAlternatives } from "../lib/app/wordAlternatives.ts";
import { scoreSection, scoreLab } from "../lib/eval/rerunScore.ts";
import { textKeyterms } from "../lib/pipeline/labLearning.ts";
import { RapidQueue, rapidOutcome, rapidSummary, RAPID_MAX_CASES } from "../lib/app/rapidFire.ts";
import { parseNumberParts, nextNumber, expandStartingNumbers, numberAt, chooseNumber } from "../lib/app/autoNumber.ts";
import { hasCriticalTerm, introducesFinding, isCriticalSuggestion } from "../lib/pipeline/criticalTerms.ts";
import { keepAllAsSaid } from "../lib/pipeline/suggestionService.ts";
import { DISCARD_QUESTION, leavesPage, listUrlFor } from "../lib/app/navState.ts";
import { deidentifyDeep, deidentifyText, leftoverIdentifiers } from "../lib/eval/deidentify.ts";
import { analyseCase, analyseLab } from "../lib/eval/analyze.ts";
import { suggestBiopsyPattern, testPattern } from "../lib/internal/patterns.ts";
import { checkWizard } from "../lib/internal/wizard.ts";
import { costPerCase, costsByLab, SPEECH_PRICES_PER_HOUR, USD_INR } from "../lib/internal/costs.ts";
import { STARTER_GLOSSARY, STARTER_TEMPLATES } from "../config/starter/histopathology.ts";
import { inviteEmail, inviteToLab } from "../lib/app/invites.ts";
import { applySuggestion, rebase, recheck, StaleSuggestionError } from "../lib/pipeline/suggestions.ts";

const DAD_PATTERN = "^B\\d{3,5}/\\d{2}$";
let passed = 0;
let failed = 0;
function test(name, fn) {
  try {
    fn();
    passed++;
    console.log(`  ✓ ${name}`);
  } catch (err) {
    failed++;
    console.log(`  ✗ ${name}\n      ${String(err.message).split("\n").join("\n      ")}`);
  }
}
const words = (t) => t.split(/\s+/).filter(Boolean);

/* ------------------------------------------------------------------ */
console.log("Report types");
test("histopathology has the 5 sections in order, diagnosis bold", () => {
  assert.deepEqual(sectionKeys(histopathology), ["clinical_details", "nature_of_specimen", "macroscopy", "microscopy", "diagnosis"]);
  assert.equal(histopathology.sections.find((s) => s.key === "diagnosis").bold, true);
});
test("every section has headings and meaning clues; groups cover every section once", () => {
  for (const key of sectionKeys(histopathology)) {
    assert.ok(histopathology.headings[key], `headings for ${key}`);
    assert.ok(histopathology.meaningClues[key]?.length, `clues for ${key}`);
  }
  assert.deepEqual(histopathology.groups.flatMap((g) => g.keys).sort(), sectionKeys(histopathology).sort());
});
test("the database seed (migrations) matches the config", () => {
  const dir = fileURLToPath(new URL("../supabase/migrations/", import.meta.url));
  const files = readdirSync(dir).filter((f) => f.endsWith(".sql")).sort();
  const texts = files.map((f) => readFileSync(dir + f, "utf8"));
  // Simulate report_type_sections across every migration, the way the database
  // ends up: inserts (first write wins, matching "on conflict do nothing"),
  // then position / label updates, then deletes. A later migration can replace
  // an earlier one's placeholder rows (see 20270103000000_cytology_real_sections).
  const map = new Map(); // "type|key" -> { type, key, label, order }
  for (const sql of texts) {
    for (const m of sql.matchAll(/\('(\w+)', '(\w+)', '([^']+)', (\d+)\)/g)) {
      const k = `${m[1]}|${m[2]}`;
      if (!map.has(k)) map.set(k, { type: m[1], key: m[2], label: m[3], order: Number(m[4]) });
    }
  }
  const all = texts.join("\n");
  for (const m of all.matchAll(/update public\.report_type_sections set position = (\d+)(?:, label = '([^']+)')? where report_type = '(\w+)' and section_key = '(\w+)'/g)) {
    const e = map.get(`${m[3]}|${m[4]}`);
    if (e) { e.order = Number(m[1]); if (m[2]) e.label = m[2]; }
  }
  for (const m of all.matchAll(/delete from public\.report_type_sections where report_type = '(\w+)' and section_key in \(([^)]+)\)/g)) {
    for (const key of m[2].split(",").map((s) => s.trim().replace(/^'|'$/g, ""))) map.delete(`${m[1]}|${key}`);
  }
  const byOrder = (a, b) => a.order - b.order;
  for (const rt of Object.values(REPORT_TYPES)) {
    const fromDb = [...map.values()].filter((r) => r.type === rt.id).map(({ key, label, order }) => ({ key, label, order })).sort(byOrder);
    const fromConfig = rt.sections.map(({ key, label, order }) => ({ key, label, order })).sort(byOrder);
    assert.deepEqual(fromDb, fromConfig, `report type ${rt.id}`);
  }
});

/* ------------------------------------------------------------------ */
console.log("Migrations are safe to re-run");
const migDir = fileURLToPath(new URL("../supabase/migrations/", import.meta.url));
for (const file of readdirSync(migDir).filter((f) => f.endsWith(".sql")).sort()) {
  const sql = readFileSync(migDir + file, "utf8").replace(/\r\n/g, "\n");
  test(file, () => {
    const problems = [];
    for (const m of sql.matchAll(/^create table (?!if not exists)/gm)) problems.push(`create table without "if not exists" at ${m.index}`);
    for (const m of sql.matchAll(/^create (?:unique )?index (?!if not exists)/gm)) problems.push(`create index without "if not exists" at ${m.index}`);
    for (const m of sql.matchAll(/^create function /gm)) problems.push(`"create function" without "or replace" at ${m.index}`);
    for (const m of sql.matchAll(/add column (?!if not exists)/g)) problems.push(`add column without "if not exists" at ${m.index}`);
    for (const m of sql.matchAll(/^create policy ("[^"]+")\n\s+on ([\w.]+)/gm)) {
      if (!sql.slice(0, m.index).includes(`drop policy if exists ${m[1]} on ${m[2]};`)) problems.push(`policy ${m[1]} not dropped first`);
    }
    for (const m of sql.matchAll(/^create trigger (\w+)\n[^\n]* on ([\w.]+)/gm)) {
      if (!sql.slice(0, m.index).includes(`drop trigger if exists ${m[1]} on ${m[2]};`)) problems.push(`trigger ${m[1]} not dropped first`);
    }
    for (const m of sql.matchAll(/add constraint (\w+)/g)) {
      if (!sql.slice(0, m.index).includes(`drop constraint if exists ${m[1]}`)) problems.push(`constraint ${m[1]} not dropped first`);
    }
    for (const m of sql.matchAll(/^insert into [\s\S]*?;/gm)) {
      if (!/on conflict/.test(m[0])) problems.push(`insert without "on conflict" at ${m.index}`);
    }
    assert.deepEqual(problems, []);
  });
}

/* ------------------------------------------------------------------ */
console.log("Segments (code)");
const accountFor = (transcript, seg) => {
  const got = [...seg.segments.map((s) => s.text), ...seg.removed, ...seg.dropped].flatMap(words).sort();
  assert.deepEqual(got, words(transcript).sort(), "every word must have a home");
};
test("no headings at all: one segment per sentence, every word kept", () => {
  const t = "psoriasis. skin biopsy. skin with underlying soft tissue measuring 1.5 into one into one centimeter. cut section grey white.";
  const seg = segmentTranscript(t, histopathology);
  assert.deepEqual(seg.segments.map((s) => s.text), [
    "psoriasis.",
    "skin biopsy.",
    "skin with underlying soft tissue measuring 1.5 into one into one centimeter.",
    "cut section grey white.",
  ]);
  assert.ok(seg.segments.every((s) => !s.heading && !s.under));
  accountFor(t, seg);
});
test("strong headings are split off and removed, even mid-sentence; 'under' carries on", () => {
  const t = "Macroscopy specimen measures two by one cm skin grey brown microscopy sections show dermis. Dermis shows infiltrate.";
  const seg = segmentTranscript(t, histopathology);
  assert.deepEqual(seg.removed, ["Macroscopy", "microscopy"]);
  assert.equal(seg.segments[0].heading, "macroscopy");
  assert.equal(seg.segments[0].text, "specimen measures two by one cm skin grey brown");
  assert.equal(seg.segments[1].heading, "microscopy");
  assert.equal(seg.segments[1].text, "sections show dermis.", "'sections show' stays in the text");
  assert.equal(seg.segments[2].under, "microscopy");
  accountFor(t, seg);
});
test("'next section diagnosis'-style lead words go with the heading; a heading alone applies to what follows", () => {
  const t = "Clinical details. Psoriasis. Next section impression psoriasiform dermatitis.";
  const seg = segmentTranscript(t, histopathology);
  assert.deepEqual(seg.removed, ["Clinical details.", "Next section impression"]);
  assert.equal(seg.segments[0].text, "Psoriasis.");
  assert.equal(seg.segments[0].under, "clinical_details");
  assert.equal(seg.segments[1].heading, "diagnosis");
  accountFor(t, seg);
});
test("ambiguous start words are only hints and stay in the text ('Specimen measures 2 cm')", () => {
  const seg = segmentTranscript("Specimen measures 2 cm. Gross: grey white.", histopathology);
  assert.equal(seg.segments[0].text, "Specimen measures 2 cm.");
  assert.equal(seg.segments[0].hint, "nature_of_specimen");
  assert.equal(seg.segments[0].heading, null);
  assert.equal(seg.segments[1].hint, "macroscopy");
});
test("a confirmed start label comes off: 'Received skin biopsy.' → 'skin biopsy.'; 'Gross: grey' → 'grey'", () => {
  const seg = segmentTranscript("Received skin biopsy. Gross: grey white.", histopathology).segments;
  assert.deepEqual(withoutHint(seg[0]), { text: "skin biopsy.", removed: "Received" });
  assert.deepEqual(withoutHint(seg[1]), { text: "grey white.", removed: "Gross:" });
});
test("not split after 'on' / 'clinical' ('on macroscopy the …', 'clinical diagnosis')", () => {
  const t = "Seen on macroscopy the lesion is grey. Clinical diagnosis psoriasis.";
  const seg = segmentTranscript(t, histopathology);
  assert.equal(seg.segments[0].text, "Seen on macroscopy the lesion is grey.");
  assert.equal(seg.removed.length, 0);
  accountFor(t, seg);
});
test("pause/resume commands are removed; filler-only sentences are dropped", () => {
  const t = "Skin biopsy. pause recording. resume recording. Um. Cut section grey.";
  const seg = segmentTranscript(t, histopathology);
  assert.deepEqual(seg.segments.map((s) => s.text), ["Skin biopsy.", "Cut section grey."]);
  assert.deepEqual(seg.removed, ["pause recording.", "resume recording."]);
  assert.deepEqual(seg.dropped, ["Um."]);
  accountFor(t, seg);
});
test("a lab's own heading words work (multi-word: strong)", () => {
  const seg = segmentTranscript("Grossing notes skin grey.", histopathology, { macroscopy: ["grossing notes"] });
  assert.equal(seg.segments[0].heading, "macroscopy");
  assert.equal(seg.segments[0].text, "skin grey.");
});

/* ------------------------------------------------------------------ */
console.log("Real-test fixes (B998/26, B999/26)");
test("B998: 'two one specimen. Core biopsy' → 'specimen' is the heading, not text", () => {
  const t = "Clinical details. lump in left breast, two one specimen. Core biopsy, left breast. Macroscope received multiple gray white linear codes.";
  const seg = segmentTranscript(t, histopathology);
  assert.equal(seg.segments[0].text, "lump in left breast, two one");
  assert.equal(seg.segments[1].text, "Core biopsy, left breast.");
  assert.equal(seg.segments[1].heading, "nature_of_specimen");
  assert.ok(seg.removed.includes("specimen.") && seg.removed.includes("Macroscope"), JSON.stringify(seg.removed));
  assert.equal(seg.segments[2].heading, "macroscopy");
  accountFor(t, seg);
});
test("no punctuation: '… two months specimen core biopsy left breast macroscopy received …'", () => {
  const seg = segmentTranscript("lump in left breast two months specimen core biopsy left breast macroscopy received multiple cores", histopathology);
  assert.deepEqual(seg.segments.map((s) => s.text), ["lump in left breast two months", "core biopsy left breast", "received multiple cores"]);
  assert.deepEqual(seg.segments.map((s) => s.heading), [null, "nature_of_specimen", "macroscopy"]);
});
test("B999: '… swelling received in formalin …' starts the macroscopy text; 'Cut section shows' stays together", () => {
  const t = "Excision biopsy of right third toe swelling received in formalin, a single gray white soft tissue. Cut section shows a gray white foam area.";
  const seg = segmentTranscript(t, histopathology);
  assert.deepEqual(seg.segments.map((s) => s.text), [
    "Excision biopsy of right third toe swelling",
    "received in formalin, a single gray white soft tissue.",
    "Cut section shows a gray white foam area.",
  ]);
  assert.equal(seg.segments[2].heading, null, "'Cut section shows' is not the microscopy heading");
});
test("'the specimen.' at the end of a sentence stays text", () => {
  const seg = segmentTranscript("Ink applied to the specimen. Core biopsy shows tumour.", histopathology);
  assert.equal(seg.segments[0].text, "Ink applied to the specimen.");
  assert.equal(seg.removed.length, 0);
});
test("accepting a suggestion that drops a number ('two one specimen' → 'one specimen') is flagged", () => {
  const text = "Lump in left breast, two one specimen.";
  const at = text.indexOf("two one specimen");
  const s = { id: "n", section_key: "clinical_details", start: at, end: at + 16, current_text: "two one specimen", suggested_text: "one specimen", kind: "possible_mishearing", reason: "", confidence: "medium" };
  const out = applySuggestion([{ section_key: "clinical_details", text, suggestions: [s], check_source: "lump in left breast, two one specimen." }], "n", "accept");
  const r = recheck(out.changed[0], [], false);
  assert.equal(r.needs_review, true);
  assert.ok(r.check_issues.some((i) => i.type === "NUMBER"), JSON.stringify(r.check_issues));
});
test("count words must match: 'a single bit' → 'a bit' fails", () => {
  assert.equal(runReportChecks("a single grey white bit", "A grey-white bit.").ok, false);
  assert.equal(runReportChecks("a single grey white bit", "A single grey-white bit.").ok, true);
});
test("known mishearings become suggestions: but/bit, foam/firm, codes/cores, into cassette, metered", () => {
  const apply = (text) =>
    histopathology.commonMishearings.flatMap((r) =>
      [...text.matchAll(new RegExp(r.pattern, "gi"))].map((m) => `${m[0]} → ${m[0].replace(new RegExp(r.pattern, "i"), r.suggestion)}`)
    );
  assert.deepEqual(apply("a single grey-white soft tissue, but measuring 2 cm"), ["but measuring → bit measuring"]);
  assert.deepEqual(apply("a grey-white foam area"), ["foam area → firm area"]);
  assert.deepEqual(apply("multiple grey-white linear codes"), ["linear codes → linear cores"]);
  assert.deepEqual(apply("the tissues are metered into cassette"), ["into cassette → in two cassette", "metered → submitted"]);
  assert.deepEqual(apply("measuring 1.5 into 1 into 1 cm"), [], "'into' between measurements is not a mishearing");
});
test("short negative findings are recognised ('No atypia.', 'No evidence of malignancy.')", () => {
  const p = histopathology.negativeFindings.patterns.map((x) => new RegExp(x, "i"));
  for (const t of ["No atypia.", "No evidence of malignancy.", "Negative for malignancy."]) assert.ok(p.some((r) => r.test(t)), t);
  assert.ok(!p.some((r) => r.test("Epidermal inclusion cyst, right third toe.")));
});
test("grossing keyterms (from the pack) come after the lab's glossary, before the pack's other words", () => {
  const terms = buildSttTerms({ templates: [], glossary: ["haemorrhage"] });
  for (const w of ["bit", "firm", "cassettes", "formalin", "cores", "linear", "cystic", "excision"]) assert.ok(terms.includes(w), w);
  assert.ok(terms.indexOf("haemorrhage") < terms.indexOf("bit"));
  assert.ok(terms.indexOf("excision") < terms.indexOf("punch biopsy"), "then specimen types");
});
test("polyp-family terms are keyterms so speech-to-text listens for them", () => {
  const pack = packKeyterms();
  for (const w of ["polyps", "polypoid", "pseudopolyps"]) assert.ok(pack.includes(w), w);
  for (const w of ["pseudopolyps", "polypoid", "polypectomy"]) assert.ok(POLYP_TERMS.includes(w), w);
});
test("a lone 'No polyps.' is flagged as a possible mishearing → Pseudopolyps", () => {
  const rules = histopathology.invertibleFindings;
  const m = invertedFindingSuggestions(rules, "No polyps.", 0, histopathology.negativeFindings.patterns);
  assert.equal(m.length, 1);
  assert.equal(m[0].current_text, "No polyps.");
  assert.equal(m[0].suggested_text, "Pseudopolyps.");
  // Span points at the sentence.
  assert.equal("No polyps.".slice(m[0].start, m[0].end), "No polyps.");
});
test("a short lone negative with no known alternative is a confirm-only flag", () => {
  const m = invertedFindingSuggestions([], "No pigment.", 0, histopathology.negativeFindings.patterns);
  assert.equal(m.length, 1);
  assert.equal(m[0].suggested_text, m[0].current_text, "confirm only: same text");
  assert.match(m[0].reason, /opposite|re-record/i);
});
test("standard negatives ('No atypia.', 'No evidence of malignancy.') are known-good, not flagged", () => {
  const kg = histopathology.negativeFindings.patterns;
  for (const t of ["No atypia.", "No evidence of malignancy.", "Negative for malignancy."])
    assert.equal(invertedFindingSuggestions(histopathology.invertibleFindings, t, 0, kg).length, 0, t);
});
test("a negative inside a longer description is not flagged (only a lone short sentence is)", () => {
  const kg = histopathology.negativeFindings.patterns;
  assert.equal(invertedFindingSuggestions([], "The colon shows no polyps and normal mucosa throughout.", 0, kg).length, 0);
  assert.equal(invertedFindingSuggestions([], "No polyps. Mucosa is unremarkable.", 0, kg).length, 0, "two sentences");
});
test("inverted-finding flag reads only the newly dictated text (from the given offset)", () => {
  const base = "Sections show colonic mucosa with crypt distortion. ";
  const m = invertedFindingSuggestions(histopathology.invertibleFindings, base + "No polyps.", base.length, histopathology.negativeFindings.patterns);
  assert.equal(m.length, 1);
  assert.equal((base + "No polyps.").slice(m[0].start, m[0].end), "No polyps.");
});
test("starter preferences are all suggestion-only (they touch numbers, never auto)", () => {
  assert.ok(STARTER_PREFERENCES.length > 0);
  for (const p of STARTER_PREFERENCES) assert.equal(isSafePreference(p.from_text, p.to_text), false, `${p.from_text}→${p.to_text}`);
  // Counts as words and proper Roman node levels are both present.
  assert.ok(STARTER_PREFERENCES.some((p) => p.from_text === "4 bits" && p.to_text === "Four bits"));
  assert.ok(STARTER_PREFERENCES.some((p) => p.from_text === "level 2" && p.to_text === "Level II"));
  assert.ok(STARTER_PREFERENCES.some((p) => p.to_text === "Level III"));
  // Never offers lowercase "ll"/"lll" as the result.
  assert.ok(!STARTER_PREFERENCES.some((p) => /\bll+\b/i.test(p.to_text)));
});
test("starter candidates are offered, marked starter, and drop ones the lab already decided", () => {
  const all = starterCandidates([], []);
  assert.ok(all.length === STARTER_PREFERENCES.length);
  assert.ok(all.every((c) => c.starter === true && c.auto === false && c.status === "suggested"));
  assert.ok(all.every((c) => c.occurrences === undefined));
  // A decided one is left out; so is one already a learned candidate.
  const minusDecided = starterCandidates([{ from_text: "4 bits", to_text: "Four bits" }], []);
  assert.ok(!minusDecided.some((c) => c.from_text === "4 bits"));
  const minusLearned = starterCandidates([], [{ from_text: "level 2", to_text: "Level II" }]);
  assert.ok(!minusLearned.some((c) => c.from_text === "level 2"));
});

/* ------------------------------------------------------------------ */
console.log("Every segment exactly once");
const segs = segmentTranscript("Macroscopy skin grey. Cut section white. Psoriasis.", histopathology).segments;
const keys = sectionKeys(histopathology);
test("a segment the AI skipped goes with the text around it, low confidence, never dropped", () => {
  const out = resolveAssignments(segs, [{ segment_id: "s1", section: "macroscopy", confidence: "high", how: "heading", second_choice: null, reason: "" }], keys, "clinical_details");
  assert.equal(out.length, 3);
  assert.equal(out[1].section, "macroscopy");
  assert.equal(out[1].confidence, "low");
  assert.equal(out[1].reason, MISSING_REASON);
});
test("duplicates and unknown ids are ignored; an invalid second choice becomes null", () => {
  const out = resolveAssignments(
    segs,
    [
      { segment_id: "s3", section: "diagnosis", confidence: "medium", how: "meaning", second_choice: "diagnosis", reason: "" },
      { segment_id: "s3", section: "clinical_details", confidence: "high", how: "meaning", second_choice: null, reason: "" },
      { segment_id: "s9", section: "diagnosis", confidence: "high", how: "meaning", second_choice: null, reason: "" },
    ],
    keys,
    "clinical_details"
  );
  assert.equal(out.length, 3);
  assert.equal(out[2].section, "diagnosis");
  assert.equal(out[2].second_choice, null);
});

/* ------------------------------------------------------------------ */
console.log("Suggestions");
const state = (section_key, text, suggestions = [], check_source = text) => ({ section_key, text, suggestions, check_source });
const sugg = (id, section_key, text, current, suggested, kind = "possible_mishearing", extra = {}) => {
  const start = text.indexOf(current);
  return { id, section_key, start, end: start + current.length, current_text: current, suggested_text: suggested, kind, reason: "", confidence: "medium", ...extra };
};
test("accept replaces the words and shifts the other suggestions", () => {
  const text = "Gangrene of left third two. Lymphoplasmatic infiltrate.";
  const a = sugg("a", "clinical_details", text, "third two", "third toe");
  const b = sugg("b", "clinical_details", text, "Lymphoplasmatic", "Lymphoplasmacytic", "term");
  const out = applySuggestion([state("clinical_details", text, [a, b])], "a", "accept");
  const s = out.changed[0];
  assert.equal(s.text, "Gangrene of left third toe. Lymphoplasmatic infiltrate.");
  assert.equal(s.suggestions.length, 1);
  assert.equal(s.text.slice(s.suggestions[0].start, s.suggestions[0].end), "Lymphoplasmatic");
});
test("accept with the doctor's own edit; reject only removes the suggestion", () => {
  const text = "Gangrene of left third two.";
  const a = sugg("a", "clinical_details", text, "third two", "third toe");
  assert.equal(applySuggestion([state("clinical_details", text, [a])], "a", "accept", "3rd toe").changed[0].text, "Gangrene of left 3rd toe.");
  const r = applySuggestion([state("clinical_details", text, [a])], "a", "reject");
  assert.equal(r.changed[0].text, text);
  assert.equal(r.changed[0].suggestions.length, 0);
  assert.equal(r.accepted, false);
});
test("a suggestion whose words were edited away can't be accepted; a moved one is found again", () => {
  const a = sugg("a", "clinical_details", "Gangrene of left third two.", "third two", "third toe");
  assert.throws(() => applySuggestion([state("clinical_details", "Gangrene of left 3rd toe.", [a])], "a", "accept"), StaleSuggestionError);
  const moved = applySuggestion([state("clinical_details", "Wet gangrene of left third two.", [a])], "a", "accept");
  assert.equal(moved.changed[0].text, "Wet gangrene of left third toe.");
  assert.deepEqual(rebase("x third two", [a]).map((s) => s.start), [2]);
});
test("placement: the text moves to the end of the other section (with its own suggestions)", () => {
  const macro = "Skin grey. Psoriasiform dermatitis.";
  const p = sugg("p", "macroscopy", macro, "Psoriasiform dermatitis.", "Psoriasiform dermatitis.", "placement", { target_section: "diagnosis", raw_text: "psoriasiform dermatitis." });
  const inner = sugg("i", "macroscopy", macro, "Psoriasiform", "Psoriasiform", "term");
  const out = applySuggestion([state("macroscopy", macro, [p, inner]), state("diagnosis", "")], "p", "accept");
  const [src, tgt] = out.changed;
  assert.equal(src.text, "Skin grey.");
  assert.equal(tgt.text, "Psoriasiform dermatitis.");
  assert.equal(tgt.suggestions.length, 1);
  assert.equal(tgt.text.slice(tgt.suggestions[0].start, tgt.suggestions[0].end), "Psoriasiform");
});
test("template blank: needs a value; filling it clears the 'Blanks not filled' issue", () => {
  const text = "Serosa is [serosa].";
  const blank = sugg("t", "macroscopy", text, "[serosa]", "", "template_blank");
  assert.throws(() => applySuggestion([state("macroscopy", text, [blank])], "t", "accept"));
  const out = applySuggestion([state("macroscopy", text, [blank])], "t", "accept", "congested");
  assert.equal(out.changed[0].text, "Serosa is congested.");
  const issues = [{ source: "template", type: "BLANKS_NOT_FILLED", message: "Blanks not filled: serosa" }];
  const r = recheck(out.changed[0], issues, true);
  assert.equal(r.needs_review, false, JSON.stringify(r.check_issues));
});
test("re-check after accepting 'third two' → 'third toe': the dropped 'two' is flagged for review; Checker issues kept", () => {
  const text = "Gangrene of left third two.";
  const a = sugg("a", "clinical_details", text, "third two", "third toe");
  const out = applySuggestion([state("clinical_details", text, [a], "gangrene of left third two.")], "a", "accept");
  const checkerIssue = { source: "checker", type: "TERM", message: "x" };
  const r = recheck(out.changed[0], [checkerIssue], true);
  // A number word left the text, so the doctor confirms it once more.
  assert.deepEqual(r.check_issues.map((i) => i.source), ["checker", "code"]);
  assert.equal(r.check_issues[1].type, "NUMBER");
  assert.equal(r.needs_review, true);
  // A suggestion that keeps every number re-checks clean.
  const text2 = "Lymphoplasmatic infiltrate.";
  const t2 = sugg("t", "microscopy", text2, "Lymphoplasmatic", "Lymphoplasmacytic", "term");
  const out2 = applySuggestion([state("microscopy", text2, [t2], "lymphoplasmatic infiltrate.")], "t", "accept");
  assert.equal(recheck(out2.changed[0], [], false).needs_review, false);
});

/* ------------------------------------------------------------------ */
console.log("Biopsy number search");
test("phone mishearing: 'C number b 2716 slash 26' -> B2716/26", () => {
  const g = findBiopsyNumber("C number b 2716 slash 26. Clinical details gangrene of left third two.", DAD_PATTERN);
  assert.equal(g?.number, "B2716/26");
  assert.equal(g?.heard, "C number b 2716 slash 26.");
  assert.equal(g?.core, "b 2716 slash 26.");
});
test("spoken in pairs: 'B twenty-seven sixteen slash twenty-six' -> B2716/26", () => {
  assert.equal(findBiopsyNumber("Biopsy B twenty-seven sixteen slash twenty-six. Clinical details", DAD_PATTERN)?.number, "B2716/26");
  assert.equal(spokenToId(["B", "twenty", "seven", "twenty", "slash", "twenty", "six"]), "B2720/26");
});
test("measurements are not biopsy numbers; no pattern, no guess", () => {
  assert.equal(findBiopsyNumber("specimen measures two point five by two centimetres, 7 by 3", DAD_PATTERN), null);
  assert.equal(findBiopsyNumber("b 2716 slash 26", null), null);
});
test("leftover lead words ('C number') are recognised; a lone 'no' is not", () => {
  for (const t of ["C number", "biopsy number", "biopsy no.", "number"]) assert.equal(isBiopsyLeadOnly(t), true, t);
  for (const t of ["no", "C", "no evidence", "number of nodes"]) assert.equal(isBiopsyLeadOnly(t), false, t);
  assert.equal(removeWordSequence("C number b 2716 slash 26. gangrene", "C number b 2716 slash 26."), "gangrene");
});

/* ------------------------------------------------------------------ */
console.log("Speech keyterms");
const lab = {
  templates: [{ trigger_phrases: ["routine gall bladder"] }, { trigger_phrases: ["routine appendix"] }],
  glossary: ["haemorrhage", "Gall Bladder", "cholelithiasis"],
};
const terms = buildSttTerms({
  ...lab,
  examples: [
    { case_id: "c1", specimen_type: "skin biopsy", site: "toe", created_at: "2026-12-01", sections: { macroscopy: "Received keratinous nodule, keratinous material within." } },
  ],
});
test("order: biopsy words, glossary, template phrases, example words, then the knowledge pack; no duplicates", () => {
  assert.deepEqual(terms.slice(0, 2), ["biopsy number", "biopsy"]);
  assert.ok(terms.indexOf("haemorrhage") < terms.indexOf("routine gall bladder"), "glossary before template phrases");
  assert.ok(terms.indexOf("routine appendix") < terms.indexOf("keratinous"), "template phrases before example words");
  assert.ok(terms.indexOf("keratinous") < terms.indexOf("cassette"), "example words before the pack");
  assert.ok(packKeyterms().includes("cassette"));
  assert.equal(terms.filter((t) => t.toLowerCase() === "gall bladder").length, 1);
});
test(`within limits (<= ${MAX_TERMS} terms, <= ${MAX_TERM_TOKENS} estimated tokens); the pack is cut first`, () => {
  const big = buildSttTerms({ templates: lab.templates, glossary: Array.from({ length: 150 }, (_, i) => `lab term ${i}`) });
  assert.ok(big.length <= MAX_TERMS);
  assert.ok(big.reduce((n, t) => n + estimateTokens(t), 0) <= MAX_TERM_TOKENS);
  assert.ok(!big.includes(packKeyterms().at(-1)), "pack words are cut first");
  assert.ok(big.includes("lab term 0"));
});

/* ------------------------------------------------------------------ */
console.log("Knowledge pack");
const sayMish = (text) => findMishearings(histopathology.commonMishearings, text).map((m) => [m.current_text, m.suggested_text]);
test("catches 'foam area', 'linear codes' and 'into cassette' as suggestions", () => {
  assert.deepEqual(sayMish("Cut section shows a foam area."), [["foam area", "firm area"]]);
  assert.deepEqual(sayMish("Received two linear codes of tissue."), [["linear codes", "linear cores"]]);
  assert.deepEqual(sayMish("Entire tissue submitted into cassette."), [["into cassette", "in two cassette"]]);
  assert.deepEqual(sayMish("Foam area noted."), [["Foam area", "Firm area"]], "keeps the capital");
});
test("leaves normal text alone (no false alarms)", () => {
  for (const t of [
    "Cut section shows a firm grey-white area.",
    "Two linear cores, each 1 cm.",
    "Entire tissue submitted in two cassettes.",
    "Tumour infiltrating into the dermis.",
    "Foamy macrophages are seen.",
  ]) assert.deepEqual(sayMish(t), [], t);
});
test("is marked unreviewed, and its review file is up to date", () => {
  assert.equal(KNOWLEDGE_PACK_STATUS, "unreviewed");
  const onDisk = readFileSync(REVIEW_PATH, "utf8").replace(/\r\n/g, "\n");
  assert.equal(onDisk, renderReview(), "run: npm run knowledge:review");
});
test("specimen type and site are recognised", () => {
  assert.deepEqual(detectSpecimen("Excision biopsy from right third toe."), { specimen_type: "excision biopsy", site: "digit" });
  assert.equal(detectSpecimen("Gall bladder for histopathology.").specimen_type, "gall bladder");
  assert.deepEqual(detectSpecimen("received a label"), { specimen_type: null, site: null });
});

/* ------------------------------------------------------------------ */
console.log("Learning from approved cases");
test("de-identify removes the biopsy number in any spacing", () => {
  assert.equal(deidentify("Biopsy number B999/26. Cyst, right toe.", "B999/26"), "Cyst, right toe.");
  assert.equal(deidentify("Report for B 999 / 26 follows.", "B999/26"), "Report for follows.");
  assert.equal(deidentify("No number here.", "B999/26"), "No number here.");
});
test("edits between AI draft and approved text; repeated ones become rules", () => {
  const e1 = diffEdits("Received but measuring 1 cm. Submitted into cassette.", "Received bit measuring 1 cm. Submitted in two cassettes.");
  assert.deepEqual(e1, [
    { from: "but", to: "bit" },
    { from: "into cassette", to: "in two cassettes" },
  ]);
  assert.deepEqual(diffEdits("Same text.", "same text"), [], "case and punctuation don't count");
  const e2 = diffEdits("A but measuring 2 cm.", "A bit measuring 2 cm.");
  const rules = aggregateEditRules([...e1, ...e2]);
  assert.deepEqual(rules, [{ from: "but", to: "bit", count: 2 }]);
});
const ex = (case_id, specimen_type, site, created_at) => ({ case_id, specimen_type, site, created_at, sections: { diagnosis: `${case_id} dx` } });
test("similar examples: same specimen type and site first, then type, then site, then newest; one per case", () => {
  const all = [
    ex("old-same", "excision biopsy", "digit", "2026-11-01"),
    ex("type-only", "excision biopsy", "breast", "2026-11-20"),
    ex("site-only", "skin biopsy", "digit", "2026-11-25"),
    ex("newest-other", "cholecystectomy", "gall bladder", "2026-12-05"),
    ex("type-only", "excision biopsy", "breast", "2026-11-28"), // approved again
  ];
  const picked = pickExamples(all, { specimen_type: "excision biopsy", site: "digit" });
  assert.deepEqual(picked.map((e) => e.case_id), ["old-same", "type-only", "site-only"]);
  assert.equal(picked[1].created_at, "2026-11-28", "the latest approval of a case");
  assert.deepEqual(pickExamples(all, { specimen_type: null, site: null }, 2).map((e) => e.case_id), ["newest-other", "type-only"]);
});
test("style examples: templates stand in until there are enough approved cases", () => {
  const tpl = [{ id: "t", name: "Routine appendix", trigger_phrases: ["routine appendix"], section_key: "macroscopy", body: "Appendix measuring [length] cm." }];
  const few = formatExamples(histopathology, [ex("a", "excision biopsy", "digit", "2026-12-01")], tpl);
  assert.match(few, /Never copy a finding/);
  assert.match(few, /Example 1 \(excision biopsy, digit\)/);
  assert.match(few, /Routine appendix: Appendix measuring/);
  const enough = formatExamples(histopathology, [1, 2, 3].map((n) => ex(`c${n}`, null, null, `2026-12-0${n}`)), tpl);
  assert.doesNotMatch(enough, /Routine appendix/);
  assert.equal(formatExamples(histopathology, [], []), "");
});

/* ------------------------------------------------------------------ */
console.log("Code number checks");
test("decimals: '7 × 3 cm' and '2.5 × 2.0 cm' pass; a changed value fails", () => {
  assert.equal(runReportChecks("seven by three centimetres", "7 × 3 cm").ok, true);
  assert.equal(runReportChecks("two point five by two centimetres", "2.5 × 2.0 cm").ok, true);
  assert.equal(runReportChecks("seven by three centimetres", "7 × 4 cm").ok, false);
});
test("'into' / 'x' / 'by' between numbers mean ×", () => {
  assert.equal(runReportChecks("1.5 into one into one centimeter", "1.5 × 1.0 × 1.0 cm").ok, true);
  assert.equal(runReportChecks("1.5 into one into one centimeter", "1.5 × 1.0 × 2.0 cm").ok, false);
  assert.equal(runReportChecks("2 x 3 cms", "2 × 3 cm").ok, true);
  assert.equal(normaliseDimensions("infiltrating into the dermis"), "infiltrating into the dermis");
});

/* ------------------------------------------------------------------ */
console.log("Filler, specimen label, templates");
test("filler only vs meaningful", () => {
  for (const t of ["with", "and the", "um,", "of."]) assert.equal(isFillerOnly(t), true, t);
  for (const t of ["no", "not", "right", "grey brown"]) assert.equal(isFillerOnly(t), false, t);
});
test("specimen label: first sentence, ≤ 40 chars, follows Nature of specimen unless typed", () => {
  assert.equal(specimenLabelFrom("Ray amputation specimen, 3rd toe."), "Ray amputation specimen, 3rd toe");
  assert.ok(specimenLabelFrom("Wide local excision of skin and subcutaneous tissue from the left forearm").length <= 40);
  assert.equal(cleanSpecimenLabel("  appendix;  "), "Appendix");
  assert.equal(labelIsAutomatic("Toe (Dr R)", "Ray amputation specimen, 3rd toe."), false);
});
test("template fill keeps unfilled blanks; a value that wasn't said is caught", () => {
  const f = fillTemplate("Measuring [length] × [width] cm. Serosa is [serosa].", [
    { blank: "length", value: "seven" },
    { blank: "width", value: "three" },
  ]);
  assert.equal(f.text, "Measuring seven × three cm. Serosa is [serosa].");
  const u = checkTemplateUse("routine gall bladder length seven", ["routine gall bladder"], ["length", "serosa"], [
    { blank: "length", value: "seven" },
    { blank: "serosa", value: "congested" },
  ]);
  assert.deepEqual(u.invented, ["congested"]);
});

/* ------------------------------------------------------------------ */
console.log("Speech-to-text (network faked, nothing sent)");
async function testAsync(name, fn) {
  try {
    await fn();
    passed++;
    console.log(`  ✓ ${name}`);
  } catch (err) {
    failed++;
    console.log(`  ✗ ${name}\n      ${String(err.message).split("\n").join("\n      ")}`);
  }
}
const realFetch = globalThis.fetch;
const realEnv = { ...process.env };
const realError = console.error;
const fakeStt = async (handler, fn) => {
  const calls = [];
  globalThis.fetch = async (url, init = {}) => {
    const call = { url: String(url), method: init.method ?? "GET", body: init.body };
    calls.push(call);
    const [status, json] = handler(call);
    return new Response(JSON.stringify(json), { status, headers: { "content-type": "application/json" } });
  };
  Object.assign(process.env, { STT_PROVIDER: "assemblyai", ASSEMBLYAI_API_KEY: "test-key", DEEPGRAM_API_KEY: "test-key" });
  console.error = () => {};
  try {
    return await fn(calls);
  } finally {
    globalThis.fetch = realFetch;
    console.error = realError;
    for (const k of ["STT_PROVIDER", "ASSEMBLYAI_API_KEY", "DEEPGRAM_API_KEY"]) {
      if (k in realEnv) process.env[k] = realEnv[k];
      else delete process.env[k];
    }
  }
};
const audio = new Uint8Array([1, 2, 3]);
await testAsync("AssemblyAI: medical mode, keyterms, context note, word confidence; transcript deleted after", () =>
  fakeStt(
    (c) =>
      c.url.endsWith("/upload") ? [200, { upload_url: "https://cdn/x" }]
      : c.method === "POST" ? [200, { id: "t1" }]
      : c.method === "DELETE" ? [200, {}]
      : [200, { status: "completed", text: "Third toe.", audio_duration: 4.2, speech_model_used: "assemblyai-stt-3-7",
          words: [{ text: "Third", confidence: 0.98 }, { text: "toe.", confidence: 0.3 }] }],
    async (calls) => {
      const r = await transcribe(audio, "audio/webm", ["third toe", "biopsy"], histopathology.sttContext);
      const body = JSON.parse(calls.find((c) => c.url.endsWith("/transcript") && c.method === "POST").body);
      assert.equal(body.domain, "medical-v1");
      assert.deepEqual(body.speech_models, ["assemblyai-stt-3-7"]);
      assert.deepEqual(body.keyterms_prompt, ["third toe", "biopsy"]);
      assert.match(body.prompt, /Histopathology grossing and microscopy dictation, Indian English/);
      assert.equal(r.transcript, "Third toe.");
      assert.deepEqual(r.lowConfidence, [{ word: "toe.", confidence: 0.3 }]);
      assert.equal(r.usedBackup, undefined);
      assert.match(r.usage.model, /^assemblyai:/);
      assert.ok(calls.some((c) => c.method === "DELETE" && c.url.endsWith("/transcript/t1")), "transcript deleted");
    }
  )
);
await testAsync("AssemblyAI fails twice → Deepgram transcribes, marked as backup in ai_usage", () =>
  fakeStt(
    (c) =>
      c.url.includes("assemblyai") ? [500, {}]
      : [200, { metadata: { duration: 3 }, results: { channels: [{ alternatives: [{ transcript: "Third toe.", words: [] }] }] } }],
    async (calls) => {
      const r = await transcribe(audio, "audio/webm", ["third toe"], histopathology.sttContext);
      assert.equal(calls.filter((c) => c.url.endsWith("/upload")).length, 2, "AssemblyAI tried twice");
      assert.equal(r.usedBackup, true);
      assert.equal(r.transcript, "Third toe.");
      assert.ok(r.usage.model.startsWith("deepgram:") && r.usage.model.endsWith(BACKUP_MARK), r.usage.model);
    }
  )
);

/* ------------------------------------------------------------------ */
console.log("Recording level bar");
test("decibel scale: silence 0, quiet voice clearly visible, normal speech high", () => {
  assert.equal(levelFromRms(0), 0);
  assert.ok(levelFromRms(0.0005) < 0.05, "background hiss stays flat");
  const quietVoice = 0.0144; // about −37 dB
  assert.ok(levelFromRms(quietVoice) > 0.4 && quietVoice * 4 < 0.1, "the old rms × 4 showed a quiet voice at under 10%");
  assert.ok(levelFromRms(0.072) > 0.7, "normal speech");
  assert.equal(levelFromRms(1), 1);
});
test("'can't hear you' only if nothing at all was heard in the first 4 s of recording", () => {
  const w = new NoSoundWatch(4000, 0);
  assert.equal(w.update(0, 3999), false);
  assert.equal(w.update(0, 4000), true);
  assert.equal(w.update(0.6, 4100), false, "speaking clears it");
  assert.equal(w.update(0, 20000), false, "and a long pause afterwards never brings it back");
  w.hold(30000); // paused and resumed
  assert.equal(w.update(0, 60000), false);
});
test("paused time doesn't count towards the 4 s", () => {
  const w = new NoSoundWatch(4000, 0);
  assert.equal(w.update(0, 2000), false);
  w.hold(10000); // paused from 2 s to 10 s
  assert.equal(w.update(0, 13000), false);
  assert.equal(w.update(0, 14000), true);
});

/* ------------------------------------------------------------------ */
console.log("Another lab's examples never reach this lab's AI");
// A fake database that (wrongly) returns rows from two labs and a test case.
const fakeDb = (rowsFor) => ({
  from(table) {
    const q = {
      calls: [],
      select() { return q; },
      eq(col, val) { q.calls.push([col, val]); return q; },
      in() { return q; },
      is() { return q; },
      gte() { return q; },
      order() { return q; },
      limit() { return q; },
      single() { return Promise.resolve({ data: { id: "lab-a", glossary: [] }, error: null }); },
      then(ok, bad) { return Promise.resolve({ data: rowsFor(table, q.calls), error: null }).then(ok, bad); },
    };
    return q;
  },
});
const leaky = (table) =>
  table === "lab_examples"
    ? [
        { lab_id: "lab-a", case_id: "a1", specimen_type: null, site: null, sections: { diagnosis: "A" }, created_at: "2026-12-01", cases: { is_test: false } },
        { lab_id: "lab-b", case_id: "b1", specimen_type: null, site: null, sections: { diagnosis: "B" }, created_at: "2026-12-02", cases: { is_test: false } },
        { lab_id: "lab-a", case_id: "t1", specimen_type: null, site: null, sections: { diagnosis: "T" }, created_at: "2026-12-03", cases: { is_test: true } },
      ]
    : table === "lab_edits"
      ? [
          ...[1, 2].map(() => ({ lab_id: "lab-a", case_id: "a1", changes: [{ from: "but", to: "bit" }], cases: { is_test: false } })),
          ...[1, 2, 3].map(() => ({ lab_id: "lab-b", case_id: "b1", changes: [{ from: "lab b", to: "secret" }], cases: { is_test: false } })),
          ...[1, 2].map(() => ({ lab_id: "lab-a", case_id: "t1", changes: [{ from: "test", to: "only" }], cases: { is_test: true } })),
        ]
      : [];
await testAsync("loadLabContext keeps only this lab's real cases, even if the database returned more", async () => {
  const ctx = await loadLabContext(fakeDb(leaky), "lab-a");
  assert.deepEqual(ctx.examples.map((e) => e.case_id), ["a1"]);
  assert.deepEqual(ctx.editRules.map((r) => `${r.from}→${r.to}`), ["but→bit"]);
  const prompt = formatExamples(histopathology, pickExamples(ctx.examples, { specimen_type: null, site: null }), []);
  assert.doesNotMatch(prompt, /Diagnosis: [BT]\b/);
});
await testAsync("and it asks the database for this lab's rows only", async () => {
  const asked = [];
  await loadLabContext(fakeDb((table, calls) => (asked.push([table, calls]), [])), "lab-a");
  for (const t of ["lab_examples", "lab_edits"]) {
    const calls = asked.filter(([n]) => n === t).flatMap(([, c]) => c);
    assert.ok(calls.some(([c, v]) => c === "lab_id" && v === "lab-a"), `${t} filtered by lab`);
    assert.ok(calls.some(([c, v]) => c === "cases.is_test" && v === false), `${t} leaves out test cases`);
  }
});

/* ------------------------------------------------------------------ */
console.log("Report email");
const texts = {
  diagnosis: "Epidermal inclusion cyst, right third toe.",
  microscopy: "Cyst lined by stratified squamous epithelium.\nNo atypia.",
  clinical_details: "Swelling, 2 months.",
  macroscopy: "Received a nodule <1 cm> & cut.",
  nature_of_specimen: "Excision biopsy, right third toe.",
};
const parts = reportSections(histopathology, texts);
test("subject: biopsy number; '[TEST] ' for test cases; ' (Corrected)' for corrected reports", () => {
  assert.equal(reportSubject("B997/26"), "B997/26");
  assert.equal(reportSubject(" B997/26 ", { isTest: true }), "[TEST] B997/26");
  assert.equal(reportSubject("B997/26", { corrected: true }), "B997/26 (Corrected)");
  assert.equal(reportSubject("B997/26", { isTest: true, corrected: true }), "[TEST] B997/26 (Corrected)");
});
test("sections in report order with their headings; empty sections left out", () => {
  assert.deepEqual(parts.map((p) => p.label), ["Clinical details", "Nature of specimen", "Macroscopy", "Microscopy", "Diagnosis"]);
  assert.deepEqual(reportSections(histopathology, { diagnosis: "X.", microscopy: "  " }).map((p) => p.key), ["diagnosis"]);
  const e = buildReportEmail({ labName: "DAD Lab", biopsyNo: "B997/26", sections: parts });
  const order = ["Clinical details", "Nature of specimen", "Macroscopy", "Microscopy", "Diagnosis"].map((l) => e.html.indexOf(`<strong>${l}</strong>`));
  assert.ok(order.every((i, n) => i > 0 && (n === 0 || i > order[n - 1])), "HTML in order");
  const textOrder = ["Clinical details", "Nature of specimen", "Macroscopy", "Microscopy", "Diagnosis"].map((l) => e.text.indexOf(`\n${l}\n`));
  assert.ok(textOrder.every((i, n) => i > 0 && (n === 0 || i > textOrder[n - 1])), "text in order");
});
test("HTML: lab name, 'Histopathology Report', biopsy number, Diagnosis in bold, text escaped, line breaks kept", () => {
  const e = buildReportEmail({ labName: "DAD Lab", biopsyNo: "B997/26", sections: parts });
  assert.match(e.html, /DAD Lab/);
  assert.match(e.html, /Histopathology Report/);
  assert.match(e.html, /<strong>Biopsy number:<\/strong> B997\/26/);
  assert.match(e.html, /<strong>Diagnosis<\/strong><br><strong>Epidermal inclusion cyst, right third toe\.<\/strong>/);
  assert.doesNotMatch(e.html, /<strong>Cyst lined/, "only the diagnosis text is bold");
  assert.match(e.html, /Received a nodule &lt;1 cm&gt; &amp; cut\./);
  assert.match(e.html, /epithelium\.<br>No atypia\./);
  assert.match(e.text, /^DAD Lab\nHistopathology Report\nBiopsy number: B997\/26\n/);
  assert.match(e.text, /Diagnosis\nEpidermal inclusion cyst, right third toe\./);
  // Clean: one small logo in the footer, after the report; no branding in the text version.
  const imgs = e.html.match(/<img [^>]*>/g) ?? [];
  assert.equal(imgs.length, 1, "one image");
  assert.match(imgs[0], /src="https:\/\/getopendesk\.com\/brand\/opendesk-logo-917x200\.png"/);
  assert.match(imgs[0], /width="180"/);
  assert.match(imgs[0], /alt="OpenDesk"/);
  assert.ok(e.html.indexOf(imgs[0]) > e.html.indexOf("Epidermal inclusion cyst"), "in the footer, after the diagnosis");
  assert.doesNotMatch(e.text, /OpenDesk/i, "no branding in the text version");
});
test("test and corrected reports say so in the body too", () => {
  const e = buildReportEmail({ labName: "L", biopsyNo: "B1/26", sections: parts, isTest: true, corrected: true });
  assert.match(e.text, /TEST REPORT — not for clinical use\./);
  assert.match(e.html, /Corrected report: this replaces the report sent earlier/);
  assert.equal(e.subject, "[TEST] B1/26 (Corrected)");
});
test("Copy report: headings and bold diagnosis as HTML, plain-text fallback", () => {
  assert.match(reportSectionsHtml(parts), /^<p[^>]*><strong>Clinical details<\/strong><br>Swelling, 2 months\.<\/p>/);
  assert.match(reportSectionsHtml(parts), /<strong>Epidermal inclusion cyst/);
  assert.equal(reportSectionsText(parts).split("\n\n")[0], "Clinical details\nSwelling, 2 months.");
});
test("idempotency key: same case and email → same key; any change → a new key", () => {
  const e = buildReportEmail({ labName: "L", biopsyNo: "B1/26", sections: parts });
  assert.equal(sendIdempotencyKey("c1", e), sendIdempotencyKey("c1", { ...e }));
  assert.notEqual(sendIdempotencyKey("c1", e), sendIdempotencyKey("c2", e));
  assert.notEqual(sendIdempotencyKey("c1", e), sendIdempotencyKey("c1", buildReportEmail({ labName: "L", biopsyNo: "B1/26", sections: parts, corrected: true })));
  assert.ok(sendIdempotencyKey("c1", e).length <= 256, "within Resend's limit");
});

// The send service against a fake database and a fake mailer.
function fakeSendDb(state) {
  const rows = {
    cases: () => [state.case],
    labs: () => [state.lab],
    lab_members: () => [{ role: state.role }],
    case_sections: () => Object.entries(state.texts).map(([k, t], i) => ({ id: `s${i}`, section_key: k, text: t })),
    section_history: () => [],
    email_log: () => state.log,
  };
  return {
    rpcCalls: [],
    from(table) {
      const filters = [];
      const q = {
        select: () => q,
        eq: (c, v) => (filters.push([c, v]), q),
        in: () => q,
        order: () => q,
        limit: () => q,
        result() {
          return rows[table]().filter((r) => filters.every(([c, v]) => !(c in r) || r[c] === v || table !== "email_log"));
        },
        maybeSingle: () => Promise.resolve({ data: q.result()[0] ?? null, error: null }),
        single: () => Promise.resolve({ data: q.result()[0] ?? null, error: null }),
        then: (ok, bad) => Promise.resolve({ data: q.result(), error: null }).then(ok, bad),
      };
      return q;
    },
    rpc(name, args) {
      this.rpcCalls.push(name);
      if (name === "report_blockers") return Promise.resolve({ data: state.blocker ?? null, error: null });
      if (name === "finish_report_send") {
        if (state.log.some((l) => l.idempotency_key === args.p_idempotency_key)) return Promise.resolve({ data: null, error: { code: "23505" } });
        state.log.push({ idempotency_key: args.p_idempotency_key, sent_at: "2026-12-06T10:00:00Z", sent_to: args.p_sent_to, subject: args.p_subject, corrected: args.p_corrected, is_test: !!state.case.is_test });
        state.case.status = "sent";
        state.case.edited_after_sending = false;
        state.finishArgs = args;
        return Promise.resolve({ data: "2026-12-06T10:00:00Z", error: null });
      }
      return Promise.resolve({ data: null, error: { code: "PGRST202" } });
    },
  };
}
const sendState = (over = {}) => ({
  case: { id: "c1", lab_id: "lab-a", biopsy_no: "B997/26", status: "to_review", edited_after_sending: false, is_test: false, report_type: "histopathology" },
  lab: { name: "DAD Lab", report_email: "reports@lab.example" },
  role: "doctor",
  texts,
  log: [],
  ...over,
});
const fakeMailer = (behaviour = "ok") => {
  const sent = [];
  const mailer = async (email, key) => {
    sent.push({ email, key });
    return behaviour === "ok" ? { id: `msg-${sent.length}` } : { error: { message: "Resend is down", statusCode: 500 } };
  };
  return { sent, mailer };
};
const send = (state, mailer, extra = {}) =>
  sendReport({ supabase: fakeSendDb(state), caseId: "c1", userId: "u1", mailer, from: "reports@opendesk.example", ...extra });

await testAsync("sends once from REPORT_FROM_EMAIL to the lab's report email, then records it", async () => {
  const st = sendState();
  const m = fakeMailer();
  const r = await send(st, m.mailer);
  assert.equal(m.sent.length, 1);
  assert.equal(m.sent[0].email.from, "reports@opendesk.example");
  assert.equal(m.sent[0].email.to, "reports@lab.example");
  assert.equal(m.sent[0].email.subject, "B997/26");
  assert.equal(st.finishArgs.p_idempotency_key, m.sent[0].key);
  assert.doesNotMatch(JSON.stringify(st.finishArgs.p_sections), /B997\/26/, "the learning copy has no biopsy number");
  assert.equal(r.already_sent, false);
  assert.equal(st.case.status, "sent");
});
await testAsync("no double send: a second tap (same report) sends nothing", async () => {
  const st = sendState();
  const m = fakeMailer();
  await send(st, m.mailer);
  st.case.status = "to_review"; // as if the second tap raced past the first one's status change
  const again = await send(st, m.mailer);
  assert.equal(m.sent.length, 1, "Resend called once");
  assert.equal(again.already_sent, true);
  assert.equal(st.log.length, 1, "one email_log row");
});
await testAsync("a sent report can't be sent again unless edited; a corrected one needs confirming", async () => {
  const st = sendState();
  const m = fakeMailer();
  await send(st, m.mailer);
  await assert.rejects(send(st, m.mailer), /already been sent/);
  st.case.edited_after_sending = true;
  st.texts = { ...texts, diagnosis: "Epidermal inclusion cyst, left third toe." };
  await assert.rejects(send(st, m.mailer), /Confirm/);
  const r = await send(st, m.mailer, { confirmCorrected: true });
  assert.equal(r.corrected, true);
  assert.equal(m.sent.at(-1).email.subject, "B997/26 (Corrected)");
  assert.equal(m.sent.length, 2);
});
await testAsync("test case: '[TEST] ' subject", async () => {
  const m = fakeMailer();
  const r = await send(sendState({ case: { ...sendState().case, is_test: true } }), m.mailer);
  assert.equal(m.sent[0].email.subject, "[TEST] B997/26");
  assert.equal(r.is_test, true);
});
await testAsync("Resend fails: error, nothing recorded or marked sent; Retry then works with the same key", async () => {
  const st = sendState();
  const bad = fakeMailer("fail");
  await assert.rejects(send(st, bad.mailer), (e) => e.status === 502 && /wasn't sent/.test(e.message) && /Nothing was marked as sent/.test(e.message));
  assert.equal(st.log.length, 0);
  assert.equal(st.case.status, "to_review");
  const good = fakeMailer();
  await send(st, good.mailer);
  assert.equal(good.sent[0].key, bad.sent[0].key, "retry uses the same idempotency key");
});
await testAsync("refuses: no report email set; not ready; staff", async () => {
  const m = fakeMailer();
  await assert.rejects(send(sendState({ lab: { name: "L", report_email: " " } }), m.mailer), /report email isn't set/);
  await assert.rejects(send(sendState({ blocker: "Some sections need review." }), m.mailer), /need review/);
  await assert.rejects(send(sendState({ role: "staff" }), m.mailer), /Only a doctor/);
  assert.equal(m.sent.length, 0);
});

/* ------------------------------------------------------------------ */
console.log("Website: Book a demo");
const demo = { name: "Asha Nair", lab: "Made-up Lab", city: "Trivandrum", phone: "+91 98765 43210", email: "asha@lab.example", cases: "300–600", started: 1000 };
test("a complete request passes; every field is required and checked", () => {
  const r = checkDemoRequest(demo, 10_000);
  assert.equal(r.ok, true);
  assert.equal(checkDemoRequest({ ...demo, city: " " }, 10_000).error, "Please fill in every field.");
  assert.match(checkDemoRequest({ ...demo, email: "nope" }, 10_000).error, /email/);
  assert.match(checkDemoRequest({ ...demo, phone: "abc" }, 10_000).error, /phone/);
  assert.match(checkDemoRequest({ ...demo, cases: "a million" }, 10_000).error, /cases/);
});
test("spam guard: the hidden field filled in, or sent too fast → treated as spam (nothing is sent)", () => {
  assert.equal(checkDemoRequest({ ...demo, website: "http://spam.example" }, 10_000).spam, true);
  assert.equal(checkDemoRequest({ ...demo, started: 9_000 }, 10_000).spam, true, "under 3 seconds");
});
test("rate limit: 5 an hour per address, then refused; other addresses unaffected; resets after the hour", () => {
  const rl = new RateLimiter(5, 3_600_000);
  for (let i = 0; i < 5; i++) assert.equal(rl.allow("1.1.1.1", i), true);
  assert.equal(rl.allow("1.1.1.1", 10), false);
  assert.equal(rl.allow("2.2.2.2", 10), true);
  assert.equal(rl.allow("1.1.1.1", 3_600_010), true);
});
test("the email to the team: subject with lab and city, every field, HTML escaped, line breaks removed", () => {
  const r = checkDemoRequest({ ...demo, lab: "<b>Lab</b>\nBcc: x@y.z" }, 10_000);
  const e = demoRequestEmail(r.request);
  assert.equal(e.subject, "Demo request: <b>Lab</b> Bcc: x@y.z, Trivandrum");
  assert.doesNotMatch(e.subject, /\n/);
  assert.match(e.html, /&lt;b&gt;Lab&lt;\/b&gt;/);
  for (const v of ["Asha Nair", "Trivandrum", "+91 98765 43210", "asha@lab.example", "300–600"]) assert.match(e.text, new RegExp(v.replace(/[+]/g, "\\+")));
  assert.equal(DEMO_REQUEST_TO, "advaithsudhir@gmail.com");
});

/* ------------------------------------------------------------------ */
console.log("Inviting people");
// A fake service-role client: auth.admin.generateLink and lab_members.
function fakeAdmin({ existingEmails = [], members = [], linkFails = false } = {}) {
  const calls = { links: [], writes: [] };
  const users = new Map(existingEmails.map((e, i) => [e, `u-existing-${i}`]));
  const table = (name) => {
    const filters = {};
    const q = {
      select: () => q,
      eq: (c, v) => ((filters[c] = v), q),
      maybeSingle: async () => ({ data: members.find((m) => Object.entries(filters).every(([c, v]) => m[c] === v)) ?? null, error: null }),
      insert: async (row) => (calls.writes.push({ op: "insert", table: name, row }), members.push(row), { error: null }),
      update: (row) => ({ eq: () => ({ eq: async () => (calls.writes.push({ op: "update", table: name, row }), { error: null }) }) }),
    };
    return q;
  };
  return {
    calls,
    from: table,
    auth: {
      admin: {
        async generateLink({ type, email, options }) {
          calls.links.push({ type, email, redirectTo: options?.redirectTo });
          if (linkFails) return { data: {}, error: { status: 500, message: "boom" } };
          if (type === "invite" && users.has(email)) return { data: {}, error: { status: 422, message: "A user with this email address has already been registered" } };
          if (!users.has(email)) users.set(email, `u-${users.size + 1}`);
          return { data: { user: { id: users.get(email) }, properties: { hashed_token: `hash-${type}-${email}` } }, error: null };
        },
      },
    },
  };
}
const fakeMail = (ok = true) => {
  const sent = [];
  return { sent, mailer: async (m) => (sent.push(m), ok ? { ok: true } : { ok: false, error: "Resend down" }) };
};
const invite = (admin, mail, over = {}) =>
  inviteToLab({ admin, mailer: mail.mailer, site: "https://getopendesk.com", labId: "lab-a", labName: "DAD Lab", email: "New.Doc@Example.com ", role: "doctor", invitedBy: "admin-1", invitedByName: "Dr Admin", ...over });

await testAsync("a new address: Supabase invite link, membership with invite date, branded email to /accept-invite", async () => {
  const admin = fakeAdmin();
  const mail = fakeMail();
  const r = await invite(admin, mail);
  assert.equal(r.ok, true);
  assert.equal(r.existingAccount, false);
  assert.deepEqual(admin.calls.links.map((l) => l.type), ["invite"]);
  assert.equal(admin.calls.links[0].email, "new.doc@example.com", "email normalised");
  const w = admin.calls.writes[0];
  assert.equal(w.op, "insert");
  assert.deepEqual({ lab: w.row.lab_id, role: w.row.role, by: w.row.invited_by }, { lab: "lab-a", role: "doctor", by: "admin-1" });
  assert.ok(w.row.invited_at);
  const m = mail.sent[0];
  assert.equal(m.to, "new.doc@example.com");
  assert.equal(m.subject, "Join DAD Lab on OpenDesk");
  const link = new URL(m.text.match(/https:\/\/\S+/)[0]);
  assert.equal(link.pathname, "/accept-invite");
  assert.deepEqual([link.searchParams.get("t"), link.searchParams.get("lab"), link.searchParams.get("th")], ["invite", "DAD Lab", "hash-invite-new.doc@example.com"]);
  assert.match(m.text, /Dr Admin has invited you/);
  assert.match(m.text, /ask your lab admin to resend/i);
});
await testAsync("an existing account (e.g. another lab): a sign-in link instead, still added to this lab", async () => {
  const admin = fakeAdmin({ existingEmails: ["new.doc@example.com"] });
  const mail = fakeMail();
  const r = await invite(admin, mail);
  assert.equal(r.ok, true);
  assert.equal(r.existingAccount, true);
  assert.deepEqual(admin.calls.links.map((l) => l.type), ["invite", "magiclink"]);
  assert.match(mail.sent[0].text, /t=magiclink/);
  assert.equal(admin.calls.writes[0].op, "insert");
});
await testAsync("resending to someone who hasn't joined refreshes the date; an accepted member keeps their role", async () => {
  const pending = fakeAdmin({ existingEmails: ["new.doc@example.com"], members: [{ lab_id: "lab-a", user_id: "u-existing-0", accepted_at: null, deactivated_at: null }] });
  await invite(pending, fakeMail(), { role: "staff" });
  assert.deepEqual(pending.calls.writes[0].row.role, "staff");
  const accepted = fakeAdmin({ existingEmails: ["new.doc@example.com"], members: [{ lab_id: "lab-a", user_id: "u-existing-0", accepted_at: "2026-12-01", deactivated_at: null }] });
  await invite(accepted, fakeMail(), { role: "staff" });
  assert.equal(accepted.calls.writes[0].row.role, undefined, "role not changed");
});
await testAsync("refused: a bad address, a deactivated member; and a failed email is reported", async () => {
  const a1 = fakeAdmin();
  const r1 = await invite(a1, fakeMail(), { email: "not-an-email" });
  assert.equal(r1.ok, false);
  assert.equal(a1.calls.links.length, 0);
  const a2 = fakeAdmin({ existingEmails: ["new.doc@example.com"], members: [{ lab_id: "lab-a", user_id: "u-existing-0", accepted_at: "x", deactivated_at: "2026-12-01" }] });
  const m2 = fakeMail();
  const r2 = await invite(a2, m2);
  assert.match(r2.error, /deactivated/);
  assert.equal(m2.sent.length, 0);
  const r3 = await invite(fakeAdmin(), fakeMail(false));
  assert.match(r3.error, /couldn't be sent/);
});
test("the invite email escapes the lab name", () => {
  const m = inviteEmail({ to: "a@b.c", labName: "<b>Lab</b>", link: "https://getopendesk.com/accept-invite?th=x", role: "admin" });
  assert.match(m.html, /&lt;b&gt;Lab&lt;\/b&gt;/);
  assert.doesNotMatch(m.html, /<b>Lab<\/b>/);
  assert.match(m.text, /as an admin/);
  assert.match(m.html, /<img src="https:\/\/getopendesk\.com\/brand\/opendesk-logo-917x200\.png" width="180"[^>]*alt="OpenDesk"/, "the PNG logo at 180 px");
});

/* ------------------------------------------------------------------ */
console.log("Internal console: new lab wizard");
test("biopsy pattern from 3 samples: fixed letters kept, digit counts as ranges, separators kept", () => {
  assert.deepEqual(suggestBiopsyPattern(["B997/26", "B1003/26", "b 12/27"]), { pattern: "^B\\d{2,4}/\\d{2}$" });
  assert.deepEqual(suggestBiopsyPattern(["HP-2026-0012", "HP-2026-1450"]), { pattern: "^HP-\\d{4}-\\d{4}$" });
  assert.deepEqual(suggestBiopsyPattern(["AB12/26", "C7/26"]), { pattern: "^[A-Z]{1,2}\\d{1,2}/\\d{2}$" });
  assert.match(suggestBiopsyPattern(["B997/26", "997-B"]).error, /don't share one shape/);
  assert.match(suggestBiopsyPattern(["B997/26"]).error, /at least two/);
});
test("the suggested pattern matches its own samples and not other shapes; bad patterns are caught", () => {
  const { pattern } = suggestBiopsyPattern(["B997/26", "B1003/26", "B12/27"]);
  assert.deepEqual(testPattern(pattern, ["B997/26", "b 1003 / 26", "B12345/26", "C997/26"]).matches.map((m) => m.ok), [true, true, false, false]);
  assert.equal(testPattern("^B(\\d+$", []).valid, false);
});
const wizard = (over = {}) => ({
  name: " Made-up Diagnostics ", city: "Thrissur", report_header: "", report_email: " Reports@Made-up.test ", biopsy_pattern: "^B\\d{3}/\\d{2}$",
  heading_words: { macroscopy: "Gross Notes, gross notes,  ", bogus: "x" }, glossary: ["tumour", " ", "tumour", "oedema"],
  templates: [{ name: "Routine appendix", section_key: "macroscopy", trigger_phrases: [" routine appendix ", ""], body: "Appendix [length] cm." }],
  test_biopsy_numbers: "b 998/26, B999/26\nB999/26", status: "trial", plan: "Starter", case_limit: "600", trial_ends_at: "2027-01-31",
  invites: [{ email: "Head@Made-up.test", role: "admin" }, { email: "", role: "doctor" }], demo_request_id: null, ...over,
});
test("wizard: tidied payload (trimmed, lower-cased email, unique words and numbers, no unknown sections)", () => {
  const r = checkWizard(wizard());
  assert.equal(r.ok, true);
  assert.equal(r.payload.name, "Made-up Diagnostics");
  assert.equal(r.payload.report_email, "reports@made-up.test");
  assert.deepEqual(r.payload.heading_words, { macroscopy: ["gross notes"] });
  assert.deepEqual(r.payload.glossary, ["tumour", "oedema"]);
  assert.deepEqual(r.payload.test_biopsy_numbers, ["B998/26", "B999/26"]);
  assert.deepEqual(r.payload.templates[0].trigger_phrases, ["routine appendix"]);
  assert.equal(r.payload.case_limit, 600);
  assert.deepEqual(r.invites, [{ email: "head@made-up.test", role: "admin" }]);
});
test("wizard: refuses missing name/email, a bad pattern, a trial with no end date, duplicate invites, and no admin", () => {
  const e = checkWizard(wizard({ name: "", report_email: "nope", biopsy_pattern: "^B(", trial_ends_at: "", invites: [{ email: "a@b.test", role: "doctor" }, { email: "A@b.test", role: "staff" }] })).errors;
  for (const k of ["name", "report_email", "biopsy_pattern", "trial_ends_at", "invite_1", "invites"]) assert.ok(e[k], k);
  assert.ok(checkWizard(wizard({ templates: [{ name: "", section_key: "macroscopy", trigger_phrases: [], body: "x" }] })).errors.templates);
  assert.ok(checkWizard(wizard({ case_limit: "lots" })).errors.case_limit);
});
test("the starter glossary is the same as histo-ai-prompts.md's", () => {
  const md = readFileSync(fileURLToPath(new URL("../histo-ai-prompts.md", import.meta.url)), "utf8");
  const block = md.slice(md.search(/^#+ .*Starter glossary.*$/im)).match(/```[^\n]*\n([\s\S]*?)```/)[1];
  assert.deepEqual(STARTER_GLOSSARY, [...new Set(block.split(/\r?\n/).map((t) => t.trim()).filter(Boolean))]);
  assert.ok(STARTER_TEMPLATES.every((t) => histopathology.sections.some((s) => s.key === t.section_key)));
});

console.log("Internal console: costs");
test("cost per lab: Claude at list price, speech per hour, per case; unknown models flagged", () => {
  const rows = [
    { lab_id: "a", step: "cleaner", model: "claude-sonnet-5-5", calls: 2, input_tokens: 1_000_000, output_tokens: 100_000, cache_read_tokens: 0, cache_write_tokens: 0, audio_seconds: 0 },
    { lab_id: "a", step: "transcription", model: "assemblyai:assemblyai-stt-3-7:medical-v1", calls: 1, input_tokens: 0, output_tokens: 0, cache_read_tokens: 0, cache_write_tokens: 0, audio_seconds: 3600 },
    { lab_id: "b", step: "checker", model: "some-other-model", calls: 1, input_tokens: 10, output_tokens: 10, cache_read_tokens: 0, cache_write_tokens: 0, audio_seconds: 0 },
  ];
  const c = costsByLab(rows);
  assert.equal(c.get("a").aiInr.toFixed(2), (3 * USD_INR).toFixed(2), "$2 input + $1 output");
  assert.equal(c.get("a").speechInr.toFixed(2), (SPEECH_PRICES_PER_HOUR.assemblyai * USD_INR).toFixed(2));
  assert.equal(c.get("a").unpriced, false);
  assert.equal(c.get("b").unpriced, true);
  assert.equal(costPerCase(100, 0), null);
  assert.equal(costPerCase(100, 4), 25);
});

console.log("Paused labs and the report header");
await testAsync("a paused lab can't send; nothing is emailed", async () => {
  const m = fakeMailer();
  await assert.rejects(send(sendState({ lab: { name: "DAD Lab", report_email: "reports@lab.example", status: "paused" } }), m.mailer), /paused/);
  assert.equal(m.sent.length, 0);
});
await testAsync("the emailed report uses the lab's report header when set", async () => {
  const m = fakeMailer();
  await send(sendState({ lab: { name: "DAD Lab", report_email: "reports@lab.example", report_header: "DAD Diagnostics, Department of Pathology" } }), m.mailer);
  assert.match(m.sent[0].email.text, /^DAD Diagnostics, Department of Pathology\n/);
});

/* ------------------------------------------------------------------ */
console.log("Quality review: de-identification (made-up text)");
test("removes biopsy numbers (typed and spoken), ages, dates, names, phones, emails and IDs", () => {
  const t = deidentifyText(
    "Biopsy number B 997 / 26. Mrs Lakshmi Devi, 45 years old female, 45/F, aged 45. Seen on 12/03/2026 and 12th March 2026. " +
      "UHID 2026-55512, call +91 98765 43210 or a.b@example.test. b nine nine seven slash twenty six. Patient name is ravi kumar, came in.",
    ["B997/26"]
  );
  for (const bad of ["997", "Lakshmi", "Devi", "45", "12/03/2026", "March 2026", "55512", "98765", "a.b@example", "ravi", "kumar", "nine nine seven"]) {
    assert.ok(!t.includes(bad), `still contains ${bad}: ${t}`);
  }
  for (const tag of ["[BIOPSY]", "[NAME]", "[AGE]", "[DATE]", "[ID]", "[PHONE]", "[EMAIL]"]) assert.ok(t.includes(tag), tag);
});
test("keeps what isn't identifying: measurements, durations, counts", () => {
  const keep = "Received 1.2 × 0.8 × 0.6 cm nodule, 2/3 cores, swelling for 2 years, 10-12 lymph nodes, weighing 45 g.";
  assert.equal(deidentifyText(keep, ["B997/26"]), keep);
});
test("de-identifies every string in an export the same way; leftovers are found", () => {
  const out = deidentifyDeep({ a: "B997/26 draft", b: ["Dr Anand Rao said", { c: "B 997/26" }], n: 3 }, ["B997/26"]);
  assert.deepEqual(out, { a: "[BIOPSY] draft", b: ["[NAME] said", { c: "[BIOPSY]" }], n: 3 });
  assert.deepEqual(leftoverIdentifiers("Seen by Dr Mehta, ref 99821, B997/26", ["B997/26"]).length, 3);
});

console.log("Quality review: classifying edits (made-up cases)");
const sec = (section_key, heard, draft, final, extra = {}) => ({
  section_key,
  text: final,
  raw_transcript: heard,
  check_issues: [],
  suggestions: [],
  history: [{ seq: 1, source: "dictation", raw_transcript: heard, text_before: "", text_after: draft, suggestions_before: [], undone: false }],
  ...extra,
});
const madeUp = {
  id: "case-01",
  approved: true,
  unplaced: [{ text: "small cystic space", resolution: "moved", moved_to: "macroscopy", likely_section: "macroscopy" }],
  sections: [
    sec("clinical_details", "pain left toe two months", "Pain left toe, 2 months.", "Pain left toe, 2 months."),
    sec("nature_of_specimen", "excision biopsy toe", "Excision biopsy, toe", "Excision biopsy, toe."),
    sec("macroscopy", "grey white foam area measuring two by one centimetre", "Grey-white foam area measuring 2 × 1 cm.", "Grey-white firm area measuring 2 × 1.5 cm, small cystic space."),
    sec("microscopy", "sections show no atypia", "Sections show atypia. Granulomas are seen.", "Sections show no atypia."),
    sec("diagnosis", "epidermal cyst right toe", "Epidermal cyst, right toe.", "Epidermal inclusion cyst, left toe. Clinical correlation advised."),
  ],
};
const { sections: secs, edits } = analyseCase(madeUp);
const find = (cat, pred = () => true) => edits.find((e) => e.category === cat && pred(e));
test("unchanged, punctuation-only and edited sections; typed sections are left out", () => {
  assert.deepEqual(secs.map((s) => s.status), ["unchanged", "format only", "edited", "edited", "edited"]);
  const typed = analyseCase({ ...madeUp, sections: [{ ...madeUp.sections[0], history: [] }] }).sections[0];
  assert.equal(typed.status, "typed");
});
test("a misheard word (it was in the transcript) → speech-to-text", () => {
  const e = find("mishearing");
  assert.ok(e, JSON.stringify(edits));
  assert.deepEqual([e.from.toLowerCase(), e.to.toLowerCase(), e.stage], ["foam", "firm", "speech-to-text"]);
});
test("a changed number is serious; text from Not placed is a Segmenter problem", () => {
  const n = find("number/unit change");
  assert.ok(n && n.serious && /1\.5/.test(n.to));
  const w = find("wrong section");
  assert.ok(w && w.stage === "Segmenter" && /cystic/.test(w.to));
});
test("a lost 'no' and a changed side are serious; text the doctor didn't say is invented (Cleaner)", () => {
  assert.ok(find("negation/laterality change", (e) => /no/.test(e.to) && e.serious && e.stage === "Cleaner"));
  assert.ok(find("negation/laterality change", (e) => /left/.test(e.to) && e.serious));
  const inv = find("extra/invented text");
  assert.ok(inv && /Granulomas/.test(inv.from) && inv.stage === "Cleaner" && inv.serious);
});
test("the doctor's own additions are lab style, not errors", () => {
  const add = find("doctor added", (e) => /correlation/i.test(e.to));
  assert.ok(add && !add.serious && add.stage === "doctor (style)");
});
test("text moved between sections is 'wrong section'", () => {
  const moved = analyseCase({
    id: "case-02",
    approved: true,
    unplaced: [],
    sections: [
      sec("macroscopy", "received in formalin sections show cyst wall", "Received in formalin. Sections show cyst wall.", "Received in formalin."),
      sec("microscopy", "", "", "Sections show cyst wall."),
    ],
  }).edits;
  assert.ok(moved.some((e) => e.category === "wrong section" && e.section === "macroscopy → microscopy"), JSON.stringify(moved));
});
test("lab summary: accuracy, words per case, serious first, recurring problems", () => {
  const r = analyseLab({ lab: "Made-up Lab", cases: [madeUp, { ...madeUp, id: "case-03" }], feedback: [{ kind: "term", heard_text: "a", suggested_text: "b", final_text: "b", accepted: true }] });
  assert.equal(r.cases, 2);
  assert.equal(r.sectionsDictated, 10);
  assert.equal(Math.round(r.unchangedPct), 20);
  assert.ok(r.wordsPerCase > 0);
  assert.ok(r.serious.length >= 4);
  assert.equal(r.recurring[0].cases.size, 2, "the same problem in both cases ranks first");
  assert.deepEqual(r.feedbackByKind, { term: { accepted: 1, kept: 0 } });
});

test("edits made by accepting an OpenDesk suggestion are labelled as such", () => {
  const c = {
    id: "case-04", approved: true, unplaced: [],
    sections: [{
      section_key: "macroscopy", text: "Grey-white firm area.", raw_transcript: "grey white foam area", check_issues: [], suggestions: [],
      history: [
        { seq: 1, source: "dictation", raw_transcript: "grey white foam area", text_before: "", text_after: "Grey-white foam area.", suggestions_before: [], undone: false },
        { seq: 2, source: "suggestion", raw_transcript: null, text_before: "Grey-white foam area.", text_after: "Grey-white firm area.", suggestions_before: [{ kind: "possible_mishearing" }], undone: false },
      ],
    }],
  };
  const e = analyseCase(c).edits[0];
  assert.equal(e.category, "mishearing");
  assert.match(e.note, /fixed with an OpenDesk suggestion/);
});

/* ------------------------------------------------------------------ */
console.log("App navigation");
test("the Cases list's address keeps its filter and search (so Back, refresh and bookmarks keep them)", () => {
  assert.equal(listUrlFor("all", ""), "/app");
  assert.equal(listUrlFor("to_review", ""), "/app?filter=to_review");
  assert.equal(listUrlFor("sent", " B99 "), "/app?filter=sent&q=B99");
});
test("unsaved-changes guard: only links that leave the page ask", () => {
  const here = { origin: "https://getopendesk.com", pathname: "/app/cases/c1", search: "" };
  assert.equal(leavesPage("/app", here), true);
  assert.equal(leavesPage("/app/settings", here), true);
  assert.equal(leavesPage("https://example.com/x", here), true);
  assert.equal(leavesPage("/app/cases/c1", here), false, "same page");
  assert.equal(leavesPage("/app/cases/c1#section-diagnosis", here), false, "a jump within the page");
  assert.equal(DISCARD_QUESTION, "Discard unsaved changes?");
});

test("unapproved cases are left out unless asked for, and counted separately", () => {
  const x = { lab: "Made-up Lab", feedback: [], cases: [madeUp, { ...madeUp, id: "case-09", approved: false }] };
  assert.equal(analyseLab(x).cases, 1);
  const all = analyseLab(x, { includeUnapproved: true });
  assert.deepEqual([all.cases, all.approvedCases], [2, 1]);
});

/* ------------------------------------------------------------------ */
console.log("Critical words and new mishearings");
test("isCriticalSuggestion flags meaning-changing words, not ordinary ones", () => {
  assert.equal(isCriticalSuggestion({ current_text: "sinoma", suggested_text: "carcinoma" }), true);
  assert.equal(isCriticalSuggestion({ current_text: "no atypia", suggested_text: "atypia" }), true);
  assert.equal(isCriticalSuggestion({ current_text: "foam", suggested_text: "firm" }), false);
  assert.equal(isCriticalSuggestion({ current_text: "into cassette", suggested_text: "in two cassettes" }), false);
  assert.ok(hasCriticalTerm("Margins are free") && hasCriticalTerm("benign lesion"));
});
test("new mishearings from the real-case review", () => {
  const say = (t) => findMishearings(histopathology.commonMishearings, t).map((m) => [m.current_text.toLowerCase(), m.suggested_text.toLowerCase()]);
  assert.deepEqual(say("Sinoma, left breast."), [["sinoma", "carcinoma"]]);
  assert.deepEqual(say("Prostatic GBS."), [["prostatic gbs", "prostatic chips"]]);
  assert.deepEqual(say("Wild local excision."), [["wild local excision", "wide local excision"]]);
  assert.deepEqual(say("At section shows a cyst."), [["at section shows", "cut section shows"]]);
});

console.log("Keep all as said leaves critical suggestions pending");
async function fakeKeepDb(sections) {
  let rpcArgs = null;
  const db = {
    get rpcArgs() { return rpcArgs; },
    from(table) {
      return {
        select: () => ({
          eq: () => {
            const p = Promise.resolve({ data: table === "cases" ? null : sections, error: null });
            p.maybeSingle = async () => ({ data: { id: "c1" } });
            return p;
          },
        }),
      };
    },
    rpc: async (_name, args) => ((rpcArgs = args), { data: "to_review", error: null }),
  };
  return db;
}
await testAsync("ordinary suggestions are cleared; a carcinoma suggestion stays on screen and isn't recorded as kept", async () => {
  const sections = [
    { section_key: "macroscopy", text: "Grey-white foam area, margins clear.", check_source: "", suggestions: [
      { id: "a", kind: "possible_mishearing", current_text: "foam", suggested_text: "firm" },
      { id: "m", kind: "possible_mishearing", current_text: "margins clear", suggested_text: "margins involved" },
    ] },
    { section_key: "diagnosis", text: "Sinoma, left breast.", check_source: "", suggestions: [{ id: "b", kind: "possible_mishearing", current_text: "sinoma", suggested_text: "carcinoma" }] },
  ];
  const db = await fakeKeepDb(sections);
  const r = await keepAllAsSaid(db, "c1");
  assert.equal(r.critical, 2, "margins + carcinoma left");
  assert.equal(r.kept, 1, "only the foam one kept");
  const macro = db.rpcArgs.p_sections.find((s) => s.section_key === "macroscopy");
  assert.equal(macro.suggestions.length, 1, "the margins suggestion stays pending in a cleared section");
  assert.ok(!db.rpcArgs.p_sections.some((s) => s.section_key === "diagnosis"), "a section with only a critical suggestion is left untouched");
  assert.ok(!db.rpcArgs.p_feedback.some((f) => /carcinoma|involved/.test(f.suggested_text)), "critical ones not recorded as kept");
});

test("classifier fixes: Roman numerals, retyped phrases and empty sections", () => {
  const sec = (k, h, d, f, extra = {}) => ({ section_key: k, text: f, raw_transcript: h, check_issues: [], suggestions: [], history: h === null ? [] : [{ seq: 1, source: "dictation", raw_transcript: h, text_before: "", text_after: d, suggestions_before: [], undone: false }], ...extra });
  // Roman numerals for node levels: not a serious number change.
  const roman = analyseCase({ id: "r", approved: true, unplaced: [], sections: [sec("nature_of_specimen", "a level 2 and 3 lymph node", "A, level 2 and 3 lymph node.", "A) Level ll and lll lymph node.")] });
  assert.ok(!roman.edits.some((e) => e.serious), JSON.stringify(roman.edits));
  // A retyped long phrase is wording/style, not a number change.
  const rewrite = analyseCase({ id: "w", approved: true, unplaced: [], sections: [sec("macroscopy", "grey white tissue aggregate measures 2 cm tissue processed", "Grey-white tissue aggregate measures 2 cm. Tissue processed.", "Multiple grey-white soft tissue bits, aggregate measures 2 cm, all embedded in one block.")] });
  assert.ok(!rewrite.edits.some((e) => e.serious), "a reword with the same number is not serious");
  // An untouched empty section is not counted as "typed".
  const withEmpty = analyseLab({ lab: "L", feedback: [], cases: [{ id: "e", approved: true, unplaced: [], sections: [sec("clinical_details", "swelling neck", "Swelling, neck.", "Swelling, neck."), sec("diagnosis", null, "", "")] }] }, { includeUnapproved: true });
  assert.equal(withEmpty.sectionsTyped, 0, "the empty diagnosis isn't a typed section");
  assert.equal(withEmpty.sectionsDictated, 1);
});

/* ------------------------------------------------------------------ */
console.log("Non-English script safety net");
test("findNonLatin spots Devanagari / Malayalam / Arabic / CJK, not plain English", () => {
  assert.deepEqual(findNonLatin("अरसो received"), ["अरसो"]);
  assert.ok(findNonLatin("ഗ്രേ").length && findNonLatin("مرحبا").length && findNonLatin("検体").length);
  assert.deepEqual(findNonLatin("RSO received in formalin, 2 × 1 cm."), []);
});
test("the code checks flag a non-English section for review and don't pass it silently", () => {
  const r = runReportChecks("rso received", "अरसो received in formalin.");
  assert.equal(r.ok, false);
  assert.ok(r.issues.some((i) => i.type === "SCRIPT"));
});
test("the knowledge pack offers अरसो -> RSO and spoken abbreviations, never converting automatically", () => {
  const say = (t) => findMishearings(histopathology.commonMishearings, t).map((m) => [m.current_text, m.suggested_text]);
  assert.deepEqual(say("अरसो received."), [["अरसो", "RSO"]]);
  assert.deepEqual(say("Ar so received."), [["Ar so", "RSO"]]);
  assert.deepEqual(say("Tee ay aych BSO."), [["Tee ay aych", "TAH"]]);
  assert.equal(SCRIPT_FIXES["अरसो"], "RSO");
});
test("abbreviations are in the speech keyterms (full forms too)", () => {
  const terms = packKeyterms();
  for (const a of ["RSO", "TAH", "BSO", "salpingo-oophorectomy", "modified radical mastectomy"]) assert.ok(terms.includes(a), a);
  assert.ok(ABBREVIATIONS.some((a) => a.short === "RSO" && /salpingo-oophorectomy/.test(a.full)));
});

/* ------------------------------------------------------------------ */
console.log("Speech-to-text section context and case keyterms");
test("per-section context, falling back to the report note", () => {
  assert.match(sttContextFor(histopathology, "macroscopy"), /Gross description/);
  assert.match(sttContextFor(histopathology, "microscopy"), /Microscopy/);
  assert.match(sttContextFor(histopathology, "clinical_details"), /Clinical details/);
  assert.equal(sttContextFor(histopathology, null), histopathology.sttContext);
  assert.equal(sttContextFor(histopathology, "unknown_section"), histopathology.sttContext);
});
test("distinctive words from a case's earlier sections, skipping filler", () => {
  const w = textKeyterms(["Chronic sinusitis with polyposis.", "Polypoidal tissue received."]);
  assert.ok(w.includes("sinusitis") && w.includes("polyposis") && w.includes("polypoidal"));
  assert.ok(!w.includes("with") && !w.includes("received"), "stop words left out");
});
test("case keyterms are listened for ahead of the shared pack, within the limit", () => {
  const terms = buildSttTerms({ templates: [], glossary: ["haemorrhage"] }, ["sinusitis", "polyposis"]);
  assert.ok(terms.includes("sinusitis") && terms.includes("polyposis"));
  assert.ok(terms.indexOf("sinusitis") < terms.indexOf("cassette"), "before the pack");
  assert.ok(terms.length <= MAX_TERMS);
});

/* ------------------------------------------------------------------ */
console.log("Section fit (quieter placement suggestions)");
test("gross text fits Macroscopy, not Microscopy; microscopy findings the reverse", () => {
  assert.equal(fitsSection("macroscopy", "3 grey-brown tissue fragments, aggregate measures 0.4 cm. Entire tissue is processed."), true);
  assert.equal(fitsSection("microscopy", "3 grey-brown tissue fragments, aggregate measures 0.4 cm."), false);
  assert.equal(fitsSection("microscopy", "Sections show a cyst lined by stratified squamous epithelium. No atypia."), true);
  assert.equal(fitsSection("macroscopy", "Sections show a cyst lined by squamous epithelium."), false);
});
test("nature of specimen fits short specimen phrases; ambiguous text doesn't claim a fit", () => {
  assert.equal(fitsSection("nature_of_specimen", "Excision biopsy, right third toe."), true);
  assert.equal(fitsSection("clinical_details", "Swelling, 2 months."), false);
  assert.equal(fitsSection("macroscopy", "a"), false);
  assert.equal(isGrossMicroSwap("macroscopy", "microscopy"), true);
  assert.equal(isGrossMicroSwap("macroscopy", "diagnosis"), false);
});

/* ------------------------------------------------------------------ */
console.log("Learned preferences (safety, classify, apply, suggest)");
test("safe edits (spelling, wording, formatting) may be automatic", () => {
  assert.equal(isSafePreference("multinodular goitre", "MNG"), true);
  assert.equal(isSafePreference("grey white", "grey-white"), true);
  assert.equal(isSafePreference("colour", "color"), true);
});
test("edits touching numbers, negations, sides, critical words or diagnoses are never automatic", () => {
  assert.equal(isSafePreference("level 2", "level II"), false, "digit");
  assert.equal(isSafePreference("level two", "level 2"), false, "spelled number");
  assert.equal(isSafePreference("level i", "level II"), false, "roman numeral");
  assert.equal(isSafePreference("no atypia", "atypia absent"), false, "negation");
  assert.equal(isSafePreference("left lobe", "right lobe"), false, "laterality");
  assert.equal(isSafePreference("tumour", "carcinoma"), false, "critical word");
  assert.equal(isSafePreference("growth", "adenoma"), false, "diagnosis -oma");
});
test("singular/plural of a finding noun is never automatic — flag only", () => {
  assert.equal(isSafePreference("cyst", "cysts"), false, "cyst→cysts");
  assert.equal(isSafePreference("cysts", "cyst"), false, "cysts→cyst (either direction)");
  assert.equal(isSafePreference("lobule", "lobules"), false, "lobule→lobules");
  assert.equal(isSafePreference("linear cyst", "linear cysts"), false, "plural inside a phrase");
  assert.equal(isPluralChange("cyst", "cysts"), true);
  assert.equal(isPluralChange("globules", "lobules"), false, "a real mishearing, not a plural toggle");
  assert.equal(isPluralChange("cut section", "Cut section"), false, "case-only is not a plural change");
  // A cyst→cysts rule, even if stored as auto, is never applied automatically.
  assert.deepEqual(applyLabPreferences("A simple cyst is seen.", [{ from_text: "cyst", to_text: "cysts", kind: "spelling", auto: true }]).applied, []);
  // It is still offered as a suggestion (flag, never fix).
  assert.ok(suggestPreferences("A simple cyst is seen.", [{ from_text: "cyst", to_text: "cysts", kind: "spelling", auto: false }]).some((m) => /cyst/i.test(m.current_text)));
});
test("classify names the kind of edit", () => {
  assert.equal(classifyPreference("cut section", "Cut section"), "format");
  assert.equal(classifyPreference("multinodular goitre", "MNG"), "wording");
  assert.equal(classifyPreference("goitre", "goiter"), "spelling");
});
test("candidates drop already-decided edits and compute safety", () => {
  const rules = [
    { from: "multinodular goitre", to: "MNG", count: 4 },
    { from: "level 2", to: "level II", count: 5 },
    { from: "colour", to: "color", count: 3 },
  ];
  const decided = [{ from_text: "colour", to_text: "color" }];
  const cands = candidatePreferences(rules, decided);
  assert.equal(cands.length, 2, "decided one left out");
  assert.equal(cands.find((c) => c.from_text === "multinodular goitre").auto, true);
  assert.equal(cands.find((c) => c.from_text === "level 2").auto, false, "number → suggestion only");
});
test("auto preferences are applied; unsafe ones are never applied even if flagged auto", () => {
  const prefs = [
    { from_text: "multinodular goitre", to_text: "MNG", kind: "wording", auto: true },
    { from_text: "level 2", to_text: "level II", kind: "wording", auto: true }, // wrongly flagged auto
  ];
  const r = applyLabPreferences("A multinodular goitre at level 2.", prefs);
  assert.equal(r.text, "A MNG at level 2.", "safe applied, unsafe left alone");
  assert.deepEqual(r.applied, [{ from: "multinodular goitre", to: "MNG" }]);
});
test("apply respects word boundaries and keeps surrounding text", () => {
  const prefs = [{ from_text: "firm", to_text: "hard", kind: "wording", auto: true }];
  // "confirm" must not become "conhard".
  assert.equal(applyLabPreferences("A firm, confirmed nodule.", prefs).text, "A hard, confirmed nodule.");
});
test("suggestion-only preferences surface as matches, never auto-applied", () => {
  const prefs = [{ from_text: "level 2", to_text: "level II", kind: "wording", auto: false }];
  assert.equal(applyLabPreferences("Node at level 2.", prefs).applied.length, 0);
  const m = suggestPreferences("Node at level 2.", prefs);
  assert.equal(m.length, 1);
  assert.equal(m[0].current_text, "level 2");
  assert.equal(m[0].suggested_text, "level II");
});

console.log("Tap-to-correct alternatives");
test("past fixes come first, then close vocabulary; the word itself is never offered", () => {
  const data = {
    vocabulary: ["carcinoma", "sarcoma", "cassette", "cassettes"],
    pastCorrections: [{ from: "carcinooma", to: "carcinoma" }],
  };
  const alts = wordAlternatives("carcinooma", data);
  assert.equal(alts[0], "carcinoma", "past fix first");
  assert.ok(!alts.includes("carcinooma"), "never suggests the word back");
});
test("capitalisation of the tapped word is copied onto suggestions", () => {
  const alts = wordAlternatives("Cassete", { vocabulary: ["cassette"], pastCorrections: [] });
  assert.equal(alts[0], "Cassette");
});

/* ------------------------------------------------------------------ */
console.log("eval:lab scoring (pipeline faults = heard vs fresh)");
test("status / wordsChanged compare the fresh output to the doctor's final", () => {
  assert.equal(scoreSection("m", "received a nodule", "Received a nodule.", "Received a nodule.").status, "unchanged");
  assert.equal(scoreSection("m", "received a nodule", "Received a nodule", "Received a nodule.").status, "format only");
  assert.equal(scoreSection("m", "received a nodule", "Received a nodule.", "Received a cyst.").status, "edited");
  assert.equal(scoreSection("m", "x", "a grey white nodule", "a grey-brown nodule").wordsChanged, 2);
});
test("serious = what the pipeline changed from the transcript (not the doctor's edits)", () => {
  // The doctor removing a negation the pipeline kept is NOT a pipeline fault.
  assert.equal(scoreSection("d", "no atypia seen", "No atypia seen.", "Atypia seen.").serious.length, 0);
  // The pipeline dropping / adding a negation vs what was heard IS a fault.
  assert.equal(scoreSection("d", "no atypia seen", "Atypia seen.", "Atypia seen.").serious[0]?.kind, "negation");
  assert.equal(scoreSection("m", "right breast", "Left breast.", "Left breast.").serious[0]?.kind, "laterality");
  // The pipeline changing a measurement vs what was heard IS a fault.
  assert.equal(scoreSection("m", "one point two cm", "2.1 cm", "2.1 cm").serious.some((e) => e.kind === "number"), true);
});
test("format differences aren't faults: spelled→digit and 2 vs 2.0", () => {
  // The pipeline writes digits; the Roman numerals only appear in the doctor's
  // final (not compared for faults), so heard→fresh stays clean.
  assert.equal(scoreSection("m", "four irregular fragments", "4 irregular fragments.", "Four irregular fragments.").serious.length, 0);
  assert.equal(scoreSection("n", "level two", "Level 2.", "Level ll.").serious.length, 0);
  assert.equal(scoreSection("m", "two point five by two cm", "2.5 × 2.0 cm", "2.5 x 2 cm").serious.length, 0);
});
test("the doctor adding or moving a sentence is not counted as a pipeline fault", () => {
  // Doctor ADDS a sentence (not heard, not in the fresh output): no fault.
  assert.equal(scoreSection("m", "received a nodule", "Received a nodule.", "Received a nodule. No malignancy.").serious.length, 0);
  // Pipeline INVENTS a run of words that weren't heard: a fault.
  const inv = scoreSection("m", "entire tissue submitted", "Entire tissue submitted in three labelled cassettes today.", "Entire tissue submitted.");
  assert.equal(inv.serious.some((e) => e.kind === "invented"), true);
});
test("scoreLab aggregates sections, cases, words and serious counts", () => {
  const s = scoreLab([
    { caseId: "case-01", sections: [scoreSection("m", "right breast", "Left breast.", "Left breast."), scoreSection("d", "benign", "Benign.", "Benign.")] },
    { caseId: "case-02", sections: [scoreSection("m", "a cyst", "A cyst.", "A nodule.")] },
  ]);
  assert.equal(s.cases, 2);
  assert.equal(s.sections, 3);
  assert.equal(s.serious.length, 1);
  assert.equal(s.seriousByKind.laterality, 1);
});

/* ------------------------------------------------------------------ */
console.log("Peripheral smear report type");
test("peripheral_smear has the 5 sections in order, diagnosis bold", () => {
  assert.deepEqual(sectionKeys(peripheralSmear), ["rbcs", "wbcs", "platelets", "diagnosis", "note"]);
  assert.equal(peripheralSmear.sections.find((s) => s.key === "diagnosis").bold, true);
  assert.equal(peripheralSmear.numberLabel, "P Smear No.");
  assert.equal(peripheralSmear.numberFormat, "smear");
  assert.equal(peripheralSmear.reportLayout, "two_column");
});
test("peripheral_smear is registered and findable", () => {
  assert.equal(REPORT_TYPES.peripheral_smear, peripheralSmear);
});
test("normalFill covers RBCs, WBCs, platelets and diagnosis, but not the note", () => {
  assert.deepEqual(Object.keys(peripheralSmear.normalFill).sort(), ["diagnosis", "platelets", "rbcs", "wbcs"]);
  assert.ok(!("note" in peripheralSmear.normalFill));
  assert.ok(peripheralSmear.normalFill.rbcs.includes("normocytic and normochromic"));
});
test("the note is an optional section, never filled by the pipeline", () => {
  assert.deepEqual(peripheralSmear.optionalSections, ["note"]);
});
test("per-section speech-to-text context differs by section", () => {
  assert.match(sttContextFor(peripheralSmear, "rbcs"), /red blood cell morphology/i);
  assert.match(sttContextFor(peripheralSmear, "wbcs"), /reactive or atypical/i);
  assert.equal(sttContextFor(peripheralSmear, null), peripheralSmear.sttContext);
});

console.log("smear: a misheard 'Impression' ('in') is split back to Diagnosis");
test("'Platelets are adequate in <impression>' splits the impression into Diagnosis", () => {
  const seg = segmentTranscript(
    "Platelets are adequate in microcytic hypochromic anaemia suggestive of iron deficiency.",
    peripheralSmear
  );
  const texts = seg.segments.map((s) => s.text);
  assert.ok(texts.some((t) => /^Platelets are adequate$/i.test(t.trim())), "platelets finding stands alone");
  const diag = seg.segments.find((s) => s.heading === "diagnosis");
  assert.ok(diag && /microcytic hypochromic anaemia suggestive of iron deficiency/i.test(diag.text), "impression goes to diagnosis");
  assert.ok(seg.segments.every((s) => !/\bin microcytic\b/i.test(s.text)), "the misheard 'in' is dropped");
});
test("'adequate in number' is NOT split (no impression signal, 'number' is a stop word)", () => {
  const seg = segmentTranscript("Platelets are adequate in number on smear.", peripheralSmear);
  assert.ok(seg.segments.some((s) => /adequate in number on smear/i.test(s.text)), "kept as one finding");
  assert.ok(!seg.segments.some((s) => s.heading === "diagnosis"), "nothing sent to diagnosis");
});
test("'reduced in severe cases' is NOT split (no 'suggestive of' / 'consistent with')", () => {
  const seg = segmentTranscript("Platelets are reduced in severe cases.", peripheralSmear);
  assert.ok(!seg.segments.some((s) => s.heading === "diagnosis"));
});

/* ------------------------------------------------------------------ */
console.log("Cytology report types (FNAC, fluid, Pap)");

test("all three cytology types are registered, numbered, with a bold diagnosis / impression", () => {
  for (const [rt, id, verdict, format] of [
    [fnac, "fnac", "diagnosis", "smear"],
    [fluidCytology, "fluid_cytology", "impression", "smear"],
    [papSmear, "pap_smear", "diagnosis", "cytology"],
  ]) {
    assert.equal(REPORT_TYPES[id], rt, `${id} registered`);
    assert.equal(rt.numberFormat, format, `${id} uses the ${format} number format`);
    assert.ok(rt.numberPrefix, `${id} has a number prefix`);
    assert.equal(rt.sections.find((s) => s.key === verdict).bold, true, `${id} ${verdict} is bold`);
    assert.ok(rt.commonMishearings.length > 0, `${id} has mishearings`);
    assert.ok((rt.sttKeyterms ?? []).length > 0, `${id} has STT keyterms`);
    assert.ok((rt.safetyTerms ?? []).length > 0, `${id} guards category / verdict words`);
  }
});

test("FNAC and Pap match the lab's real section layout", () => {
  assert.deepEqual(sectionKeys(fnac), ["specimen", "microscopy", "diagnosis"]);
  assert.equal(fnac.numberLabel, "FNAC No.");
  assert.equal(fnac.numberPrefix, "FN");
  assert.deepEqual(sectionKeys(papSmear), ["clinical_details", "nature_of_specimen", "microscopy", "diagnosis"]);
  assert.equal(papSmear.numberLabel, "Cytology No.");
  assert.equal(papSmear.numberPrefix, "C");
  // FNAC keeps the doctor's own terminology (FLUS, TBSRTC) — guarded, never changed.
  assert.ok(fnac.safetyTerms.some((t) => /flus/i.test(t)), "FLUS is a guarded term");
  assert.ok(fnac.safetyTerms.some((t) => /tbsrtc/i.test(t)), "TBSRTC is a guarded term");
});

test("FNAC has no one-tap normal (sentence templates instead); fluid and Pap do", () => {
  assert.equal(fnac.normalFill, undefined, "FNAC has no single normal");
  assert.ok((fnac.standardPhrases ?? []).length > 0, "FNAC offers sentence templates instead");
  assert.deepEqual(Object.keys(fluidCytology.normalFill).sort(), ["impression", "microscopy"]);
  assert.match(fluidCytology.normalFill.impression, /negative for malignancy/i);
  assert.deepEqual(Object.keys(papSmear.normalFill).sort(), ["diagnosis", "microscopy", "nature_of_specimen"]);
  assert.equal(papSmear.normalFill.nature_of_specimen, "Cervical smear.");
  assert.match(papSmear.normalFill.microscopy, /predominantly sheets as well as scattered superficial and intermediate/);
  // The Pap diagnosis fill always ends with the Bethesda 2014 footer line.
  const papDiag = papSmear.normalFill.diagnosis.split("\n");
  assert.equal(papDiag[papDiag.length - 1], "(The Bethesda system 2014)", "Bethesda footer is the last line");
  assert.match(papSmear.normalFill.diagnosis, /Negative for Intraepithelial lesion or Malignancy\./);
  // The standard extra diagnosis lines are offered (suggestions only).
  const papDiagPhrases = (papSmear.standardPhrases ?? []).filter((p) => p.section === "diagnosis").map((p) => p.text);
  assert.ok(papDiagPhrases.includes("Atrophic smear pattern."), "atrophic smear pattern offered");
  assert.ok(papDiagPhrases.includes("Transformation zone component is absent."), "TZ-absent offered");
});

// (1) A category or verdict is never changed — a change is flagged, not applied.
test("a changed category or verdict is flagged, a faithful one is not (FNAC, fluid, Pap)", () => {
  const flagged = (rt, raw, cleaned) =>
    runReportChecks(raw, cleaned, "", rt.safetyTerms ?? []).issues.some((i) => i.type === "CRITICAL_TERM");
  // Pap: LSIL must never become HSIL; benign must never become atypical.
  assert.ok(flagged(papSmear, "Interpretation LSIL.", "Interpretation HSIL."), "LSIL → HSIL flagged");
  assert.ok(flagged(papSmear, "Benign cellular changes.", "Atypical squamous cells."), "benign → atypical flagged");
  // FNAC: benign must never become suspicious / malignant.
  assert.ok(flagged(fnac, "Impression benign follicular nodule.", "Impression suspicious for malignancy."), "benign → suspicious flagged");
  // Fluid: negative must never become positive.
  assert.ok(flagged(fluidCytology, "Negative for malignancy.", "Positive for malignant cells."), "negative → positive flagged");
  // A faithful report (same category kept) is NOT flagged for a category change.
  assert.ok(!flagged(papSmear, "Interpretation LSIL.", "LSIL."), "unchanged category not flagged");
});

// (2) A missing impression / interpretation is a required, dictated-only section
//     (the pipeline flags it "Not dictated"; see also test-db-rules for status).
test("the diagnosis / impression is required and dictated-only", () => {
  assert.deepEqual(fnac.requireDictated, ["diagnosis"]);
  assert.deepEqual(fluidCytology.requireDictated, ["impression"]);
  assert.deepEqual(papSmear.requireDictated, ["diagnosis"]);
});

// (3) Mishearings are turned into suggestions (never applied automatically).
test("cytology mishearings become suggestions (Pap categories, spellings)", () => {
  const fix = (rt, text) => findMishearings(rt.commonMishearings, text).map((m) => m.suggested_text);
  assert.ok(fix(papSmear, "N I L M").includes("NILM"), "N I L M → NILM");
  assert.ok(fix(papSmear, "ascus seen").includes("ASC-US"), "ascus → ASC-US");
  assert.ok(fix(papSmear, "L sil noted").includes("LSIL"), "L sil → LSIL");
  assert.ok(fix(papSmear, "H sil noted").includes("HSIL"), "H sil → HSIL");
  assert.ok(fix(papSmear, "koilo sites present").includes("koilocytes"), "koilo sites → koilocytes");
  assert.ok(fix(fnac, "hurtle cells seen").includes("Hürthle cells"), "hurtle cells → Hürthle cells");
  assert.ok(fix(fluidCytology, "meso thelial cells").includes("mesothelial"), "meso thelial → mesothelial");
});

// (4) A patient line (name / age / sex) is stripped before the AI, for cytology too.
test("a patient line is stripped from a cytology dictation (no name reaches the AI)", () => {
  for (const rt of [fnac, fluidCytology, papSmear]) {
    const r = stripPatientLead("Meena, 45-year-old female. Smears show reactive cells. No atypical cells seen.");
    void rt;
    assert.ok(r.removed, "a patient line was found");
    assert.ok(!/Meena/i.test(r.text), "the name is gone");
    assert.match(r.text, /smears show reactive cells/i, "the findings stay");
  }
});

test("FNAC and Pap are standard (shown to every lab); only fluid cytology is opt-in", () => {
  const ids = (list) => list.map((t) => t.id);
  // A normal lab, nothing switched on: the shipped types plus FNAC and Pap, but not fluid.
  const off = ids(visibleReportTypes([], []));
  for (const id of ["histopathology", "peripheral_smear", "fnac", "pap_smear"]) {
    assert.ok(off.includes(id), `${id} is shown to every lab by default`);
  }
  assert.ok(!off.includes("fluid_cytology"), "fluid cytology stays hidden until switched on");
  // Switching fluid on via type_settings reveals it.
  const on = ids(visibleReportTypes([], [], { fluid_cytology: { enabled: true } }));
  assert.ok(on.includes("fluid_cytology"), "fluid cytology shows once switched on");
  // A lab that already has fluid cases keeps seeing it.
  assert.ok(ids(visibleReportTypes([], ["fluid_cytology"])).includes("fluid_cytology"), "existing cases keep the type visible");
});

/* ------------------------------------------------------------------ */
console.log("formatSmearNumber");
test("spoken 'PBF 361 slash 26' becomes 'PBF 361/26'", () => {
  assert.equal(formatSmearNumber("PBF 361 slash 26").number, "PBF 361/26");
});
test("accepts 'PBF 361/26' and 'PBF 361/2026', two-digit year by default", () => {
  assert.equal(formatSmearNumber("PBF 361/26").number, "PBF 361/26");
  assert.equal(formatSmearNumber("PBF 361/2026").number, "PBF 361/26");
});
test("four-digit year setting writes the full year", () => {
  assert.equal(formatSmearNumber("PBF 361/26", { yearDigits: 4 }).number, "PBF 361/2026");
  assert.equal(formatSmearNumber("PBF 361/2026", { yearDigits: 4 }).number, "PBF 361/2026");
});
test("empty number is null", () => {
  assert.equal(formatSmearNumber("").number, null);
  assert.equal(formatSmearNumber(null).number, null);
});
test("a misheard prefix (PB, PF, PBS, 'P B F', 'PBF-') is normalised to the lab's prefix", () => {
  for (const heard of ["PB 361 slash 26", "PF 361/26", "PBS 361/26", "P B F 361/26", "PBF- 361/26"]) {
    const r = formatSmearNumber(heard, { prefix: "PBF" });
    assert.equal(r.number, "PBF 361/26", `"${heard}" -> PBF 361/26`);
  }
  // Only "P B F" and "PBF-" were already exactly PBF; the mishearings are flagged.
  assert.equal(formatSmearNumber("PB 361/26", { prefix: "PBF" }).prefixNormalized, true);
  assert.equal(formatSmearNumber("PF 361/26", { prefix: "PBF" }).prefixNormalized, true);
  assert.equal(formatSmearNumber("PBS 361/26", { prefix: "PBF" }).prefixNormalized, true);
});
test("the correct prefix is not flagged, and an unrelated prefix is left alone", () => {
  assert.equal(formatSmearNumber("PBF 361/26", { prefix: "PBF" }).prefixNormalized, false);
  const other = formatSmearNumber("XYZ 361/26", { prefix: "PBF" });
  assert.equal(other.number, "XYZ 361/26", "a clearly different prefix is kept");
  assert.equal(other.prefixNormalized, false);
});

console.log("formatCytologyNumber (Pap: C26-582)");
test("'C 582', 'C 26 582', 'C26-582' and 'C 26-582' all become 'C26-582'", () => {
  const opts = { prefix: "C", year: 2026 };
  for (const heard of ["C 582", "C 26 582", "C26-582", "C 26-582"]) {
    assert.equal(formatCytologyNumber(heard, opts).number, "C26-582", `"${heard}" -> C26-582`);
  }
});
test("a bare number gets the current year filled (and is flagged to confirm)", () => {
  const r = formatCytologyNumber("C 582", { prefix: "C", year: 2026 });
  assert.equal(r.number, "C26-582");
  assert.equal(r.prefixNormalized, true, "filling the year asks the doctor to confirm");
  // With the year already given, nothing is inferred.
  assert.equal(formatCytologyNumber("C 26 582", { prefix: "C", year: 2026 }).prefixNormalized, false);
});
test("a missing prefix is filled from the lab's cytology prefix", () => {
  assert.equal(formatCytologyNumber("26 582", { prefix: "C", year: 2026 }).number, "C26-582");
});
test("empty cytology number is null", () => {
  assert.equal(formatCytologyNumber("").number, null);
  assert.equal(formatCytologyNumber(null).number, null);
});

/* ------------------------------------------------------------------ */
console.log("Cytology / smear live fixes (FNAC, Pap, smear)");

// Smear number: the running number is never split into date-like parts.
test("'P B F nine zero five slash twenty six' → 'PBF 905/26' (not PBF9/05/26)", () => {
  assert.equal(formatSmearNumber("P B F nine zero five slash twenty six", { prefix: "PBF" }).number, "PBF 905/26");
  // Even if speech-to-text / the Segmenter already broke it up like a date.
  assert.equal(formatSmearNumber("PBF9/05/26", { prefix: "PBF" }).number, "PBF 905/26");
  assert.equal(formatSmearNumber("PBF 9/05/26", { prefix: "PBF" }).number, "PBF 905/26");
  // FNAC uses the same smear format with an FN prefix.
  assert.equal(formatSmearNumber("F N nine zero five slash twenty six", { prefix: "FN" }).number, "FN 905/26");
  // A plain, correctly grouped number is unchanged.
  assert.equal(formatSmearNumber("PBF 361/26", { prefix: "PBF" }).number, "PBF 361/26");
});

// Category display: Roman numerals, capital "Category", value and system kept.
test("cytology category shown with Roman numerals ('TBSRTC category two' → 'TBSRTC Category II')", () => {
  assert.equal(formatCytologyCategory("TBSRTC category two"), "TBSRTC Category II");
  assert.equal(formatCytologyCategory("TBSRTC category 2"), "TBSRTC Category II");
  assert.equal(formatCytologyCategory("Bethesda category 3"), "Bethesda Category III");
  assert.equal(formatCytologyCategory("Bethesda category six"), "Bethesda Category VI");
  // Speech-to-text "ll"/"lll" for II/III.
  assert.equal(formatCytologyCategory("TBSRTC category ll"), "TBSRTC Category II");
  // Idempotent: an already-formatted line is unchanged.
  assert.equal(formatCytologyCategory("TBSRTC Category II"), "TBSRTC Category II");
  // The value is never changed and non-category text is left alone.
  assert.equal(formatCytologyCategory("Suggestive of colloid goitre."), "Suggestive of colloid goitre.");
});

// FNAC mishearings of the TBSRTC category system and "thyroid nodule".
test("FNAC mishearings: TBSRTC variants and 'thyroid nodal' become suggestions", () => {
  const fix = (text) => findMishearings(fnac.commonMishearings, text).map((m) => m.suggested_text);
  assert.ok(fix("T B S R T C category two").includes("TBSRTC"), "'T B S R T C' → TBSRTC");
  assert.ok(fix("GBSR TC category two").includes("TBSRTC"), "'GBSR TC' → TBSRTC");
  assert.ok(fix("TBS RTC category two").includes("TBSRTC"), "'TBS RTC' → TBSRTC");
  assert.ok(fix("FNAC thyroid nodal right lobe").includes("thyroid nodule"), "'thyroid nodal' → 'thyroid nodule'");
});

// "Satisfactory for evaluation" boundaries, by occurrence.
test("FNAC: the first 'Satisfactory for evaluation' begins Microscopy", () => {
  const seg = segmentTranscript(
    "FNAC thyroid nodule right lobe. Satisfactory for evaluation. Moderately cellular smears show sheets of cells. No atypia. Suggestive of colloid goitre.",
    fnac,
  );
  const micro = seg.segments.find((s) => /satisfactory for evaluation/i.test(s.text));
  assert.ok(micro && micro.heading === "microscopy", "'Satisfactory for evaluation' is kept and begins Microscopy");
  // The specimen line (with "FNAC") is kept, never dropped.
  assert.ok(seg.segments.some((s) => /FNAC thyroid nodule right lobe/i.test(s.text)), "the FNAC specimen line is kept whole");
});

test("Pap: first 'Satisfactory' → Microscopy, second → Diagnosis (everything after under Diagnosis)", () => {
  const seg = segmentTranscript(
    "White discharge per vaginum. Cervical smear. Satisfactory for evaluation. Smear shows superficial and intermediate squamous cells. Satisfactory for evaluation. Transformation zone component is present. Negative for intraepithelial lesion or malignancy.",
    papSmear,
  );
  const sats = seg.segments.filter((s) => /^satisfactory for evaluation/i.test(s.text.trim()));
  assert.equal(sats.length, 2, "both 'Satisfactory' lines are kept as text");
  assert.equal(sats[0].heading, "microscopy", "the first begins Microscopy");
  assert.equal(sats[1].heading, "diagnosis", "the second begins Diagnosis");
  // Lines after the second fall under Diagnosis.
  const tz = seg.segments.find((s) => /transformation zone/i.test(s.text));
  assert.equal(tz?.under, "diagnosis", "'Transformation zone…' is under Diagnosis");
  const neg = seg.segments.find((s) => /negative for intraepithelial/i.test(s.text));
  assert.equal(neg?.under, "diagnosis", "'Negative for…' is under Diagnosis");
  // "Cervical smear" is kept (never dropped) and placed in Nature of specimen.
  const cs = seg.segments.find((s) => /cervical smear/i.test(s.text));
  assert.ok(cs && cs.heading === "nature_of_specimen", "'Cervical smear' is kept as Nature of specimen");
});

// Config wiring for the live fixes.
test("FNAC labels the case from the Specimen section; Pap auto-adds the Bethesda footer", () => {
  assert.equal(fnac.labelSection, "specimen");
  assert.equal(fnac.categoryRomanNumerals, true);
  assert.deepEqual(fnac.orderedSentenceHeadings, [{ phrase: "satisfactory for evaluation", sections: ["microscopy"] }]);
  const footer = papSmear.autoAppend?.find((a) => a.section === "diagnosis")?.line;
  assert.equal(footer, "(The Bethesda system 2014)", "Pap diagnosis auto-appends the Bethesda footer");
  assert.deepEqual(papSmear.orderedSentenceHeadings, [
    { phrase: "satisfactory for evaluation", sections: ["microscopy", "diagnosis"] },
  ]);
  // "smears show" is no longer a heading that would strip the subject.
  for (const rt of [fnac, papSmear]) {
    assert.ok(!rt.headings.microscopy.strong.includes("smears show"), `${rt.id}: 'smears show' is not a strong heading`);
  }
});

// The Bethesda footer, added as "said", must not trip number/added checks.
test("the auto-added Bethesda footer never trips a number or added-text check", () => {
  const diag = "Satisfactory for evaluation. Transformation zone component is present. Negative for intraepithelial lesion or malignancy.";
  const footer = "(The Bethesda system 2014)";
  const r = runReportChecks(`${diag} ${footer}`, `${diag}\n${footer}`, "", papSmear.safetyTerms ?? []);
  assert.ok(!r.issues.some((i) => i.type === "NUMBER"), "2014 in both heard and report → no number flag");
});

console.log("stripPatientLead (patient identity never reaches AI, storage or logs)");
test("name first: removes a leading name / age / sex line", () => {
  const r = stripPatientLead("Anaka, 9-year-old female child. RBC cells are normochromic and normocytic.");
  assert.equal(r.removed, true);
  assert.ok(!/anaka/i.test(r.text), "the name is gone");
  assert.match(r.text, /^RBC cells/);
});
test("number first then name: the sample number is kept, the patient line removed", () => {
  const r = stripPatientLead("PBF 361 slash 26. Anaka, 9-year-old female child. RBC cells are normocytic.");
  assert.equal(r.removed, true);
  assert.ok(!/anaka/i.test(r.text), "the name is gone");
  assert.match(r.text, /^PBF 361 slash 26\./, "the sample number stays");
  assert.match(r.text, /RBC cells are normocytic/);
});
test("'patient name is …' is removed even without an age or sex", () => {
  const r = stripPatientLead("Patient name is Ramesh. Platelets are adequate on smear.");
  assert.equal(r.removed, true);
  assert.ok(!/ramesh/i.test(r.text));
  assert.match(r.text, /^Platelets/);
});
test("a patient line part-way through the dictation is still removed", () => {
  const r = stripPatientLead("WBC shows mild leukocytosis. Anaka, 9-year-old female child. Platelets adequate.");
  assert.equal(r.removed, true);
  assert.ok(!/anaka/i.test(r.text), "the name is gone");
  assert.match(r.text, /^WBC shows mild leukocytosis\./);
  assert.match(r.text, /Platelets adequate/);
});
test("removes an age/sex slash lead like '9/F'", () => {
  const r = stripPatientLead("9/F. Platelets are adequate.");
  assert.equal(r.removed, true);
  assert.match(r.text, /^Platelets/);
});
test("a real finding is never removed (no age, no sex)", () => {
  const r = stripPatientLead("No blast cells seen. Platelets adequate.");
  assert.equal(r.removed, false);
  assert.equal(r.text, "No blast cells seen. Platelets adequate.");
});
test("a finding with a duration ('for 2 years') has an age but no sex, so it stays", () => {
  const r = stripPatientLead("Pancytopenia for 2 years. Platelets are reduced.");
  assert.equal(r.removed, false);
});
test("a finding with a sex word but no age ('female predominance') stays", () => {
  const r = stripPatientLead("Female predominance of lymphocytes. Platelets adequate.");
  assert.equal(r.removed, false);
});
test("a lone bare name is too risky to strip on its own", () => {
  const r = stripPatientLead("Ramesh Kumar. RBCs normocytic.");
  assert.equal(r.removed, false);
});
test("histopathology: 'Patient name Ramesh Kumar, 54 years, male' is removed from Clinical details", () => {
  const r = stripPatientLead("Patient name Ramesh Kumar, 54 years, male. Known case of psoriasis.");
  assert.equal(r.removed, true);
  assert.ok(!/ramesh/i.test(r.text), "the name is gone");
  assert.match(r.text, /^Known case of psoriasis\./);
});
test("histopathology: 'Patient name Ramesh Kumar' is removed even without an age or sex", () => {
  const r = stripPatientLead("Patient name Ramesh Kumar. Skin biopsy.");
  assert.equal(r.removed, true);
  assert.ok(!/ramesh/i.test(r.text));
});

console.log("smear safety terms are checked like critical terms");
test("a smear qualifier ('reactive') is guarded only when passed as a safety term", () => {
  // "reactive" is not a built-in critical word, so without the smear safety
  // terms dropping it is not flagged...
  assert.equal(runReportChecks("many reactive lymphocytes", "Many lymphocytes.", "").ok, true);
  // ...but with the smear safety terms it is.
  const res = runReportChecks("many reactive lymphocytes", "Many lymphocytes.", "", peripheralSmear.safetyTerms);
  assert.equal(res.ok, false);
  assert.ok(res.issues.some((i) => /reactive/i.test(JSON.stringify(i))), "the dropped 'reactive' is reported");
});
test("a numbered diagnosis list is not flagged as changed numbers", () => {
  // "1." / "2." are list markers, not measurements dictated by the doctor.
  const res = runReportChecks(
    "peripheral smear showing mild leukocytosis and relative lymphocytosis",
    "1. Mild leukocytosis.\n2. Relative lymphocytosis.",
    "",
    peripheralSmear.safetyTerms
  );
  assert.ok(!res.issues.some((i) => i.type === "NUMBER"), "no spurious NUMBER issue from list markers");
});
test("a real measurement change is still caught alongside list markers", () => {
  const res = runReportChecks("mass measuring two cm", "1. Mass measuring 3 cm.", "");
  assert.ok(res.issues.some((i) => i.type === "NUMBER"), "the 2→3 cm change is still flagged");
});
test("keeping every qualifier passes the safety check", () => {
  const res = runReportChecks(
    "many reactive or atypical lymphocytes",
    "Many reactive/atypical lymphocytes.",
    "",
    peripheralSmear.safetyTerms
  );
  assert.equal(res.ok, true);
});

console.log("smear report layout: two columns (pastes into the lab system)");
test("reportSectionsHtmlTwoColumn renders a label|text table row per section", () => {
  const sections = reportSections(peripheralSmear, {
    rbcs: peripheralSmear.normalFill.rbcs,
    diagnosis: "Mild leukocytosis.",
  });
  const html = reportSectionsHtmlTwoColumn(sections);
  assert.match(html, /<table/);
  assert.match(html, /RBCs/);
  assert.match(html, /Diagnosis/);
  // Two sections with text → two rows.
  assert.equal((html.match(/<tr>/g) ?? []).length, 2);
});
test("two-column plain text is 'label: text'", () => {
  const sections = reportSections(peripheralSmear, { platelets: "Adequate." });
  assert.equal(reportSectionsText(sections, "two_column"), "Platelets: Adequate.");
});
test("a lab label override renames a section (Diagnosis → Impression)", () => {
  const sections = reportSections(peripheralSmear, { diagnosis: "Mild leukocytosis." }, { "peripheral_smear.diagnosis": "Impression" });
  assert.equal(sections[0].label, "Impression");
});
test("smear email subject is 'PBF 361/26 – Peripheral smear'", () => {
  const email = buildReportEmail({
    labName: "Doctor's Advanced Diagnostics",
    biopsyNo: "PBF 361/26",
    sections: reportSections(peripheralSmear, { diagnosis: "Mild leukocytosis." }),
    rt: peripheralSmear,
  });
  assert.equal(email.subject, "PBF 361/26 – Peripheral smear");
  assert.match(email.html, /Peripheral smear Report/);
  assert.match(email.html, /P Smear No\./);
  assert.match(email.html, /<table/); // two-column body
  assert.match(email.text, /^Doctor's Advanced Diagnostics/);
});
test("histopathology email is unchanged: stacked, 'Biopsy number', no suffix", () => {
  const email = buildReportEmail({
    labName: "Lab",
    biopsyNo: "B997/26",
    sections: reportSections(histopathology, { diagnosis: "Benign." }),
  });
  assert.equal(email.subject, "B997/26");
  assert.match(email.html, /Histopathology Report/);
  assert.match(email.html, /Biopsy number/);
  assert.ok(!/<table/.test(email.html), "histopathology stays stacked");
});

/* ------------------------------------------------------------------ */
console.log("Histopathology testing fixes");

console.log("a suggestion never introduces a different finding");
test("'filled firm' is never 'corrected' to 'foamy firm' (introduces a finding)", () => {
  assert.equal(introducesFinding("filled firm", "foamy firm"), true);
  // Removing the stray word (keeping the real finding) is fine.
  assert.equal(introducesFinding("filled firm area", "firm area"), false);
});
test("flipping one critical/finding word to another is blocked", () => {
  assert.equal(introducesFinding("benign lesion", "malignant lesion"), true);
  assert.equal(introducesFinding("firm cut surface", "foam cut surface"), true);
});
test("a plain recognition / spelling fix that adds no finding is allowed", () => {
  assert.equal(introducesFinding("grey wide", "grey-white"), false); // colour, not a finding word
  assert.equal(introducesFinding("casette", "cassette"), false);
  assert.equal(introducesFinding("lymph note", "lymph node"), false);
});
test("the foam/firm pack rule is one-way (foam/foamy→firm, never firm→foam)", () => {
  const all = [...HISTO_MISHEARINGS, ...HAEM_MISHEARINGS];
  assert.ok(!all.some((m) => /\bfirm\b/i.test(m.pattern) && /foam/i.test(m.suggestion)), "no firm→foam rule");
  assert.ok(all.some((m) => /foam/i.test(m.pattern) && /\bfirm\b/i.test(m.suggestion)), "foam→firm exists");
});

console.log("TNM staging format (pT3 N1b)");
test("'PT3N1B' becomes 'pT3 N1b'", () => {
  assert.equal(normaliseTnmStaging("Tumour is PT3N1B overall."), "Tumour is pT3 N1b overall.");
});
test("spaces and prefixes are normalised; MX / Nx stay", () => {
  assert.equal(normaliseTnmStaging("ypT2aN0MX"), "ypT2a N0 Mx");
  assert.equal(normaliseTnmStaging("pT3 N1b"), "pT3 N1b");
});
test("ordinary words and dimensions are left alone", () => {
  assert.equal(normaliseTnmStaging("Tissue measuring 2 × 3 cm, no mitoses."), "Tissue measuring 2 × 3 cm, no mitoses.");
  assert.equal(normaliseTnmStaging("The nodule"), "The nodule");
});

console.log("compound terms stay one word");
test("the compound terms are keyterms and reference vocabulary", () => {
  const keys = packKeyterms().map((t) => t.toLowerCase());
  for (const t of ["ulceroproliferative", "polypoidal", "fibrocollagenous", "haemorrhagic"]) {
    assert.ok(keys.includes(t), `keyterm: ${t}`);
    assert.ok(COMPOUND_TERMS.includes(t), `in COMPOUND_TERMS: ${t}`);
  }
});
test("a split 'ulcerative proliferative' is suggested as one word", () => {
  const hits = findMishearings(histopathology.commonMishearings, "An ulcerative proliferative growth.");
  assert.ok(hits.some((h) => /ulceroproliferative/i.test(h.suggested_text)), "ulceroproliferative suggested");
});

console.log("gross content fits Macroscopy, not Microscopy (gross→macro correction)");
test("'Multiple grey-white linear cores … 1.2 cm … embedded' reads as gross, not micro", () => {
  const t = "Multiple grey-white linear cores, largest measured 1.2 cm, all embedded.";
  assert.equal(fitsSection("macroscopy", t), true);
  assert.equal(fitsSection("microscopy", t), false);
});

console.log("smear: a trailing bare diagnosis noun is offered for Diagnosis (never moved)");
test("trailing 'Iron deficiency anaemia.' after other content returns the clause", () => {
  const dx = trailingDiagnosisClause(
    "Red blood cells are microcytic and hypochromic. Iron deficiency anaemia.",
    peripheralSmear.moveToDiagnosis.nouns,
  );
  assert.ok(dx, "a clause is found");
  assert.equal(dx.text, "Iron deficiency anaemia.");
});
test("a single descriptive sentence naming anaemia is left alone (no preceding content)", () => {
  assert.equal(
    trailingDiagnosisClause("Red blood cells show normocytic normochromic anaemia.", peripheralSmear.moveToDiagnosis.nouns),
    null,
  );
});
test("a long trailing sentence is description, not a bare impression", () => {
  const long = "Platelets are adequate on smear. The marrow shows adequate megakaryocytes with no evidence of a myeloproliferative anaemia process currently.";
  assert.equal(trailingDiagnosisClause(long, peripheralSmear.moveToDiagnosis.nouns), null);
});
test("a trailing sentence with no diagnosis noun is not offered", () => {
  assert.equal(
    trailingDiagnosisClause("White cells are adequate. Platelets are adequate on smear.", peripheralSmear.moveToDiagnosis.nouns),
    null,
  );
});
test("the smear report type carries the move-to-diagnosis list and lead-ins", () => {
  assert.equal(peripheralSmear.moveToDiagnosis.section, "diagnosis");
  assert.ok(peripheralSmear.moveToDiagnosis.nouns.includes("anaemia"));
  assert.ok((peripheralSmear.impressionLeadIns ?? []).some((p) => /peripheral smear showing/i.test(p)));
});

console.log("Checker suppressions: standard impression lead-in, and pack compound terms");
test("a lead-in reported as OMITTED is suppressed; real words are kept", () => {
  const leadIns = peripheralSmear.impressionLeadIns;
  assert.equal(isImpressionLeadInOmission(leadIns, "peripheral smear showing"), true);
  assert.equal(isImpressionLeadInOmission(leadIns, "impression:"), true);
  assert.equal(isImpressionLeadInOmission(leadIns, "Impression"), true);
  // A lead-in glued to real content is NOT suppressed (a real omission).
  assert.equal(isImpressionLeadInOmission(leadIns, "peripheral smear showing anaemia"), false);
  assert.equal(isImpressionLeadInOmission(leadIns, "severe anaemia"), false);
});
test("a pack compound term reported as a TERM change is suppressed; others kept", () => {
  assert.equal(isCompoundTermFlag(histopathology.checkerCompoundTerms, "ulceroproliferative"), true);
  assert.equal(isCompoundTermFlag(histopathology.checkerCompoundTerms, "an ulceroproliferative growth"), true);
  assert.equal(isCompoundTermFlag(histopathology.checkerCompoundTerms, "ulcerative"), false);
  assert.equal(isCompoundTermFlag(histopathology.checkerCompoundTerms, "carcinoma"), false);
});

console.log("learn from edits: typed edits feed learning (sub-task 1)");
test("a typed fix (no tap-to-correct) becomes a word-level from→to pair", () => {
  // The AI drafted this; the doctor TYPED over it. diffEdits runs on the
  // dictation draft vs the approved text, so a hand-typed fix is captured too.
  const draft = "The lining is non-calcific keratinised squamous epithelium.";
  const final = "The lining is non-keratinised squamous epithelium.";
  const pairs = diffEdits(draft, final);
  assert.ok(
    pairs.some((p) => /non-calcific keratinised/i.test(p.from) && /non-keratinised/i.test(p.to)),
    "the typed swap is a from→to pair",
  );
});
test("a swap a lab makes ≥2× becomes a learned mishearing rule; a one-off does not", () => {
  const edits = [
    { from: "erythematous edges", to: "rete ridges" },
    { from: "erythematous edges", to: "rete ridges" },
    { from: "dendritic", to: "odontogenic" }, // seen once only
  ];
  const rules = aggregateEditRules(edits); // minCount = 2
  assert.ok(rules.some((r) => r.from === "erythematous edges" && r.to === "rete ridges" && r.count === 2));
  assert.ok(!rules.some((r) => r.to === "odontogenic"), "a one-off swap is not learned");
});

console.log("learn from edits: corrected terms feed the transcriber (sub-task 2)");
test("correctedTerms pulls clinical 'to' terms, skips numbers and long spans", () => {
  const rules = [
    { from: "erythematous edges", to: "rete ridges", count: 3 },
    { from: "non-calcific keratinised", to: "non-keratinised", count: 2 },
    { from: "dendritic", to: "odontogenic", count: 2 },
    { from: "two", to: "2", count: 4 }, // a number: skipped
    { from: "x", to: "the whole cyst wall shows mild chronic inflammation", count: 2 }, // too long: skipped
  ];
  const terms = correctedTerms(rules);
  assert.deepEqual(terms, ["rete ridges", "non-keratinised", "odontogenic"]);
});
test("buildSttTerms lists the lab's learned terms (after the glossary, before the pack)", () => {
  const out = buildSttTerms(
    { templates: [], glossary: ["glossary-term"], learnedTerms: ["rete ridges", "odontogenic"] },
    [],
    ["pack-term"],
  );
  assert.ok(out.includes("rete ridges") && out.includes("odontogenic"), "learned terms are listed");
  assert.ok(out.indexOf("rete ridges") < out.indexOf("pack-term"), "ahead of the shared pack");
  assert.ok(out.indexOf("glossary-term") < out.indexOf("rete ridges"), "after the lab glossary");
});

console.log("learn from edits: flag, never fix — 'check this wording' (sub-task 3)");
test("a repeated correction is flagged (not fixed) when the old form reappears", () => {
  const rules = [{ from: "erythematous edges", to: "rete ridges", count: 2 }];
  const flags = learnedWordingFlags(rules, "The erythematous edges are not seen.");
  assert.equal(flags.length, 1);
  assert.equal(flags[0].current_text, "erythematous edges");
  assert.equal(flags[0].suggested_text, "rete ridges"); // offered, never applied
  assert.ok(/check this wording/i.test(flags[0].reason));
});
test("an already-decided rule is not re-flagged (it flows through suggestPreferences)", () => {
  const rules = [{ from: "erythematous edges", to: "rete ridges", count: 2 }];
  const decided = [{ from_text: "erythematous edges", to_text: "rete ridges" }];
  assert.equal(learnedWordingFlags(rules, "the erythematous edges", 0, { decided }).length, 0);
});
test("a pure formatting change (same words, punctuation/case only) is not flagged", () => {
  const rules = [{ from: "cut section", to: "Cut section.", count: 2 }]; // classifyPreference === "format"
  assert.equal(learnedWordingFlags(rules, "cut section grey-white").length, 0);
});
test("a very short old form is skipped unless the line gets extra care (diagnosis/impression)", () => {
  const rules = [{ from: "red", to: "pink", count: 2 }]; // 3 letters, one word: not distinctive
  assert.equal(learnedWordingFlags(rules, "the cut surface is red").length, 0);
  assert.equal(learnedWordingFlags(rules, "the cut surface is red", 0, { extraCare: true }).length, 1);
});

console.log("learn from edits: weekly edit summary is internal stats only (sub-task 5)");
test("editSummary ranks sections by edits and lists corrections seen ≥2×, within the window", () => {
  const now = Date.now();
  const iso = (daysAgo) => new Date(now - daysAgo * 86400000).toISOString();
  const rows = [
    { section_key: "microscopy", created_at: iso(1), changes: [{ from: "erythematous edges", to: "rete ridges" }, { from: "foam", to: "firm" }] },
    { section_key: "microscopy", created_at: iso(2), changes: [{ from: "erythematous edges", to: "rete ridges" }] },
    { section_key: "diagnosis", created_at: iso(3), changes: [{ from: "cyst", to: "dentigerous cyst" }] },
    { section_key: "microscopy", created_at: iso(30), changes: [{ from: "old", to: "ignored" }] }, // outside the week
  ];
  const s = editSummary(rows, { since: new Date(now - 7 * 86400000) });
  assert.equal(s.sections[0].section_key, "microscopy");
  assert.equal(s.sections[0].edits, 3);
  assert.ok(s.topCorrections.some((r) => r.from === "erythematous edges" && r.count === 2));
  assert.ok(!s.topCorrections.some((r) => r.to === "ignored"), "edits outside the window are excluded");
});

console.log("rapid-fire: per-case safety flags");
test("a missing number is flagged for attention, with guidance", () => {
  const o = rapidOutcome({ case_id: "c1", biopsy_no: null, heard_number: null, flag: "missing" });
  assert.equal(o.status, "attention");
  assert.match(o.note, /Number missing – add it before review/);
});
test("a duplicate number is flagged and shows the number that was heard", () => {
  const o = rapidOutcome({ case_id: "c2", biopsy_no: null, heard_number: "B3050/26", flag: "duplicate" });
  assert.equal(o.status, "attention");
  assert.match(o.note, /Heard B3050\/26 – already used by another case/);
});
test("a normal case is ready with no note", () => {
  const o = rapidOutcome({ case_id: "c3", biopsy_no: "B101/26", heard_number: "B101/26", flag: null });
  assert.equal(o.status, "ready");
  assert.equal(o.note, null);
});
test("the run is capped at 20 cases", () => assert.equal(RAPID_MAX_CASES, 20));
test("the summary counts cases by status", () => {
  const s = rapidSummary([{ status: "ready" }, { status: "attention" }, { status: "processing" }, { status: "pending" }, { status: "failed" }]);
  assert.equal(s.total, 5);
  assert.equal(s.ready, 1);
  assert.equal(s.attention, 1);
  assert.equal(s.failed, 1);
  assert.equal(s.inFlight, 2); // pending + processing
});

console.log("rapid-fire: background queue");
await testAsync("one failed case never affects the others", async () => {
  const done = {};
  const errored = {};
  const q = new RapidQueue(
    async (id, p) => {
      if (p.boom) throw new Error("upload failed");
      return { id, n: p.n };
    },
    { concurrency: 2, maxAttempts: 3, onDone: (id, r) => (done[id] = r), onError: (id, e) => (errored[id] = String(e?.message ?? e)) }
  );
  q.add("a", { n: 1 });
  q.add("bad", { boom: true });
  q.add("c", { n: 3 });
  q.add("d", { n: 4 });
  await q.whenIdle();
  assert.deepEqual(Object.keys(done).sort(), ["a", "c", "d"]);
  assert.deepEqual(done.a, { id: "a", n: 1 });
  assert.deepEqual(done.d, { id: "d", n: 4 });
  assert.deepEqual(Object.keys(errored), ["bad"]);
  assert.match(errored.bad, /upload failed/);
});
await testAsync("no text leaks between cases (each gets back only its own transcript)", async () => {
  const inputs = { j1: "alpha text", j2: "bravo text", j3: "charlie text", j4: "delta text", j5: "echo text" };
  const results = {};
  const q = new RapidQueue(
    async (id, p) => {
      await new Promise((r) => setTimeout(r, (5 - p.i) * 3)); // finish out of order on purpose
      return { id, transcript: p.transcript };
    },
    { concurrency: 3, onDone: (id, r) => (results[id] = r) }
  );
  let i = 0;
  for (const [id, transcript] of Object.entries(inputs)) q.add(id, { transcript, i: i++ });
  await q.whenIdle();
  for (const [id, transcript] of Object.entries(inputs)) assert.equal(results[id].transcript, transcript, `${id} kept its own words`);
  assert.deepEqual(Object.values(results).map((r) => r.transcript).sort(), Object.values(inputs).sort());
});
await testAsync("a flaky upload is retried automatically, then succeeds", async () => {
  let tries = 0;
  const done = {};
  const q = new RapidQueue(
    async (id) => {
      tries++;
      if (tries < 2) throw new Error("network");
      return { id, ok: true };
    },
    { maxAttempts: 3, onDone: (id, r) => (done[id] = r) }
  );
  q.add("x", {});
  await q.whenIdle();
  assert.ok(done.x?.ok, "succeeded after a retry");
  assert.equal(tries, 2);
});
await testAsync("never runs more than the concurrency limit at once", async () => {
  let active = 0;
  let peak = 0;
  const q = new RapidQueue(
    async () => {
      active++;
      peak = Math.max(peak, active);
      await new Promise((r) => setTimeout(r, 5));
      active--;
      return 1;
    },
    { concurrency: 3 }
  );
  for (let n = 0; n < 9; n++) q.add("j" + n, {});
  await q.whenIdle();
  assert.ok(peak <= 3, `peak concurrency was ${peak}`);
});

/* ------------------------------------------------------------------ */
console.log("Auto-numbering (back-to-back runs)");
test("parses every number format, keeping the running part", () => {
  // Year after a slash: running number is before the slash.
  assert.deepEqual(parseNumberParts("A100/26"), { prefix: "A", seq: 100, width: 3, suffix: "/26" });
  assert.deepEqual(parseNumberParts("FN 905/26"), { prefix: "FN ", seq: 905, width: 3, suffix: "/26" });
  assert.deepEqual(parseNumberParts("PBF 361/26"), { prefix: "PBF ", seq: 361, width: 3, suffix: "/26" });
  // Cytology: year in the prefix, running number last.
  assert.deepEqual(parseNumberParts("C26-582"), { prefix: "C26-", seq: 582, width: 3, suffix: "" });
  // Bare number.
  assert.deepEqual(parseNumberParts("906"), { prefix: "", seq: 906, width: 3, suffix: "" });
  assert.equal(parseNumberParts("no digits here"), null);
  assert.equal(parseNumberParts(""), null);
});
test("next number keeps prefix, width and year and carries over", () => {
  assert.equal(nextNumber("A100/26"), "A101/26");
  assert.equal(nextNumber("FN 905/26"), "FN 906/26");
  assert.equal(nextNumber("C26-582"), "C26-583");
  assert.equal(nextNumber("PBF 009/26"), "PBF 010/26"); // zero-padding kept
  assert.equal(nextNumber("99"), "100"); // grows when it has to
  assert.equal(nextNumber("not a number"), null);
});
test("a single starting number expands to itself and counts up from there", () => {
  const list = expandStartingNumbers("FN 906/26");
  assert.deepEqual(list, ["FN 906/26"]);
  assert.equal(numberAt(list, 0), "FN 906/26");
  assert.equal(numberAt(list, 1), "FN 907/26");
  assert.equal(numberAt(list, 4), "FN 910/26");
});
test("a range expands inclusively (en dash, hyphen or 'to')", () => {
  assert.deepEqual(expandStartingNumbers("FN 905–908"), ["FN 905", "FN 906", "FN 907", "FN 908"]);
  assert.deepEqual(expandStartingNumbers("FN 905 - 907"), ["FN 905", "FN 906", "FN 907"]);
  assert.deepEqual(expandStartingNumbers("FN 905 to 906"), ["FN 905", "FN 906"]);
  // A bare end inherits the start's prefix; a matching template fills the year.
  assert.deepEqual(expandStartingNumbers("FN 905–907", "FN 198/26"), ["FN 905/26", "FN 906/26", "FN 907/26"]);
});
test("a comma list keeps exactly those numbers, inheriting a template's prefix/year", () => {
  assert.deepEqual(expandStartingNumbers("905, 907, 910", "FN 198/26"), ["FN 905/26", "FN 907/26", "FN 910/26"]);
  assert.deepEqual(expandStartingNumbers("FN 905/26, FN 909/26"), ["FN 905/26", "FN 909/26"]);
  // After an explicit list is used up, counting continues from the last entry.
  const list = expandStartingNumbers("905, 907, 910", "FN 198/26");
  assert.equal(numberAt(list, 0), "FN 905/26");
  assert.equal(numberAt(list, 2), "FN 910/26");
  assert.equal(numberAt(list, 3), "FN 911/26");
});
test("a lone hyphen inside a cytology number is not read as a range", () => {
  assert.deepEqual(expandStartingNumbers("C26-582"), ["C26-582"]);
  assert.equal(numberAt(expandStartingNumbers("C26-582"), 1), "C26-583");
});
test("an empty start means auto-numbering is off (no numbers at all)", () => {
  assert.deepEqual(expandStartingNumbers(""), []);
  assert.deepEqual(expandStartingNumbers("   "), []);
  assert.equal(numberAt([], 0), null);
});
test("numberAt runs a plain sequence for the whole run", () => {
  const list = expandStartingNumbers("C26-100", "C26-099");
  assert.deepEqual([0, 1, 2, 3].map((i) => numberAt(list, i)), ["C26-100", "C26-101", "C26-102", "C26-103"]);
});
test("a spoken number always overrides the auto number (and needs no check)", () => {
  // Spoke a number: it wins, not flagged to check.
  assert.deepEqual(chooseNumber("FN 910/26", "FN 906/26"), { number: "FN 910/26", autoNumbered: false });
  // No spoken number: the auto number is used and flagged to check.
  assert.deepEqual(chooseNumber(null, "FN 906/26"), { number: "FN 906/26", autoNumbered: true });
  assert.deepEqual(chooseNumber("   ", "FN 906/26"), { number: "FN 906/26", autoNumbered: true });
  // Neither: no number at all, nothing to check.
  assert.deepEqual(chooseNumber(null, null), { number: null, autoNumbered: false });
  assert.deepEqual(chooseNumber("", ""), { number: null, autoNumbered: false });
});

console.log(`\n${passed} passed, ${failed} failed`);
if (failed) process.exitCode = 1;
