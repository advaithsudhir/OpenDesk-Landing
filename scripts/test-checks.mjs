// Self-tests for the plain-code parts of the pipeline. No AI, no database,
// no cost: run them any time.
//
//   npm run test:checks

import assert from "node:assert/strict";
import { checkTemplateUse, fillTemplate, isFillerOnly, recoverUnplacedText, runReportChecks } from "../reportChecks.ts";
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
  assert.deepEqual(r.unassigned, [{ text: "cholelithiasis", reason: "missed by splitter" }]);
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
