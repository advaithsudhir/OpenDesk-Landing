// Self-tests for the plain-code parts of the pipeline. No AI, no database,
// no cost: run them any time.
//
//   npm run test:checks

import assert from "node:assert/strict";
import {
  checkTemplateUse,
  fillTemplate,
  isFillerOnly,
  likelySectionFor,
  normaliseDimensions,
  recoverUnplacedText,
  runReportChecks,
} from "../reportChecks.ts";
import { findBiopsyNumber, isBiopsyLeadOnly, removeWordSequence, spokenToId } from "../lib/pipeline/biopsy.ts";
import { cleanSpecimenLabel, labelIsAutomatic, specimenLabelFrom } from "../lib/pipeline/specimen.ts";
import { ANATOMY_TERMS, buildSttTerms, estimateTokens, MAX_TERM_TOKENS, MAX_TERMS } from "../lib/pipeline/sttTerms.ts";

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
    console.log(`  ✗ ${name}\n      ${err.message.split("\n").join("\n      ")}`);
  }
}

console.log("1. Biopsy number search");
test("phone mishearing: 'C number b 2716 slash 26' -> B2716/26", () => {
  const g = findBiopsyNumber("C number b 2716 slash 26. Clinical details gangrene of left third two.", DAD_PATTERN);
  assert.equal(g?.number, "B2716/26");
  assert.equal(g?.heard, "C number b 2716 slash 26.");
  assert.equal(g?.core, "b 2716 slash 26.");
});
test("spoken in pairs: 'B twenty-seven sixteen slash twenty-six' -> B2716/26", () => {
  assert.equal(findBiopsyNumber("Biopsy B twenty-seven sixteen slash twenty-six. Clinical details", DAD_PATTERN)?.number, "B2716/26");
});
test("'twenty-seven twenty' -> 2720", () => {
  assert.equal(spokenToId(["B", "twenty", "seven", "twenty", "slash", "twenty", "six"]), "B2720/26");
});
test("already written: 'biopsy number B2716/26' -> B2716/26", () => {
  assert.equal(findBiopsyNumber("biopsy number B2716/26 clinical details", DAD_PATTERN)?.number, "B2716/26");
});
test("measurements are not biopsy numbers", () => {
  assert.equal(findBiopsyNumber("specimen measures two point five by two centimetres, 7 by 3", DAD_PATTERN), null);
});
test("no pattern, no guess", () => {
  assert.equal(findBiopsyNumber("b 2716 slash 26", null), null);
});
test("leftover lead words ('C number', 'biopsy number') are recognised; a lone 'no' is not", () => {
  for (const t of ["C number", "biopsy number", "biopsy no.", "number"]) assert.equal(isBiopsyLeadOnly(t), true, t);
  for (const t of ["no", "C", "no evidence", "number of nodes"]) assert.equal(isBiopsyLeadOnly(t), false, t);
});
test("removeWordSequence takes the heard words out of 'Not placed' text", () => {
  assert.equal(removeWordSequence("C number b 2716 slash 26. gangrene", "C number b 2716 slash 26."), "gangrene");
  assert.equal(removeWordSequence("gangrene of toe", "b 2716 slash 26"), null);
});

console.log("2. Speech keyterms");
const lab = {
  templates: [{ trigger_phrases: ["routine gall bladder"] }, { trigger_phrases: ["routine appendix"] }],
  glossary: ["haemorrhage", "Gall Bladder", "cholelithiasis"],
};
const terms = buildSttTerms(lab);
test("starts with 'biopsy number' and 'biopsy'", () => assert.deepEqual(terms.slice(0, 2), ["biopsy number", "biopsy"]));
test("lab templates and glossary come before built-in anatomy words", () => {
  assert.ok(terms.indexOf("routine gall bladder") < terms.indexOf("cholelithiasis"));
  assert.ok(terms.indexOf("cholelithiasis") < terms.indexOf("toe"));
});
test("anatomy words included: toe, great toe, ray amputation, lymph node", () => {
  for (const t of ["toe", "great toe", "ray amputation", "lymph node"]) assert.ok(terms.includes(t), t);
});
test("no duplicates ('Gall Bladder' from the glossary, 'gall bladder' built-in)", () => {
  assert.equal(terms.filter((t) => t.toLowerCase() === "gall bladder").length, 1);
});
test(`within limits (<= ${MAX_TERMS} terms, <= ${MAX_TERM_TOKENS} estimated tokens) even with a big glossary`, () => {
  const big = buildSttTerms({ templates: lab.templates, glossary: Array.from({ length: 150 }, (_, i) => `lab term ${i}`) });
  assert.ok(big.length <= MAX_TERMS);
  assert.ok(big.reduce((n, t) => n + estimateTokens(t), 0) <= MAX_TERM_TOKENS);
  assert.ok(big.includes("biopsy number") && big.includes("routine gall bladder"));
  assert.ok(!big.includes(ANATOMY_TERMS.at(-1)), "built-in words are cut first");
});

