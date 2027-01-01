// Runs the dictation pipeline (v2) on typed transcripts (no audio, no
// speech-to-text) and prints what each step did: segments, the Segmenter's
// assignments, cleaned sections, suggestions, every check, and the token
// usage with an estimated cost per case in rupees.
//
//   npm run test:pipeline
//
// Reads .env.local: ANTHROPIC_API_KEY, AI_MODEL, AI_MODEL_CHECKER, and (to
// load DAD Lab's glossary and templates) NEXT_PUBLIC_SUPABASE_URL and
// SUPABASE_SERVICE_ROLE_KEY. Without the database it falls back to the
// starter glossary and the two example templates. Saves nothing.
//
// This calls the Claude API: each run costs real money (see the estimate
// it prints, typically ₹5–10 for all cases).

import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { createClient } from "@supabase/supabase-js";
import { fluidCytology, fnac, histopathology, papSmear, peripheralSmear } from "../config/report-types/index.ts";
import { matchesPattern } from "../lib/pipeline/biopsy.ts";
import { runPipeline } from "../lib/pipeline/pipeline.ts";
import { buildSttTerms } from "../lib/pipeline/sttTerms.ts";
import { packKeyterms } from "../config/knowledge/histopathology/index.ts";
import { CHECKER_SYSTEM, CLEANER_SYSTEM, SEGMENTER_SYSTEM } from "../lib/pipeline/systemPrompts.ts";

// Each case: a transcript, and checks on the result ([description, passed]).
const section = (r, key) => r.sections.find((s) => s.section_key === key);
const text = (r, key) => section(r, key)?.text ?? "";
const issuesOf = (r, key) => section(r, key)?.check_issues ?? [];
const suggestionsOf = (r, key, kind) => (section(r, key)?.suggestions ?? []).filter((s) => !kind || s.kind === kind);
const allSuggestions = (r) => r.sections.flatMap((s) => s.suggestions);
const wordSuggestions = (r) => allSuggestions(r).filter((s) => s.kind === "possible_mishearing" || s.kind === "term");

