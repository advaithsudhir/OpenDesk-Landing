// Runs the dictation pipeline on two typed transcripts (no audio, no
// speech-to-text) and prints what each step did, every check result, and
// the token usage with an estimated cost per case in rupees.
//
//   npm run test:pipeline
//
// Reads .env.local: ANTHROPIC_API_KEY, AI_MODEL, AI_MODEL_CHECKER, and (to
// load DAD Lab's glossary and templates) NEXT_PUBLIC_SUPABASE_URL and
// SUPABASE_SERVICE_ROLE_KEY. Without the database it falls back to the
// starter glossary and the two example templates. Saves nothing.
//
// This calls the Claude API: each run costs real money (see the estimate
// it prints, typically well under ₹5).

import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { createClient } from "@supabase/supabase-js";
import { PLACED_BY_MEANING, runPipeline } from "../lib/pipeline/pipeline.ts";
import { CHECKER_SYSTEM, CLEANER_SYSTEM, SPLITTER_SYSTEM } from "../lib/pipeline/systemPrompts.ts";
import { matchesPattern } from "../lib/pipeline/biopsy.ts";
import { ANATOMY_TERMS, buildSttTerms } from "../lib/pipeline/sttTerms.ts";

// Each case: a transcript, and checks on the result ([description, passed]).
const section = (r, key) => r.sections.find((s) => s.section_key === key);
const text = (r, key) => section(r, key)?.text ?? "";
const issuesOf = (r, key) => section(r, key)?.check_issues ?? [];
const flagged = (r, key) => !!section(r, key)?.ai_flags.some((f) => f.reason === PLACED_BY_MEANING);

