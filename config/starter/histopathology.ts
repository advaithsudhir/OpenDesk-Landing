// What a new histopathology lab starts with (the internal console's new lab
// wizard). The lab can change all of it later in the app.
//
// STARTER_GLOSSARY must match the code block under "Starter glossary" in
// histo-ai-prompts.md (npm run test:checks fails if they differ).

export const STARTER_GLOSSARY: string[] = [
  "haemorrhage",
  "haematoxylin and eosin",
  "oedema",
  "tumour",
  "lymphoplasmacytic",
  "lymphoplasmacytes",
  "neutrophilic infiltration",
  "granuloma",
  "granulomatous",
  "caseous necrosis",
  "osteomyelitis",
  "acute on chronic",
  "cholecystitis",
  "cholelithiasis",
  "cholesterolosis",
  "appendicitis",
  "leiomyoma",
  "adenomyosis",
  "endometrium",
  "proliferative phase",
  "secretory phase",
  "cervicitis",
  "squamous metaplasia",
  "koilocytes",
  "keratinising squamous cell carcinoma",
  "adenocarcinoma",
  "fibroadenoma",
  "fibrocystic change",
  "lipoma",
  "haemangioma",
  "sebaceous cyst",
  "epidermal inclusion cyst",
  "dermis",
  "epidermis",
  "ulceration",
  "gangrene",
  "necrosis",
  "viable",
  "margins",
  "lymphovascular invasion",
  "perineural invasion",
  "reactive lymphoid hyperplasia",
  "no evidence of malignancy",
  "no evidence of granuloma or neoplasm",
];

export type StarterTemplate = { name: string; section_key: string; trigger_phrases: string[]; body: string };

/** Routine gross descriptions with blanks; the same examples the pipeline tests use. */
export const STARTER_TEMPLATES: StarterTemplate[] = [
  {
    name: "Routine gall bladder",
    section_key: "macroscopy",
    trigger_phrases: ["routine gall bladder"],
    body: "Gall bladder measuring [length] × [width] cm. Serosa is [serosa]. Wall thickness [wall thickness] cm. Mucosa is [mucosa]. [calculi].",
  },
  {
    name: "Routine appendix",
    section_key: "macroscopy",
    trigger_phrases: ["routine appendix"],
    body: "Appendix measuring [length] cm in length and [diameter] cm in diameter. Serosa is [serosa]. Cut section shows [cut section].",
  },
];

/** Plans offered in the wizard (names only; prices are agreed with each lab). */
export const PLANS = [
  { name: "Starter", caseLimit: 600 },
  { name: "Growth", caseLimit: 1500 },
  { name: "Pro", caseLimit: 3000 },
];