console.log("4. Decimal rule (code checks compare values)");
test("'seven by three centimetres' -> '7 × 3 cm' passes", () => assert.equal(runReportChecks("seven by three centimetres", "7 × 3 cm").ok, true));
test("'two point five by two' -> '2.5 × 2.0 cm' passes", () => assert.equal(runReportChecks("two point five by two centimetres", "2.5 × 2.0 cm").ok, true));
test("'seven by three' -> '7 × 4 cm' fails", () => assert.equal(runReportChecks("seven by three centimetres", "7 × 4 cm").ok, false));

console.log("3. 'into' between numbers means × (code number checks)");
test("'1.5 into one into one centimeter' -> '1.5 × 1.0 × 1.0 cm' passes", () =>
  assert.equal(runReportChecks("1.5 into one into one centimeter", "1.5 × 1.0 × 1.0 cm").ok, true));
test("'1.5 into one into one' -> '1.5 × 1.0 × 2.0 cm' fails", () =>
  assert.equal(runReportChecks("1.5 into one into one centimeter", "1.5 × 1.0 × 2.0 cm").ok, false));
test("'2 x 3 cms' and '2 by 3' -> '2 × 3 cm' pass", () => {
  assert.equal(runReportChecks("2 x 3 cms", "2 × 3 cm").ok, true);
  assert.equal(runReportChecks("two by three centimetres", "2 × 3 cm").ok, true);
});
test("normaliseDimensions: only between numbers", () => {
  assert.equal(normaliseDimensions("1.5 into 1 into 1 cm"), "1.5 × 1 × 1 cm");
  assert.equal(normaliseDimensions("infiltrating into the dermis"), "infiltrating into the dermis");
});

console.log("Heading words");
const splitWith = (commands, extra = []) =>
  recoverUnplacedText(commands.join(" ") + " text", { sections: { macroscopy: "text" }, unassigned: [], commands_removed: commands }, [], extra);
test("new label headings are accepted: gross examination, histology, opinion, conclusion, complaint, sample", () => {
  const r = splitWith(["Gross examination", "Histology", "Opinion", "Conclusion", "Complaint", "Sample"]);
  assert.equal(r.unassigned.length, 0, JSON.stringify(r.unassigned));
});
test("sentence-start headings ('Sections show') may not be removed: they go back to Not placed", () => {
  const r = splitWith(["Sections show"]);
  assert.deepEqual(r.unassigned.map((u) => u.text), ["Sections show"]);
});
test("a lab's own heading words are accepted", () => {
  assert.equal(splitWith(["Grossing notes"]).unassigned.length, 1);
  assert.equal(splitWith(["Grossing notes"], ["grossing notes"]).unassigned.length, 0);
});