const CASES = [
  {
    transcript:
      "Biopsy B twenty-seven sixteen slash twenty-six. Clinical details gangrene of left third toe. " +
      "Nature of specimen ray amputation specimen third toe. Macroscopy specimen measures two point five " +
      "by two centimetres skin appears grey black and eroded cut section grey brown.",
    checks: (r) => [
      ["biopsy number B2716/26, from the Splitter", r.biopsy.number === "B2716/26" && !r.biopsy.suggested],
      ["nothing in Not placed", r.unassigned.length === 0],
      ["no section needs review", r.sections.every((s) => !s.needs_review)],
      ["no Cleaner flags", r.sections.every((s) => s.ai_flags.length === 0)],
      ["macroscopy: 2.5 × 2.0 cm", text(r, "macroscopy").includes("2.5 × 2.0 cm")],
      ["colours hyphenated: grey-black, grey-brown", /grey-black/.test(text(r, "macroscopy")) && /grey-brown/.test(text(r, "macroscopy"))],
    ],
  },
  {
    transcript:
      "Biopsy B twenty-seven twenty slash twenty-six. Clinical details cholelithiasis. Routine gall bladder, " +
      "length seven, width three, wall thickness zero point three.",
    checks: (r) => [
      ["biopsy number B2720/26", r.biopsy.number === "B2720/26"],
      ["macroscopy: 7 × 3 cm and 0.3 cm (no decimals added)", /7 × 3 cm/.test(text(r, "macroscopy")) && /0\.3 cm/.test(text(r, "macroscopy"))],
      [
        "macroscopy's only issue is 'Blanks not filled: serosa, mucosa, calculi'",
        issuesOf(r, "macroscopy").length === 1 && issuesOf(r, "macroscopy")[0].message === "Blanks not filled: serosa, mucosa, calculi",
      ],
      ["no Checker NUMBER issue for 7 × 3 cm", !issuesOf(r, "macroscopy").some((i) => i.source === "checker")],
      ["clinical details: no flags (cholelithiasis is in the glossary)", (section(r, "clinical_details")?.ai_flags.length ?? 1) === 0],
      ["nothing in Not placed", r.unassigned.length === 0],
    ],
  },
  {
    // The first real phone test, as speech-to-text heard it.
    transcript:
      "C number b 2716 slash 26. Clinical details gangrene of left third two. Nature of specimen ray amputation " +
      "specimen third two. Macroscopy specimen measures two point five by two centimetres skin appears grey black " +
      "and eroded with cut section grey brown.",
    checks: (r) => {
      const clinical = section(r, "clinical_details");
      return [
        // The Splitter may read it itself, or the transcript search suggests it.
        [
          `biopsy number B2716/26 (${r.biopsy.suggested ? "suggested by the search, to confirm" : "read by the Splitter"})`,
          r.biopsy.number === "B2716/26",
        ],
        ["heard as: includes 'b 2716 slash 26'", (r.biopsy.spoken ?? "").includes("b 2716 slash 26")],
        ["biopsy words not left in any section", r.sections.every((s) => !/2716/.test(s.text))],
        ["nothing in Not placed (no 'C number', no filler)", r.unassigned.length === 0],
        ["'third two' kept as heard", /third two/i.test(text(r, "clinical_details"))],
        ["never turned into digits ('3rd 2', '32')", r.sections.every((s) => !/3rd 2|\b32\b/.test(s.text))],
        ["'third two' flagged as possible mishearing", !!clinical?.ai_flags.some((f) => /third two/i.test(f.text) && f.reason === "possible mishearing")],
        ["colours hyphenated: grey-black, grey-brown", /grey-black/.test(text(r, "macroscopy")) && /grey-brown/.test(text(r, "macroscopy"))],
      ];
    },
  },
  {
    // Case 4: a real dictation. Paste the exact "Heard" text from the app
    // below (replacing null) after the next dictation.
    name: "real dictation (psoriasis skin biopsy)",
    transcript: null,
    checks: (r) => [
      ["clinical details: 'Psoriasis.'", text(r, "clinical_details").trim() === "Psoriasis."],
      ["nature of specimen: 'Skin biopsy.'", text(r, "nature_of_specimen").trim() === "Skin biopsy."],
      [
        "macroscopy: 'Skin with underlying soft tissue measuring 1.5 × 1.0 × 1.0 cm. Cut section …'",
        /^Skin with underlying soft tissue measuring 1\.5 × 1\.0 × 1\.0 cm\. Cut section/.test(text(r, "macroscopy").trim()),
      ],
      ["nothing in Not placed", r.unassigned.length === 0],
    ],
  },
  {
    // Case 5: made up, using common Indian dictation habits: few headings,
    // "into" for ×, "centimeter", "C S", "Sections show", "Impression".
    name: "synthetic: Indian dictation habits",
    transcript:
      "Biopsy B twenty-seven thirty slash twenty-six. Known case of psoriasis with itchy scaly plaques for two years. " +
      "Received skin biopsy. Skin with underlying soft tissue measuring 1.5 into one into one centimeter. C S grey white. " +
      "Sections show epidermis with parakeratosis and regular acanthosis. Dermis shows perivascular lymphocytic infiltrate. " +
      "Impression psoriasiform dermatitis consistent with psoriasis.",
    checks: (r) => [
      ["biopsy number B2730/26", r.biopsy.number === "B2730/26"],
      [
        "clinical details placed by meaning: has psoriasis, gently flagged",
        /psoriasis/i.test(text(r, "clinical_details")) && flagged(r, "clinical_details"),
      ],
      ["nature of specimen: 'Skin biopsy.'", text(r, "nature_of_specimen").trim() === "Skin biopsy."],
      [
        "macroscopy: 1.5 × 1.0 × 1.0 cm (no 'into', no 'centimeter')",
        /1\.5 × 1\.0 × 1\.0 cm/.test(text(r, "macroscopy")) && !/into|centimet/i.test(text(r, "macroscopy")),
      ],
      ["macroscopy: 'C S grey white' -> 'Cut section grey-white'", /cut section grey-white/i.test(text(r, "macroscopy"))],
      ["macroscopy placed by meaning, gently flagged", flagged(r, "macroscopy")],
      ["microscopy keeps 'Sections show'", /^Sections show/.test(text(r, "microscopy").trim())],
      ["diagnosis: psoriasiform dermatitis", /psoriasiform dermatitis/i.test(text(r, "diagnosis"))],
      ["the meaning flag is not Needs review", r.sections.every((s) => !s.needs_review)],
      ["nothing in Not placed", r.unassigned.length === 0],
    ],
  },
];
// USD per million tokens (cache write = 5-minute TTL). Check
// https://claude.com/pricing before relying on these.
const PRICES = {
  "claude-sonnet-5-5": { input: 2, output: 10, cacheRead: 0.1, cacheWrite: 2.5 },
  "claude-haiku-5-5": { input: 0.1, output: 0.5, cacheRead: 0.01, cacheWrite: 0.125 },
  "claude-opus-5-5": { input: 4, output: 20, cacheRead: 0.2, cacheWrite: 5 },
};
const USD_INR = Number(process.env.USD_INR) || 88; // assumed rate; set USD_INR to override

