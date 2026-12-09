// Quality report from a de-identified export (quality review, Part 1).
//
//   npm run eval:analyze -- "DAD Lab"
//
// Reads private-eval/<lab>/export.json (made by npm run eval:export) and
// writes private-eval/<lab>/report.md: overall accuracy, serious problems
// first, the top recurring problems with short de-identified examples,
// and lab style vs real errors. Both files stay in private-eval/ (git
// ignores it). No network, no database.

import { existsSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { analyseLab, STYLE } from "../lib/eval/analyze.ts";

const labQuery = (process.argv.slice(2).find((a) => !a.startsWith("--")) ?? "").trim();
const includeUnapproved = process.argv.includes("--include-unapproved");
if (!labQuery) {
  console.error('Usage: npm run eval:analyze -- "<lab name>"');
  process.exit(1);
}
const slug = (s) => s.toLowerCase().replace(/[^a-z0-9]+/g, "-");
const root = new URL("../private-eval/", import.meta.url);
const folders = existsSync(root) ? readdirSync(root) : [];
const wanted = slug(labQuery);
const folder = folders.find((f) => f === wanted) ?? folders.find((f) => f.replace(/-/g, "").includes(wanted.replace(/-/g, "")));
if (!folder) {
  console.error(`No export for "${labQuery}" in private-eval/ (found: ${folders.join(", ") || "none"}). Run npm run eval:export first.`);
  process.exit(1);
}
const dir = new URL(`${folder}/`, root);
const x = JSON.parse(readFileSync(new URL("export.json", dir), "utf8"));
const r = analyseLab(x, { includeUnapproved });

const pct = (n, d) => (d ? `${Math.round((100 * n) / d)}%` : "—");
const clip = (s, n = 70) => (s.length > n ? `${s.slice(0, n - 1)}…` : s);
const ex = (e) => `“${clip(e.from || "(nothing)")}” → “${clip(e.to || "(removed)")}”${e.note ? ` (${e.note})` : ""}`;
const STAGE_FOR = {
  mishearing: "speech-to-text",
  "wrong section": "Segmenter",
  "missing text": "Cleaner (dropped dictated words)",
  "extra/invented text": "Cleaner (text not in the dictation)",
  "number/unit change": "see stage per example",
  "negation/laterality change": "see stage per example",
};

const lines = [];
lines.push(`# Quality review: ${x.lab}`, "");
lines.push("De-identified, private. Generated from private-eval/ (never committed).", "");
lines.push("## At a glance", "");
lines.push(`- Cases reviewed: **${r.cases}** (approved: ${r.approvedCases}${r.cases > r.approvedCases ? "; the others are dictated but NOT approved yet, so their text may still change" : ""})`);
lines.push(`- Sections dictated: ${r.sectionsDictated} (typed by hand: ${r.sectionsTyped})`);
lines.push(`- **Approved unchanged: ${r.unchanged} of ${r.sectionsDictated} (${pct(r.unchanged, r.sectionsDictated)})**; punctuation/format only: ${r.formatOnly}`);
lines.push(`- **Words changed per case: ${r.wordsPerCase.toFixed(1)}** on average (words deleted + added by the doctor after the AI)`);
lines.push(
  `- By section: ${Object.entries(r.bySection)
    .map(([k, v]) => `${k} ${pct(v.unchanged, v.dictated)} unchanged (${v.dictated})`)
    .join(" · ")}`
);
lines.push(`- Suggestions: ${r.suggestions.shown} shown, ${r.suggestions.accepted} accepted, ${r.suggestions.moved} moves; lab-wide outcomes: ${Object.entries(r.feedbackByKind).map(([k, v]) => `${k} ${v.accepted} accepted / ${v.kept} kept as said`).join(", ") || "none"}`);
const viaSugg = r.edits.filter((e) => /OpenDesk suggestion/.test(e.note ?? "")).length;
lines.push(`- Edits made by accepting OpenDesk suggestions: ${viaSugg} of ${r.edits.length} (the rest were typed, moved or approved as is by the doctor)`);
lines.push(`- Not placed: ${r.unplaced.total} pieces (${r.unplaced.moved} moved into a section, ${r.unplaced.dismissed} dismissed)`);
lines.push(`- Checks still flagged at approval: ${Object.entries(r.checkTypesAtApproval).map(([k, v]) => `${k} ${v}`).join(", ") || "none"}`, "");

lines.push("## Serious (check first)", "");
if (!r.serious.length) lines.push("None found: no lost “no”, changed side, changed number or invented text in the approved cases.", "");
else {
  lines.push("Lost or added negation, changed side, changed numbers, or text the doctor didn't say. Every one was caught by the doctor before sending.", "");
  for (const e of r.serious) lines.push(`- **${e.category}** (${e.stage}) in ${e.section}, ${e.caseId}: ${ex(e)}`);
  lines.push("");
}

lines.push("## Edits by kind", "");
lines.push("| Kind | Edits | Caused by | Lab style or error |", "|---|---|---|---|");
for (const [k, v] of Object.entries(r.byCategory).sort((a, b) => b[1] - a[1])) {
  lines.push(`| ${k} | ${v} | ${STAGE_FOR[k] ?? "the doctor's own preference"} | ${STYLE.includes(k) ? "lab style" : "error"} |`);
}
lines.push("", `By stage: ${Object.entries(r.byStage).map(([k, v]) => `${k} ${v}`).join(" · ")}`, "");

lines.push("## Top 10 recurring problems", "");
r.recurring.slice(0, 10).forEach((g, i) => {
  lines.push(`${i + 1}. **${g.category}**${g.serious ? " ⚠ serious" : ""}: ${g.cases.size} case(s), ${g.count} time(s); ${STYLE.includes(g.category) ? "lab style" : `error (${g.stage})`}`);
  for (const e of g.examples) lines.push(`   - ${e.section}: ${ex(e)}`);
});
lines.push("");

writeFileSync(new URL("report.md", dir), lines.join("\n"));
console.log(lines.join("\n"));