const CASES = [
  {
    name: "headings said",
    transcript:
      "Biopsy B twenty-seven sixteen slash twenty-six. Clinical details gangrene of left third toe. " +
      "Nature of specimen ray amputation specimen third toe. Macroscopy specimen measures two point five " +
      "by two centimetres skin appears grey black and eroded cut section grey brown.",
    checks: (r) => [
      ["biopsy number B2716/26, from the Segmenter", r.biopsy.number === "B2716/26" && !r.biopsy.suggested],
      ["nothing in Not placed", r.unassigned.length === 0],
      ["no section needs review", r.sections.every((s) => !s.needs_review)],
      ["no word suggestions (nothing uncertain)", wordSuggestions(r).length === 0],
      ["macroscopy: 2.5 × 2.0 cm", text(r, "macroscopy").includes("2.5 × 2.0 cm")],
      ["colours hyphenated: grey-black, grey-brown", /grey-black/.test(text(r, "macroscopy")) && /grey-brown/.test(text(r, "macroscopy"))],
    ],
  },
  {
    name: "template",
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
      [
        "a 'fill in' suggestion for each blank: serosa, mucosa, calculi",
        suggestionsOf(r, "macroscopy", "template_blank").map((s) => s.current_text).join(" ") === "[serosa] [mucosa] [calculi]",
      ],
      ["clinical details: no word suggestions (cholelithiasis is in the glossary)", suggestionsOf(r, "clinical_details").filter((s) => s.kind !== "placement").length === 0],
      ["nothing in Not placed", r.unassigned.length === 0],
    ],
  },
  {
    name: "phone test: 'C number' and 'third two' (low-confidence 'two')",
    transcript:
      "C number b 2716 slash 26. Clinical details gangrene of left third two. Nature of specimen ray amputation " +
      "specimen third two. Macroscopy specimen measures two point five by two centimetres skin appears grey black " +
      "and eroded with cut section grey brown.",
    lowConfidence: [{ word: "two.", confidence: 0.41 }],
    checks: (r) => {
      const mishear = suggestionsOf(r, "clinical_details", "possible_mishearing").find((s) => /third two/i.test(s.current_text));
      return [
        [`biopsy number B2716/26 (${r.biopsy.suggested ? "suggested by the search, to confirm" : "read by the Segmenter"})`, r.biopsy.number === "B2716/26"],
        ["biopsy words not left in any section", r.sections.every((s) => !/2716/.test(s.text))],
        ["nothing in Not placed (no 'C number')", r.unassigned.length === 0],
        ["text keeps 'third two' (suggestions don't change the text)", /third two/i.test(text(r, "clinical_details"))],
        ["a suggestion: 'third two' → '… toe'", !!mishear && /toe/i.test(mishear.suggested_text)],
        ["never turned into digits ('3rd 2', '32')", r.sections.every((s) => !/3rd 2|\b32\b/.test(s.text))],
        ["colours hyphenated: grey-black, grey-brown", /grey-black/.test(text(r, "macroscopy")) && /grey-brown/.test(text(r, "macroscopy"))],
      ];
    },
  },
  {
    // A real dictation. Paste the exact "Heard" text from the app below
    // (replacing null) after the next dictation.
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
    name: "synthetic: Indian dictation habits",
    transcript:
      "Biopsy B twenty-seven thirty slash twenty-six. Known case of psoriasis with itchy scaly plaques for two years. " +
      "Received skin biopsy. Skin with underlying soft tissue measuring 1.5 into one into one centimeter. C S grey white. " +
      "Sections show epidermis with parakeratosis and regular acanthosis. Dermis shows perivascular lymphocytic infiltrate. " +
      "Impression psoriasiform dermatitis consistent with psoriasis.",
    checks: (r) => [
      ["biopsy number B2730/26", r.biopsy.number === "B2730/26"],
      ["clinical details: psoriasis history", /psoriasis/i.test(text(r, "clinical_details"))],
      ["nature of specimen: 'Skin biopsy.'", text(r, "nature_of_specimen").trim() === "Skin biopsy."],
      ["macroscopy: 1.5 × 1.0 × 1.0 cm (no 'into', no 'centimeter')", /1\.5 × 1\.0 × 1\.0 cm/.test(text(r, "macroscopy")) && !/into|centimet/i.test(text(r, "macroscopy"))],
      ["macroscopy: 'C S grey white' -> 'Cut section grey-white'", /cut section grey-white/i.test(text(r, "macroscopy"))],
      ["microscopy keeps 'Sections show'", /^Sections show/.test(text(r, "microscopy").trim())],
      ["diagnosis: psoriasiform dermatitis", /psoriasiform dermatitis/i.test(text(r, "diagnosis"))],
      ["nothing in Not placed", r.unassigned.length === 0],
    ],
  },
  {
    name: "no headings at all",
    transcript:
      "psoriasis. skin biopsy. skin with underlying soft tissue measuring 1.5 into one into one centimeter. cut section grey white.",
    checks: (r) => [
      ["clinical details: 'Psoriasis.'", text(r, "clinical_details").trim() === "Psoriasis."],
      ["nature of specimen: 'Skin biopsy.'", text(r, "nature_of_specimen").trim() === "Skin biopsy."],
      [
        "macroscopy: 'Skin with underlying soft tissue measuring 1.5 × 1.0 × 1.0 cm. Cut section grey-white.'",
        /^Skin with underlying soft tissue measuring 1\.5 × 1\.0 × 1\.0 cm\. Cut section grey-white\.?$/i.test(text(r, "macroscopy").trim()),
      ],
      ["nothing in Not placed", r.unassigned.length === 0],
      ["suggestions present for the uncertain parts (placed by meaning)", allSuggestions(r).some((s) => s.kind === "placement")],
    ],
  },
  // Cases 7–9: the made-up test cases dictated on the Vercel preview
  // (no real patient data). Transcripts = what speech-to-text heard, from
  // the database; the biopsy-number words and heading words were stripped
  // there, so those parts are reconstructed.
  {
    name: "B999/26 day 1 (real test)",
    transcript:
      "Biopsy number B 999 slash 26. Pain and swelling over the right third toe for six months. Excision biopsy of right " +
      "third toe swelling received in formalin, a single gray white soft tissue, but measuring two into 1.5 into one " +
      "centimeter. Cut section shows a gray white foam area with a small cystic space, and the tissues are metered into cassette.",
    checks: (r) => [
      ["biopsy number B999/26", r.biopsy.number === "B999/26"],
      ["clinical details: 'right third toe' (ordinal in words) and the 6 months", /right third toe/i.test(text(r, "clinical_details")) && /\b(6|six) months/i.test(text(r, "clinical_details"))],
      ["nature of specimen: 'Excision biopsy of right third toe swelling'", /^Excision biopsy of right third toe swelling\.?$/i.test(text(r, "nature_of_specimen").trim())],
      ["macroscopy starts 'Received in formalin'", /^Received in formalin/i.test(text(r, "macroscopy").trim())],
      ["macroscopy: 2.0 × 1.5 × 1.0 cm", text(r, "macroscopy").includes("2.0 × 1.5 × 1.0 cm")],
      ["never '3rd'", r.sections.every((s) => !/3rd/.test(s.text))],
      ["suggestion: 'but' → 'bit'", wordSuggestions(r).some((s) => /\bbut\b/i.test(s.current_text) && /\bbit\b/i.test(s.suggested_text))],
      ["suggestion: 'foam' → 'firm'", wordSuggestions(r).some((s) => /foam/i.test(s.current_text) && /firm/i.test(s.suggested_text))],
      // "two" or "2": both are the right fix (accepting a digit is then checked against the dictation).
      ["suggestion: 'into cassette' → 'two'", wordSuggestions(r).some((s) => /into/i.test(s.current_text) && /\b(two|2)\b/i.test(s.suggested_text))],
      ["'into cassette' never turned into a number or '×' in the text", !/×\s*cassette|\d\s*cassette/i.test(text(r, "macroscopy"))],
      ["nothing in Not placed", r.unassigned.length === 0],
    ],
  },
  {
    name: "B999/26 day 2, recorded into the existing case (real test)",
    followUp: true,
    transcript:
      "Section shows a cyst lined by stratified squamous epithelium filled with laminated keratin. The cyst wall shows " +
      "mild chronic inflammation. No atypia. No evidence of malignancy. Epidermal inclusion cyst, right third toe.",
    checks: (r, before) => [
      ["microscopy has 'No atypia' and 'No evidence of malignancy'", /No atypia/i.test(text(r, "microscopy")) && /No evidence of malignancy/i.test(text(r, "microscopy"))],
      ["diagnosis: 'Epidermal inclusion cyst, right third toe.'", text(r, "diagnosis").trim() === "Epidermal inclusion cyst, right third toe."],
      ["grossing sections untouched", ["clinical_details", "nature_of_specimen", "macroscopy"].every((k) => !section(r, k))],
      ["no suggestion moves anything into a grossing section", !allSuggestions(r).some((s) => ["clinical_details", "nature_of_specimen", "macroscopy"].includes(s.target_section ?? ""))],
      ["the grossing texts are still day 1's", ["clinical_details", "nature_of_specimen", "macroscopy"].every((k) => (before[k] ?? "") !== "" || k === "nature_of_specimen")],
      ["nothing in Not placed", r.unassigned.length === 0],
    ],
  },
  {
    name: "B998/26 (real test)",
    transcript:
      "Biopsy number B 998 slash 26. Clinical details. lump in left breast, two one specimen. Core biopsy, left breast. " +
      "Macroscope received multiple gray white linear codes. The largest measurement measuring 1.2 centimeter, pass " +
      "through the next cassette, all embedded in one cassette.",
    checks: (r) => [
      ["biopsy number B998/26", r.biopsy.number === "B998/26"],
      ["clinical details: 'Lump in left breast', keeps the 'two', no 'specimen'", /Lump in left breast/i.test(text(r, "clinical_details")) && /\b(two|2)\b/i.test(text(r, "clinical_details")) && !/specimen/i.test(text(r, "clinical_details"))],
      ["clinical details: a suggestion on the odd 'two one'", suggestionsOf(r, "clinical_details").some((s) => s.kind !== "placement")],
      ["nature of specimen: 'Core biopsy, left breast.'", text(r, "nature_of_specimen").trim() === "Core biopsy, left breast."],
      ["macroscopy doesn't start with a heading word", !/^Macroscop/i.test(text(r, "macroscopy").trim())],
      ["macroscopy: 1.2 cm", /1\.2 cm/.test(text(r, "macroscopy"))],
      ["no invented wording ('processed', 'one specimen')", r.sections.every((s) => !/processed|one specimen/i.test(s.text))],
      [
        "'pass through the next cassette' is Not placed or has a suggestion",
        r.unassigned.some((u) => /pass/i.test(u.text)) || allSuggestions(r).some((s) => /pass/i.test(s.current_text)),
      ],
      ["'codes' → 'cores' suggested (or written as heard 'cores')", /cores/i.test(text(r, "macroscopy")) || wordSuggestions(r).some((s) => /codes/i.test(s.current_text))],
    ],
  },
  {
    // Histopathology (made-up). Exercises the Dec-2026 testing fixes: patient
    // line removed for histo too; gross content under a misheard "Microscopy"
    // heading moved back to Macroscopy; "Sections show" subject kept; a split
    // compound term; and TNM staging formatting.
    name: "histopathology fixes (made-up): patient strip, gross→macro, subject, compound, TNM",
    transcript:
      "Patient name Ramesh Kumar, 54 years, male. Clinical details ulceroproliferative growth in the sigmoid colon. " +
      "Received colectomy specimen. Microscopy multiple grey-white linear cores, the largest measuring 1.2 centimeter, all embedded. " +
      "Sections show an ulcerative proliferative tumour infiltrating the muscle. " +
      "Final diagnosis adenocarcinoma of colon, staged as PT3N1B.",
    checks: (r) => [
      ["patient details removed; the name never reaches the report", r.patientRemoved === true && r.sections.every((s) => !/ramesh/i.test(s.text))],
      ["clinical details keeps 'ulceroproliferative' as one word", /ulceroproliferative/i.test(text(r, "clinical_details"))],
      ["gross cores moved to Macroscopy (1.2 cm, embedded)", /cores/i.test(text(r, "macroscopy")) && /1\.2 cm/.test(text(r, "macroscopy")) && /embedded/i.test(text(r, "macroscopy"))],
      ["the gross cores did NOT stay in Microscopy", !/linear cores/i.test(text(r, "microscopy"))],
      ["microscopy keeps the subject 'Sections show…' (not 'Shows…')", /^Sections?\s+show/i.test(text(r, "microscopy").trim())],
      ["'ulcerative proliferative' is one word in the report or suggested as 'ulceroproliferative'", /ulceroproliferative/i.test(text(r, "microscopy")) || wordSuggestions(r).some((s) => /ulceroproliferative/i.test(s.suggested_text))],
      ["TNM is 'pT3 N1b', never 'PT3N1B'", /pT3 N1b/.test(text(r, "diagnosis")) && !/PT3N1B/i.test(text(r, "diagnosis"))],
      ["no suggestion introduces a different finding (never firm→foamy)", !allSuggestions(r).some((s) => /\bfoam(?:y)?\b/i.test(s.suggested_text) && !/\bfoam/i.test(s.current_text))],
      ["nothing in Not placed", r.unassigned.length === 0],
    ],
  },
  {
    // No heading words at all, gross described FIRST and microscopy after
    // (learn-from-edits sub-task 4). The segmenter must read the gross
    // sentences into Macroscopy and the "Sections show…" findings into
    // Microscopy, with neither landing in the other. Made-up data.
    name: "no headings: gross first, then microscopy (made-up)",
    transcript:
      "Received a single grey-white firm soft tissue measuring 2 into 1 into 0.5 centimeter, external surface smooth, " +
      "cut surface grey-white and firm, all embedded. Sections show sheets of tumour cells with hyperchromatic nuclei " +
      "and brisk mitotic activity. No necrosis is seen.",
    checks: (r) => [
      ["macroscopy has the gross (2.0 × 1.0 × 0.5 cm, embedded)", /2\.0 × 1\.0 × 0\.5 cm/.test(text(r, "macroscopy")) && /embedded/i.test(text(r, "macroscopy"))],
      ["microscopy has the microscopy findings ('Sections show…', mitotic)", /^Sections?\s+show/i.test(text(r, "microscopy").trim()) && /mitotic/i.test(text(r, "microscopy"))],
      ["the gross did NOT land in Microscopy", !/embedded/i.test(text(r, "microscopy")) && !/external surface/i.test(text(r, "microscopy"))],
      ["the microscopy findings did NOT land in Macroscopy", !/mitotic/i.test(text(r, "macroscopy")) && !/tumour cells/i.test(text(r, "macroscopy"))],
      ["nothing in Not placed", r.unassigned.length === 0],
    ],
  },
  {
    // Peripheral smear (made-up data). Patient lead removed in code; RBCs,
    // WBCs and platelets fall to standard wording where they mean the same;
    // every qualifier and negation is kept; the diagnosis is numbered.
    name: "peripheral smear (made-up): standard wording, qualifiers kept, numbered diagnosis",
    reportType: peripheralSmear,
    transcript:
      "Anaka, 9-year-old female child. RBC cells are normochromic and normocytic. Nucleated red cells and parasites are not seen. " +
      "WBC shows mild leukocytosis. There is relative lymphocytosis with many reactive or atypical lymphocytes. No blast cells seen. " +
      "Platelet are adequate on smear. Impression: peripheral smear showing mild leukocytosis and relative lymphocytosis with " +
      "reactive slash atypical lymphocytes.",
    checks: (r) => [
      ["patient details removed (the name/age/sex line)", r.patientRemoved === true],
      ["the patient name never reaches the report", r.sections.every((s) => !/anaka/i.test(s.text))],
      ["RBCs: normal RBC wording kept (normocytic, normochromic; 'not seen'), content not cut by a heading", /normocytic/i.test(text(r, "rbcs")) && /normochromic/i.test(text(r, "rbcs")) && /not seen/i.test(text(r, "rbcs")) && /nucleated red (blood )?cells?/i.test(text(r, "rbcs"))],
      ["WBCs: keeps 'mild leukocytosis'", /mild leukocytosis/i.test(text(r, "wbcs"))],
      ["WBCs: keeps 'relative lymphocytosis'", /relative lymphocytosis/i.test(text(r, "wbcs"))],
      ["WBCs: 'reactive … atypical' kept, never reduced to just 'reactive'", /reactive(\s*\/\s*| or )atypical/i.test(text(r, "wbcs"))],
      ["WBCs: the 'No blast cells' negation is kept", /no blast cells/i.test(text(r, "wbcs"))],
      ["Platelets: standard wording ('Adequate … on smear')", /adequate/i.test(text(r, "platelets")) && /smear/i.test(text(r, "platelets"))],
      [
        "Diagnosis: numbered, both findings, 'reactive/atypical' with a slash",
        /1\.\s*Mild leukocytosis/i.test(text(r, "diagnosis")) && /2\.\s*Relative lymphocytosis with reactive\/atypical/i.test(text(r, "diagnosis")),
      ],
      ["Note is offered, not added (the note section stays empty)", !text(r, "note").trim()],
      ["nothing in Not placed", r.unassigned.length === 0],
    ],
  },
  {
    // FNAC (made-up). Live fixes: FN 905/26 number, "Satisfactory for
    // evaluation." begins Microscopy, the subject "Moderately cellular smears
    // show…" is kept, the diagnosis stays its own sentence, "colloid"/"goitre"
    // kept, and "TBSRTC category two" is shown as "TBSRTC Category II".
    name: "FNAC (made-up): FN 905/26, satisfactory→microscopy, subject kept, TBSRTC Category II",
    reportType: fnac,
    transcript:
      "F N nine zero five slash twenty six. FNAC thyroid nodule right lobe. Satisfactory for evaluation. " +
      "Moderately cellular smears show sheets and clusters of benign thyroid follicular cells in a background of " +
      "abundant thick colloid. Few macrophages are seen. No atypia. Suggestive of colloid goitre. TBSRTC category two.",
    checks: (r) => [
      ["number FN 905/26", r.biopsy.number === "FN 905/26"],
      ["specimen keeps the whole 'FNAC thyroid nodule right lobe'", /FNAC thyroid nodule right lobe/i.test(text(r, "specimen"))],
      ["microscopy begins 'Satisfactory for evaluation'", /^Satisfactory for evaluation/i.test(text(r, "microscopy").trim())],
      ["microscopy keeps the subject 'Moderately cellular smears show…' (not a fragment)", /moderately cellular smears show/i.test(text(r, "microscopy"))],
      ["microscopy keeps 'thick colloid' and 'No atypia'", /thick colloid/i.test(text(r, "microscopy")) && /no atypia/i.test(text(r, "microscopy"))],
      ["diagnosis: 'Suggestive of colloid goitre.' (singular colloid, UK goitre)", /suggestive of colloid goitre/i.test(text(r, "diagnosis")) && !/colloids|goiter/i.test(text(r, "diagnosis"))],
      ["diagnosis shows 'TBSRTC Category II' (Roman numerals)", /TBSRTC Category II\b/.test(text(r, "diagnosis")) && !/category two|category 2\b/i.test(text(r, "diagnosis"))],
      ["no suggestion that changes nothing", allSuggestions(r).every((s) => s.kind === "placement" || s.kind === "template_blank" || s.current_text.trim() !== s.suggested_text.trim())],
      ["nothing in Not placed", r.unassigned.length === 0],
    ],
  },
  {
    // Pap smear (made-up). Live fixes: C26-905 number, "Cervical smear" kept as
    // Nature of specimen, the FIRST "Satisfactory" begins Microscopy and the
    // SECOND begins Diagnosis (everything after it there), "per vaginum" kept,
    // the diagnosis lines each stand alone, and the Bethesda footer is added.
    name: "Pap (made-up): C26-905, cervical smear kept, two 'Satisfactory' boundaries, Bethesda footer",
    reportType: papSmear,
    transcript:
      "C nine zero five. White discharge per vaginum. Cervical smear. Satisfactory for evaluation. " +
      "Smear shows predominantly superficial and intermediate squamous cells. Endocervical cells are identified. " +
      "Few cells show reactive changes. Background shows neutrophilic infiltrate. Satisfactory for evaluation. " +
      "Transformation zone component is present. Negative for intraepithelial lesion or malignancy. " +
      "Reactive cellular changes associated with inflammation present.",
    checks: (r) => [
      ["number C26-905", r.biopsy.number === "C26-905"],
      ["clinical details keep 'per vaginum' exactly", /per vaginum/i.test(text(r, "clinical_details"))],
      ["nature of specimen is 'Cervical smear.' (kept, not dropped)", /cervical smear/i.test(text(r, "nature_of_specimen"))],
      ["microscopy begins with the first 'Satisfactory for evaluation'", /^Satisfactory for evaluation/i.test(text(r, "microscopy").trim())],
      ["microscopy has the findings (Smear shows…, endocervical, neutrophilic)", /smear shows/i.test(text(r, "microscopy")) && /endocervical/i.test(text(r, "microscopy")) && /neutrophilic/i.test(text(r, "microscopy"))],
      ["microscopy does NOT contain the diagnosis lines", !/transformation zone/i.test(text(r, "microscopy")) && !/negative for intraepithelial/i.test(text(r, "microscopy"))],
      ["diagnosis has the second 'Satisfactory', TZ, negative and reactive lines", /satisfactory for evaluation/i.test(text(r, "diagnosis")) && /transformation zone component is present/i.test(text(r, "diagnosis")) && /negative for intraepithelial lesion or malignancy/i.test(text(r, "diagnosis")) && /reactive cellular changes associated with inflammation/i.test(text(r, "diagnosis"))],
      ["diagnosis ends with '(The Bethesda system 2014)'", /\(The Bethesda system 2014\)\s*$/.test(text(r, "diagnosis").trim())],
      ["the Bethesda footer did not raise a check issue", !issuesOf(r, "diagnosis").some((i) => /2014|not dictated|not said/i.test(i.message))],
      ["nothing in Not placed", r.unassigned.length === 0],
    ],
  },
  {
    // Peripheral smear (made-up). Live fixes: PBF 905/26 number, "differential
    // count" kept, and the impression is NOT split at the comma before a
    // qualifier ("likely iron deficiency" stays part of the one finding).
    name: "smear (made-up): PBF 905/26, qualifier not split into a second item",
    reportType: peripheralSmear,
    transcript:
      "P B F nine zero five slash twenty six. Red blood cells show microcytic hypochromic picture with mild " +
      "anisopoikilocytosis. Few pencil cells and target cells are seen. Total count within normal limits. " +
      "Differential count shows normal distribution. No abnormal cells seen. Platelets are adequate. " +
      "Microcytic hypochromic anaemia, likely iron deficiency.",
    checks: (r) => [
      ["number PBF 905/26 (not PBF9/05/26)", r.biopsy.number === "PBF 905/26"],
      ["RBCs: microcytic hypochromic, anisopoikilocytosis, pencil & target cells", /microcytic hypochromic/i.test(text(r, "rbcs")) && /anisopoikilocytosis/i.test(text(r, "rbcs")) && /pencil cells/i.test(text(r, "rbcs")) && /target cells/i.test(text(r, "rbcs"))],
      ["WBCs keep 'Differential count' exactly", /differential count/i.test(text(r, "wbcs"))],
      ["Platelets: adequate", /adequate/i.test(text(r, "platelets"))],
      ["Diagnosis keeps the qualifier as ONE finding (not split at the comma)", /microcytic hypochromic anaemia,?\s*likely iron deficiency/i.test(text(r, "diagnosis"))],
      ["Diagnosis is NOT numbered into two items", !/\b2\.\s/.test(text(r, "diagnosis"))],
      ["nothing in Not placed", r.unassigned.length === 0],
    ],
  },

  // ---- No-number dictations (one per report type) -------------------------
  // The pipeline must return NO biopsy number (never a guess and never a number
  // taken from the findings), so the case is created un-numbered and flagged.
  {
    name: "no-number histopathology: a measurement in the findings is not the case number",
    reportType: histopathology,
    transcript:
      "Clinical details swelling over the right forearm. Skin biopsy. Received skin with soft tissue measuring " +
      "three by two centimetres. Sections show a cyst lined by squamous epithelium. No atypia.",
    checks: (r) => [
      ["no biopsy number was read (none was said)", r.biopsy.number === null],
      ["the measurement 3 × 2 cm stays in Macroscopy (not taken as a number)", /3 × 2 cm/.test(text(r, "macroscopy"))],
      ["no section contains a guessed 'B…/…' number", r.sections.every((s) => !/\bB\d{2,5}\/\d{2}\b/i.test(s.text))],
      ["nothing in Not placed", r.unassigned.length === 0],
    ],
  },
  {
    name: "no-number peripheral smear: nothing said is mistaken for a number",
    reportType: peripheralSmear,
    transcript:
      "Red blood cells are normocytic and normochromic. Total count within normal limits. No abnormal cells seen. " +
      "Platelets are adequate. Peripheral smear within normal limits.",
    checks: (r) => [
      ["no smear number was read (none was said)", r.biopsy.number === null],
      ["nothing in Not placed", r.unassigned.length === 0],
    ],
  },
  {
    name: "no-number FNAC: 'TBSRTC category two' is not mistaken for the case number",
    reportType: fnac,
    transcript:
      "FNAC thyroid nodule left lobe. Satisfactory for evaluation. Smears show benign follicular cells in a background " +
      "of colloid. No atypia. Suggestive of colloid goitre. TBSRTC category two.",
    checks: (r) => [
      ["no FNAC number was read (none was said)", r.biopsy.number === null],
      ["'category two' stays as the category (Category II), not a number", /TBSRTC Category II\b/.test(text(r, "diagnosis"))],
      ["nothing in Not placed", r.unassigned.length === 0],
    ],
  },
  {
    name: "no-number Pap: the '2014' footer is not mistaken for the case number",
    reportType: papSmear,
    transcript:
      "White discharge per vaginum. Cervical smear. Satisfactory for evaluation. Smear shows superficial and " +
      "intermediate squamous cells. Satisfactory for evaluation. Negative for intraepithelial lesion or malignancy.",
    checks: (r) => [
      ["no Pap number was read (none was said)", r.biopsy.number === null],
      ["diagnosis still ends with the Bethesda 2014 footer", /\(The Bethesda system 2014\)\s*$/.test(text(r, "diagnosis").trim())],
      ["nothing in Not placed", r.unassigned.length === 0],
    ],
  },
  {
    name: "no-number fluid cytology: nothing said is mistaken for a number",
    reportType: fluidCytology,
    transcript:
      "Pleural fluid received. Smears show reactive mesothelial cells and lymphocytes. No atypical or malignant cells seen. " +
      "Negative for malignancy.",
    checks: (r) => [
      ["no fluid number was read (none was said)", r.biopsy.number === null],
      ["nothing in Not placed", r.unassigned.length === 0],
    ],
  },

  // ---- A number said LATE is still picked up and taken out of the text ----
  {
    name: "late-number histopathology: '…that's B910 slash 26' at the end is picked up and removed",
    reportType: histopathology,
    transcript:
      "Clinical details psoriasis. Skin biopsy. Sections show epidermis with parakeratosis and regular acanthosis. " +
      "Psoriasiform dermatitis. That's B910 slash 26.",
    checks: (r) => [
      ["the late number B910/26 is picked up", r.biopsy.number === "B910/26"],
      ["the number words are removed from every section", r.sections.every((s) => !/\b910\b/.test(s.text) && !/B910/i.test(s.text))],
      ["nothing in Not placed", r.unassigned.length === 0],
    ],
  },
  {
    name: "late-number smear: 'PBF nine one zero slash twenty six' at the end is picked up and removed",
    reportType: peripheralSmear,
    transcript:
      "Red blood cells are normocytic and normochromic. Platelets are adequate. Peripheral smear within normal limits. " +
      "P B F nine one zero slash twenty six.",
    checks: (r) => [
      ["the late number PBF 910/26 is picked up", r.biopsy.number === "PBF 910/26"],
      ["the number words are removed from every section", r.sections.every((s) => !/\b910\b/.test(s.text))],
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

const promptsMd = readFileSync(fileURLToPath(new URL("../histo-ai-prompts.md", import.meta.url)), "utf8").replace(/\r\n/g, "\n");

/* ---------- 0. Is lib/pipeline/systemPrompts.ts in sync with the doc? ---------- */

function promptFromDoc(heading) {
  const lines = promptsMd.slice(promptsMd.indexOf(heading)).split("\n");
  const a = lines.indexOf("---");
  const b = lines.indexOf("---", a + 1);
  return lines.slice(a + 1, b).join("\n").trim();
}
for (const [name, heading, code] of [
  ["Segmenter", "## 1. Segmenter — system prompt", SEGMENTER_SYSTEM],
  ["Cleaner", "## 2. Cleaner — system prompt", CLEANER_SYSTEM],
  ["Checker", "## 3. Checker — system prompt", CHECKER_SYSTEM],
]) {
  if (promptFromDoc(heading) !== code.trim()) {
    console.warn(`WARNING: the ${name} prompt in lib/pipeline/systemPrompts.ts differs from histo-ai-prompts.md`);
  }
}

/* ---------- 1. The lab's context ---------- */

async function loadLab() {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (url && key) {
    const db = createClient(url, key, { auth: { autoRefreshToken: false, persistSession: false } });
    const { data: lab } = await db.from("labs").select("*").eq("name", "DAD Lab").maybeSingle();
    const { data: templates, error } = lab
      ? await db.from("section_templates").select("*").eq("lab_id", lab.id)
      : { data: null, error: true };
    if (lab && !error) {
      console.log(
        `Lab: DAD Lab from the database (${lab.glossary?.length ?? 0} glossary terms, ${templates.length} templates, ` +
          `match_decimals: ${lab.match_decimals ?? "not set, using true"})\n`
      );
      return {
        labId: lab.id,
        glossary: lab.glossary ?? [],
        templates: templates.filter((t) => (t.report_type ?? "histopathology") === "histopathology"),
        biopsyPattern: lab.biopsy_pattern,
        matchDecimals: lab.match_decimals ?? true,
        headingWords: lab.heading_words ?? {},
        // No past corrections or approved examples, so runs are repeatable
        // (templates stand in as style examples).
        pastCorrections: [],
        examples: [],
        editRules: [],
        preferences: [],
      };
    }
  }
  console.log("Lab: database not available — using the starter glossary and example templates\n");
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
    pastCorrections: [],
    examples: [],
    editRules: [],
    preferences: [],
  };
}

/* ---------- 2. Run the cases ---------- */

const line = (c = "─") => console.log(c.repeat(78));

function cost(u) {
  const p = PRICES[u.model] ?? Object.entries(PRICES).find(([k]) => u.model.startsWith(k))?.[1];
  if (!p) return null;
  return (u.input_tokens * p.input + u.output_tokens * p.output + u.cache_read_tokens * p.cacheRead + u.cache_write_tokens * p.cacheWrite) / 1e6;
}

const lab = await loadLab();
const totals = [];
const failures = [];
const pending = [];

const keyterms = buildSttTerms(lab);
const packTerms = new Set(packKeyterms().map((t) => t.toLowerCase()));
console.log(`Speech keyterms for this lab: ${keyterms.length} (${keyterms.filter((t) => packTerms.has(t.toLowerCase())).length} from the knowledge pack)\n`);

// Run a subset with ONLY=<substring of the case name> (e.g. ONLY=made-up),
// to avoid paying for every case while iterating on one group.
const only = (process.env.ONLY ?? "").toLowerCase();
const casesToRun = only ? CASES.filter((c) => c.name.toLowerCase().includes(only)) : CASES;

// Follow-up dictations go into the case as the previous dictation left it.
let caseTexts = {};
for (const [i, { name, transcript, checks, lowConfidence, followUp, reportType }] of casesToRun.entries()) {
  if (!followUp) caseTexts = {};
  const before = { ...caseTexts };
  line("═");
  if (!transcript) {
    console.log(`CASE ${i + 1} (${name}): WAITING FOR TRANSCRIPT — paste the real "Heard" text into scripts/test-pipeline.mjs`);
    pending.push(i + 1);
    continue;
  }
  console.log(`CASE ${i + 1} (${name})\n${transcript}`);
  line("═");

  let result;
  try {
    result = await runPipeline({
      transcript,
      reportType: reportType ?? histopathology,
      lab,
      lowConfidence: lowConfidence ?? [],
      mode: followUp ? "append" : "replace",
      sectionKey: null,
      currentSection: null,
      existing: followUp ? before : {},
    });
  } catch (err) {
    console.error(`Pipeline failed: ${err.message}`);
    if (err.usage?.length) console.table(err.usage);
    failures.push(`case ${i + 1}: pipeline failed`);
    continue;
  }

  const { segments, assignments } = result.debug;
  console.log("SEGMENTS AND ASSIGNMENTS");
  for (const s of segments.segments) {
    const a = assignments.find((x) => x.segment_id === s.id);
    const note = [s.heading && `heading ${s.heading}`, s.hint && `hint ${s.hint}`, !s.heading && s.under && `under ${s.under}`].filter(Boolean).join(", ");
    console.log(`  [${s.id}] ${s.text}${note ? `  (${note})` : ""}`);
    console.log(`        → ${a?.section ?? "??"} (${a?.confidence}, ${a?.how}${a?.second_choice ? `, else ${a.second_choice}` : ""}): ${a?.reason}`);
  }
  if (segments.removed.length) console.log(`  removed (headings/commands): ${segments.removed.map((x) => `"${x}"`).join(", ")}`);
  console.log(
    `\nBiopsy number: ${result.biopsy.number ?? "(not clear)"}  matches lab pattern: ${matchesPattern(result.biopsy.number, lab.biopsyPattern)}` +
      (result.biopsy.suggested ? `  — SUGGESTED, please confirm — heard as: "${result.biopsy.spoken}"` : "")
  );
  console.log(`Not placed: ${result.unassigned.length ? JSON.stringify(result.unassigned) : "nothing"}\n`);

  for (const s of result.sections) {
    line();
    console.log(`SECTION ${s.section_key}   ${s.needs_review ? "⚠ NEEDS REVIEW" : "✓ Ready"}`);
    console.log(`  heard:   ${s.raw_transcript}`);
    console.log(`  cleaned: ${s.text}`);
    for (const g of s.suggestions) {
      const what = g.kind === "placement" ? `move to ${g.target_section}` : g.kind === "template_blank" ? "fill in" : `→ "${g.suggested_text}"`;
      console.log(`  suggestion [${g.kind}, ${g.confidence}] "${g.current_text}" ${what} — ${g.reason}`);
    }
    for (const iss of s.check_issues) console.log(`  issue [${iss.source}/${iss.type}] ${iss.message}`);
    if (!s.check_issues.length) console.log("  Checker ok, code checks passed.");
  }
  line();

  console.log("CHECKS");
  const everyOnce =
    assignments.length === segments.segments.length && new Set(assignments.map((a) => a.segment_id)).size === segments.segments.length;
  for (const [label, ok] of [["every segment assigned exactly once", everyOnce], ...checks(result, before)]) {
    console.log(`  ${ok ? "✓" : "✗"} ${label}`);
    if (!ok) failures.push(`case ${i + 1}: ${label}`);
  }

  for (const s of result.sections) caseTexts[s.section_key] = s.text;
  const usd = result.usage.reduce((sum, u) => sum + (cost(u) ?? 0), 0);
  totals.push(usd);
  console.log(
    `\nTokens: ${result.usage
      .map((u) => `${u.step} ${u.input_tokens}+${u.cache_read_tokens} cached in / ${u.output_tokens} out`)
      .join("; ")}\nEstimated AI cost for this case: ₹${(usd * USD_INR).toFixed(2)} ($${usd.toFixed(4)})\n`
  );
}

if (totals.length) {
  const avg = totals.reduce((a, b) => a + b, 0) / totals.length;
  console.log(
    `Average estimated AI cost per case: ₹${(avg * USD_INR).toFixed(2)} at ₹${USD_INR}/USD (speech-to-text not included).`
  );
}
if (pending.length) console.log(`\nWaiting for transcript: case ${pending.join(", ")} (not run, not counted as failed).`);
console.log(failures.length ? `\n${failures.length} check(s) failed:\n  ${failures.join("\n  ")}` : "\nAll checks passed.");
if (failures.length) process.exitCode = 1;
