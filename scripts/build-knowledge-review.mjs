// Writes config/knowledge/histopathology/knowledge-pack-review.md from the
// knowledge pack, so a pathologist can skim and correct it.
//
//   npm run knowledge:review          write the file
//   (npm run test:checks fails if the file is out of date)

import { writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import * as pack from "../config/knowledge/histopathology/index.ts";

export function renderReview() {
  const lines = [];
  const h = (t) => lines.push("", `## ${t}`, "");
  lines.push(
    "# Histopathology knowledge pack — for review",
    "",
    `**Status: ${pack.KNOWLEDGE_PACK_STATUS.toUpperCase()}** (version ${pack.KNOWLEDGE_PACK_VERSION}). Written from general medical knowledge, in our own words. Please correct anything wrong or missing in \`config/knowledge/histopathology/index.ts\` and run \`npm run knowledge:review\` again.`,
    "",
    "The app uses this pack only to recognise and spell words, to place dictated text in the right section, and to raise suggestions and speech-to-text keyterms. It never adds a finding or a word the doctor didn't say.",
    "",
    "_This file is generated; edit the pack, not this file._"
  );

  h("Specimen types");
  lines.push("| Specimen | Also said as | Usual sites | Usually described as |", "|---|---|---|---|");
  for (const s of pack.SPECIMEN_TYPES) {
    lines.push(`| ${s.type} | ${s.aliases.filter((a) => a !== s.type).join(", ") || "—"} | ${s.typicalSites.join(", ")} | ${s.describedAs} |`);
  }

  h("Anatomical sites");
  for (const s of pack.SITES) lines.push(`- **${s.site}**: ${s.aliases.join(", ")}`);
  lines.push("", `Laterality and position words: ${pack.LATERALITY.join(", ")}.`);

  h("Grossing phrases (macroscopy)");
  lines.push(pack.GROSSING_PHRASES.map((p) => `"${p}"`).join(", "));

  h("Microscopy phrases");
  lines.push(pack.MICROSCOPY_PHRASES.map((p) => `"${p}"`).join(", "));

  h("Diagnosis names by site");
  for (const [site, names] of Object.entries(pack.DIAGNOSES_BY_SITE)) lines.push(`- **${site}**: ${names.join(", ")}`);

  h("Likely speech-to-text mishearings (become suggestions, never automatic changes)");
  lines.push("| When the text has… | Suggest | Why |", "|---|---|---|");
  for (const m of pack.MISHEARINGS) {
    const shown = m.pattern.replace(/\\b/g, "").replace(/\(\?:/g, "(").replace(/\\\\/g, "\\");
    lines.push(`| \`${shown}\` | ${m.suggestion} | ${m.reason} |`);
  }

  h("Speech-to-text keyterms from the pack (in order; cut to the provider's limit after the lab's own words)");
  lines.push([...new Set(pack.packKeyterms())].join(", "));
  return lines.join("\n") + "\n";
}

export const REVIEW_PATH = fileURLToPath(new URL("../config/knowledge/histopathology/knowledge-pack-review.md", import.meta.url));

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  writeFileSync(REVIEW_PATH, renderReview());
  console.log(`Wrote ${REVIEW_PATH}`);
}
