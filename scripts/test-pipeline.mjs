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
import { runPipeline } from "../lib/pipeline/pipeline.ts";
import { CHECKER_SYSTEM, CLEANER_SYSTEM, SPLITTER_SYSTEM } from "../lib/pipeline/systemPrompts.ts";
import { matchesPattern } from "../lib/pipeline/biopsy.ts";

const TRANSCRIPTS = [
  "Biopsy B twenty-seven sixteen slash twenty-six. Clinical details gangrene of left third toe. " +
    "Nature of specimen ray amputation specimen third toe. Macroscopy specimen measures two point five " +
    "by two centimetres skin appears grey black and eroded cut section grey brown.",
  "Biopsy B twenty-seven twenty slash twenty-six. Clinical details cholelithiasis. Routine gall bladder, " +
    "length seven, width three, wall thickness zero point three.",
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
      return { labId: lab.id, glossary: lab.glossary ?? [], templates, biopsyPattern: lab.biopsy_pattern, matchDecimals };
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
  };
}

/* ---------- 2. Run both transcripts ---------- */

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

for (const [i, transcript] of TRANSCRIPTS.entries()) {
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
      `matches lab pattern: ${matchesPattern(result.biopsy.number, lab.biopsyPattern)}\n`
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
      "case 2 should show cache_read tokens, which is what most real cases will look like."
  );
}