const promptsMd = readFileSync(fileURLToPath(new URL("../histo-ai-prompts.md", import.meta.url)), "utf8").replace(
  /\r\n/g,
  "\n"
);

/* ---------- 0. Is lib/pipeline/systemPrompts.ts in sync with the doc? ---------- */

function promptFromDoc(heading) {
  const lines = promptsMd.slice(promptsMd.indexOf(heading)).split("\n");
  const a = lines.indexOf("---");
  const b = lines.indexOf("---", a + 1);
  return lines.slice(a + 1, b).join("\n").trim();
}
for (const [name, heading, code] of [
  ["Splitter", "## 1. Splitter — system prompt", SPLITTER_SYSTEM],
  ["Cleaner", "## 2. Cleaner — system prompt", CLEANER_SYSTEM],
  ["Checker", "## 3. Checker — system prompt", CHECKER_SYSTEM],
]) {
  if (promptFromDoc(heading) !== code.trim()) {
    console.warn(`WARNING: the ${name} prompt in lib/pipeline/systemPrompts.ts differs from histo-ai-prompts.md`);
  }
}

/* ---------- 1. The lab's glossary and templates ---------- */

async function loadLab() {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (url && key) {
    const db = createClient(url, key, { auth: { autoRefreshToken: false, persistSession: false } });
    // "*" so this works before and after the match_decimals migration.
    const { data: lab } = await db.from("labs").select("*").eq("name", "DAD Lab").maybeSingle();
    const { data: templates, error } = lab
      ? await db.from("section_templates").select("id, name, trigger_phrases, section_key, body").eq("lab_id", lab.id)
      : { data: null, error: true };
    if (lab && !error) {
      const matchDecimals = lab.match_decimals ?? true;
      console.log(
        `Lab: DAD Lab from the database (${lab.glossary?.length ?? 0} glossary terms, ${templates.length} templates, ` +
          `match_decimals: ${"match_decimals" in lab ? matchDecimals : "not set yet (run the 20261203 migration), using true"})\n`
      );
      return { labId: lab.id, glossary: lab.glossary ?? [], templates, biopsyPattern: lab.biopsy_pattern, matchDecimals, headingWords: lab.heading_words ?? {} };
    }
  }
  console.log("Lab: database not available (or migration not run yet) — using the starter glossary and example templates\n");
  const block = promptsMd.slice(promptsMd.search(/^#+ .*Starter glossary/im)).match(/```[^\n]*\n([\s\S]*?)```/);
  return {
    labId: "test",
    glossary: block ? block[1].split("\n").map((t) => t.trim()).filter(Boolean) : [],
    templates: [
      {
        id: "example-gb",
        name: "Routine gall bladder (example)",
        trigger_phrases: ["routine gall bladder"],
        section_key: "macroscopy",
        body: "Gall bladder measuring [length] × [width] cm. Serosa is [serosa]. Wall thickness [wall thickness] cm. Mucosa is [mucosa]. [calculi].",
      },
      {
        id: "example-appendix",
        name: "Routine appendix (example)",
        trigger_phrases: ["routine appendix"],
        section_key: "macroscopy",
        body: "Appendix measuring [length] cm in length and [diameter] cm in diameter. Serosa is [serosa]. Cut section shows [cut section].",
      },
    ],
    biopsyPattern: "^B\\d{3,5}/\\d{2}$",
    matchDecimals: true,
    headingWords: {},
  };
}

/* ---------- 2. Run the cases ---------- */

const line = (c = "─") => console.log(c.repeat(78));
const show = (label, value) => console.log(`${label}:\n${JSON.stringify(value, null, 2)}\n`);

function cost(u) {
  const p = PRICES[u.model] ?? Object.entries(PRICES).find(([k]) => u.model.startsWith(k))?.[1];
  if (!p) return null;
  return (
    (u.input_tokens * p.input + u.output_tokens * p.output + u.cache_read_tokens * p.cacheRead + u.cache_write_tokens * p.cacheWrite) /
    1e6
  );
}

const lab = await loadLab();
const totals = [];
const failures = [];

const keyterms = buildSttTerms(lab);
console.log(
  `Speech keyterms for this lab: ${keyterms.length} (${keyterms.filter((t) => ANATOMY_TERMS.includes(t)).length} built-in anatomy words fit)\n`
);

const pending = [];
for (const [i, { name, transcript, checks }] of CASES.entries()) {
  if (!transcript) {
    line("═");
    console.log(`CASE ${i + 1}${name ? ` (${name})` : ""}: WAITING FOR TRANSCRIPT — paste the real "Heard" text into scripts/test-pipeline.mjs`);
    pending.push(i + 1);
    continue;
  }
  line("═");
  console.log(`CASE ${i + 1}\n${transcript}`);
  line("═");

  let result;
  try {
    result = await runPipeline({ transcript, lab, mode: "replace", sectionKey: null, currentSection: null, existing: {} });
  } catch (err) {
    console.error(`Pipeline failed: ${err.message}`);
    if (err.usage?.length) console.table(err.usage);
    process.exitCode = 1;
    continue;
  }

  show("SPLITTER OUTPUT", result.debug.splitter);
  console.log(
    `Biopsy number: ${result.biopsy.number ?? "(not clear)"}  ` +
      `matches lab pattern: ${matchesPattern(result.biopsy.number, lab.biopsyPattern)}` +
      (result.biopsy.suggested ? `  — SUGGESTED, please confirm — heard as: "${result.biopsy.spoken}"` : "") +
      "\n"
  );
  show("NOT PLACED (after recoverUnplacedText, template checks and Cleaner 'misplaced')", result.unassigned);

  for (const s of result.sections) {
    line();
    console.log(`SECTION ${s.section_key}   ${s.needs_review ? "⚠ NEEDS REVIEW" : "✓ Ready"}`);
    console.log(`  heard:   ${s.raw_transcript}`);
    console.log(`  cleaned: ${s.text}`);
    if (s.ai_flags.length) show("  Cleaner flags", s.ai_flags);
    if (s.check_issues.length) show("  Issues (Checker / code checks / Splitter / templates)", s.check_issues);
    else console.log("  Checker ok, code checks passed.\n");
  }
  line();

  console.log("CHECKS");
  for (const [label, ok] of checks(result)) {
    console.log(`  ${ok ? "✓" : "✗"} ${label}`);
    if (!ok) failures.push(`case ${i + 1}: ${label}`);
  }
  console.log();

  console.log("TOKEN USAGE");
  console.table(
    result.usage.map((u) => ({
      step: u.step,
      model: u.model,
      input: u.input_tokens,
      output: u.output_tokens,
      cache_read: u.cache_read_tokens,
      cache_write: u.cache_write_tokens,
      "₹": cost(u) === null ? "no price" : (cost(u) * USD_INR).toFixed(3),
    }))
  );
  const usd = result.usage.reduce((sum, u) => sum + (cost(u) ?? 0), 0);
  totals.push(usd);
  console.log(`Estimated AI cost for this case: ₹${(usd * USD_INR).toFixed(2)} ($${usd.toFixed(4)})\n`);
}

if (totals.length) {
  const avg = totals.reduce((a, b) => a + b, 0) / totals.length;
  console.log(
    `Average estimated AI cost per case: ₹${(avg * USD_INR).toFixed(2)} at ₹${USD_INR}/USD.\n` +
      "Not included: speech-to-text (no audio here). Case 1 usually pays to write the prompt cache;\n" +
      "later cases should show cache_read tokens, which is what most real cases will look like."
  );
}

if (pending.length) console.log(`\nWaiting for transcript: case ${pending.join(", ")} (not run, not counted as failed).`);
console.log(failures.length ? `\n${failures.length} check(s) failed:\n  ${failures.join("\n  ")}` : "\nAll checks passed.");
if (failures.length) process.exitCode = 1;
