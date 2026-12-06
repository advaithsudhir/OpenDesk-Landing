// Self-tests for the plain-code parts of the pipeline. No AI, no database,
// no cost: run them any time.
//
//   npm run test:checks

import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { histopathology, REPORT_TYPES, sectionKeys } from "../config/report-types/index.ts";
import { checkTemplateUse, fillTemplate, isFillerOnly, normaliseDimensions, runReportChecks } from "../reportChecks.ts";
import { MISSING_REASON, resolveAssignments } from "../lib/pipeline/assign.ts";
import { findBiopsyNumber, isBiopsyLeadOnly, removeWordSequence, spokenToId } from "../lib/pipeline/biopsy.ts";
import { segmentTranscript, withoutHint } from "../lib/pipeline/segment.ts";
import { cleanSpecimenLabel, labelIsAutomatic, specimenLabelFrom } from "../lib/pipeline/specimen.ts";
import { ANATOMY_TERMS, buildSttTerms, estimateTokens, MAX_TERM_TOKENS, MAX_TERMS } from "../lib/pipeline/sttTerms.ts";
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
test("the database seed (20261206 migration) matches the config", () => {
  const sql = readFileSync(fileURLToPath(new URL("../supabase/migrations/20261206000000_pipeline_v2.sql", import.meta.url)), "utf8");
  const seeded = [...sql.matchAll(/\('(\w+)', '(\w+)', '([^']+)', (\d+)\)/g)].map((m) => ({ type: m[1], key: m[2], label: m[3], order: Number(m[4]) }));
  for (const rt of Object.values(REPORT_TYPES)) {
    const fromDb = seeded.filter((r) => r.type === rt.id).map(({ key, label, order }) => ({ key, label, order }));
    const fromConfig = rt.sections.map(({ key, label, order }) => ({ key, label, order }));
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
test("grossing keyterms come after the lab's glossary and before anatomy words", () => {
  const terms = buildSttTerms({ templates: [], glossary: ["haemorrhage"] });
  for (const w of ["bit", "firm", "cassettes", "formalin", "cores", "linear", "cystic", "excision"]) assert.ok(terms.includes(w), w);
  assert.ok(terms.indexOf("haemorrhage") < terms.indexOf("bit") && terms.indexOf("excision") < terms.indexOf("toe"));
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
const terms = buildSttTerms(lab);
test("order: biopsy words, templates, glossary, then built-in anatomy; no duplicates", () => {
  assert.deepEqual(terms.slice(0, 2), ["biopsy number", "biopsy"]);
  assert.ok(terms.indexOf("routine gall bladder") < terms.indexOf("cholelithiasis"));
  assert.ok(terms.indexOf("cholelithiasis") < terms.indexOf("toe"));
  assert.equal(terms.filter((t) => t.toLowerCase() === "gall bladder").length, 1);
});
test(`within limits (<= ${MAX_TERMS} terms, <= ${MAX_TERM_TOKENS} estimated tokens)`, () => {
  const big = buildSttTerms({ templates: lab.templates, glossary: Array.from({ length: 150 }, (_, i) => `lab term ${i}`) });
  assert.ok(big.length <= MAX_TERMS);
  assert.ok(big.reduce((n, t) => n + estimateTokens(t), 0) <= MAX_TERM_TOKENS);
  assert.ok(!big.includes(ANATOMY_TERMS.at(-1)), "built-in words are cut first");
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

console.log(`\n${passed} passed, ${failed} failed`);
if (failed) process.exitCode = 1;