console.log("4. No duplicate 'Not placed' text");
test("false start: 'skin with underlying skin with underlying soft tissue' adds nothing extra", () => {
  const r = recoverUnplacedText("macroscopy skin with underlying skin with underlying soft tissue measuring 1.5 cm", {
    sections: {},
    unassigned: [{ text: "skin with underlying soft tissue measuring 1.5 cm", reason: "no section name said" }],
    commands_removed: ["macroscopy"],
  });
  assert.deepEqual(r.unassigned.map((u) => u.text), ["skin with underlying soft tissue measuring 1.5 cm"]);
});
test("words already inside a Not placed item are not added again", () => {
  const r = recoverUnplacedText("skin with underlying fat. cut section grey. skin with underlying", {
    sections: { macroscopy: "cut section grey." },
    unassigned: [{ text: "skin with underlying fat.", reason: "no section name said" }],
    commands_removed: [],
  });
  assert.equal(r.unassigned.length, 1, JSON.stringify(r.unassigned));
});
test("but a phrase said twice far apart is still recovered if one copy was dropped", () => {
  const r = recoverUnplacedText("Microscopy no evidence of malignancy. Diagnosis no evidence of malignancy.", {
    sections: { microscopy: "no evidence of malignancy." },
    unassigned: [],
    commands_removed: ["Microscopy", "Diagnosis"],
  });
  assert.deepEqual(r.unassigned.map((u) => u.text), ["no evidence of malignancy."]);
});

console.log("5. Likely section for 'Not placed' text");
test("the section holding the words said just before it", () => {
  const t = "Macroscopy skin with soft tissue measuring 2 cm. grey white. Microscopy sections show dermis";
  const sections = { macroscopy: "skin with soft tissue measuring 2 cm.", microscopy: "sections show dermis" };
  assert.equal(likelySectionFor(t, "grey white.", sections), "macroscopy");
});

console.log("5. No filler in 'Not placed'");
test("filler only: 'with', 'and the', 'um,', 'of.'", () => {
  for (const t of ["with", "and the", "um,", "of.", "  a  "]) assert.equal(isFillerOnly(t), true, t);
});
test("meaningful: 'no', 'not', 'right', 'grey brown', 'with ulceration'", () => {
  for (const t of ["no", "not", "right", "left", "grey brown", "with ulceration"]) assert.equal(isFillerOnly(t), false, t);
});

console.log("6. Specimen label");
test("first sentence, no trailing punctuation", () => {
  assert.equal(specimenLabelFrom("Ray amputation specimen, 3rd toe."), "Ray amputation specimen, 3rd toe");
  assert.equal(specimenLabelFrom("Gall bladder. Received in formalin."), "Gall bladder");
});
test("at most 40 characters, cut at a word", () => {
  const label = specimenLabelFrom("Wide local excision of skin and subcutaneous tissue from the left forearm");
  assert.ok(label.length <= 40, label);
  assert.equal(label, "Wide local excision of skin and");
});
test("typed labels are cleaned too", () => assert.equal(cleanSpecimenLabel("  appendix;  "), "Appendix"));
test("follows Nature of specimen unless the doctor typed their own", () => {
  assert.equal(labelIsAutomatic("Ray amputation specimen, 3rd toe", "Ray amputation specimen, 3rd toe."), true);
  assert.equal(labelIsAutomatic("", "anything"), true);
  assert.equal(labelIsAutomatic("Toe (Dr R)", "Ray amputation specimen, 3rd toe."), false);
});

console.log("Earlier checks (regression)");
test("Splitter guard puts dropped words in 'Not placed'", () => {
  const r = recoverUnplacedText("macroscopy gall bladder cholelithiasis", {
    sections: { macroscopy: "gall bladder" },
    unassigned: [],
    commands_removed: ["macroscopy"],
  });
  assert.deepEqual(r.unassigned, [{ text: "cholelithiasis", reason: "left out when splitting" }]);
});
test("template fill keeps unfilled blanks visible", () => {
  const f = fillTemplate("Measuring [length] × [width] cm. Serosa is [serosa].", [
    { blank: "length", value: "seven" },
    { blank: "width", value: "three" },
  ]);
  assert.equal(f.text, "Measuring seven × three cm. Serosa is [serosa].");
  assert.deepEqual(f.unfilled, ["serosa"]);
});
test("template value that wasn't said is caught", () => {
  const u = checkTemplateUse("routine gall bladder length seven", ["routine gall bladder"], ["length", "serosa"], [
    { blank: "length", value: "seven" },
    { blank: "serosa", value: "congested" },
  ]);
  assert.deepEqual(u.invented, ["congested"]);
});

console.log(`\n${passed} passed, ${failed} failed`);
if (failed) process.exitCode = 1;
