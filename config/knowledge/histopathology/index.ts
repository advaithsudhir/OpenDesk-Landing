// Histopathology knowledge pack, shared by all labs.
//
// Written from general medical knowledge, in our own words (not copied from
// any protocol). STATUS: UNREVIEWED — a pathologist should skim and correct
// knowledge-pack-review.md (regenerate it with `npm run knowledge:review`).
//
// Used ONLY to:
//   (a) recognise and spell words (reference vocabulary for the Cleaner),
//   (b) place text in the right section (reference for the Segmenter),
//   (c) raise suggestions (sound-alike mistakes) and speech-to-text keyterms.
// It must never add findings or words the doctor didn't say.

export type SpecimenType = {
  /** Canonical name, e.g. "core biopsy". */
  type: string;
  /** Other ways it's said. */
  aliases: string[];
  /** Sites it usually comes from (names from SITES). */
  typicalSites: string[];
  /** How the gross specimen is usually described (for a reviewer; not sent as text to copy). */
  describedAs: string;
};

export type Site = { site: string; aliases: string[] };

export type Mishearing = { pattern: string; suggestion: string; reason: string };

export const KNOWLEDGE_PACK_STATUS = "unreviewed" as const;
export const KNOWLEDGE_PACK_VERSION = 1;

export const SPECIMEN_TYPES: SpecimenType[] = [
  { type: "core biopsy", aliases: ["core biopsy", "needle core biopsy", "trucut biopsy", "tru-cut biopsy", "cores"], typicalSites: ["breast", "liver", "prostate", "kidney", "lymph node", "soft tissue"], describedAs: "number of linear grey-white or tan cores, length of the largest, all embedded" },
  { type: "punch biopsy", aliases: ["punch biopsy", "skin punch"], typicalSites: ["skin"], describedAs: "skin-covered cylinder, diameter and depth, bisected or embedded whole" },
  { type: "shave biopsy", aliases: ["shave biopsy", "shave excision"], typicalSites: ["skin"], describedAs: "thin disc of skin, size, surface description" },
  { type: "incision biopsy", aliases: ["incision biopsy", "incisional biopsy", "wedge biopsy"], typicalSites: ["skin", "oral cavity", "soft tissue", "breast"], describedAs: "wedge of tissue, dimensions, cut surface" },
  { type: "excision biopsy", aliases: ["excision biopsy", "excisional biopsy", "excision", "wide local excision", "local excision"], typicalSites: ["skin", "soft tissue", "breast", "lymph node", "digit"], describedAs: "single or multiple bits or a skin ellipse, three dimensions, cut section, margins inked, cassettes" },
  { type: "skin ellipse", aliases: ["skin ellipse", "elliptical excision", "ellipse of skin"], typicalSites: ["skin"], describedAs: "ellipse length × width × depth, lesion size and distance to margins" },
  { type: "lymph node", aliases: ["lymph node", "lymph node excision", "node"], typicalSites: ["lymph node"], describedAs: "nodular tissue, size, capsule, cut surface colour, bisected" },
  { type: "gall bladder", aliases: ["gall bladder", "gallbladder", "cholecystectomy specimen"], typicalSites: ["gall bladder"], describedAs: "length × diameter, serosa, wall thickness, mucosa, calculi" },
  { type: "appendix", aliases: ["appendix", "appendicectomy specimen", "appendectomy specimen"], typicalSites: ["appendix"], describedAs: "length and diameter, serosa, lumen, tip, sections from base, mid and tip" },
  { type: "hernial sac", aliases: ["hernial sac", "hernia sac"], typicalSites: ["inguinal region", "umbilicus"], describedAs: "membranous sac, size" },
  { type: "uterus", aliases: ["uterus", "hysterectomy specimen", "total abdominal hysterectomy", "uterus with cervix"], typicalSites: ["uterus", "cervix", "ovary", "fallopian tube"], describedAs: "weight, dimensions, serosa, endometrial thickness, myometrium, adnexa" },
  { type: "endometrial curettings", aliases: ["endometrial curettings", "endometrial biopsy", "curettings", "d and c"], typicalSites: ["endometrium"], describedAs: "multiple grey-brown soft fragments, aggregate size, all embedded" },
  { type: "cervical biopsy", aliases: ["cervical biopsy", "cervix biopsy", "cone biopsy", "leep"], typicalSites: ["cervix"], describedAs: "small bits or a cone, dimensions, os" },
  { type: "polyp", aliases: ["polyp", "polypectomy"], typicalSites: ["colon", "rectum", "stomach", "endometrium", "nasal cavity"], describedAs: "size, stalk, surface" },
  { type: "endoscopic biopsy", aliases: ["endoscopic biopsy", "gastric biopsy", "duodenal biopsy", "colonic biopsy", "oesophageal biopsy"], typicalSites: ["stomach", "duodenum", "colon", "rectum", "oesophagus"], describedAs: "multiple tiny grey-white bits, count and size, all embedded" },
  { type: "thyroid", aliases: ["thyroidectomy", "hemithyroidectomy", "thyroid lobe"], typicalSites: ["thyroid"], describedAs: "weight, dimensions, capsule, cut surface, nodules" },
  { type: "mastectomy", aliases: ["mastectomy", "modified radical mastectomy", "simple mastectomy"], typicalSites: ["breast", "axilla"], describedAs: "dimensions, skin ellipse, nipple, tumour size and distance to margins, axillary nodes" },
  { type: "lumpectomy", aliases: ["lumpectomy", "breast lump excision"], typicalSites: ["breast"], describedAs: "dimensions, tumour size, margins inked" },
  { type: "amputation", aliases: ["ray amputation", "toe amputation", "digit amputation", "below knee amputation", "above knee amputation"], typicalSites: ["digit", "foot", "leg"], describedAs: "skin, soft tissue and bone, dimensions, skin changes, bone margin" },
  { type: "cyst", aliases: ["cyst", "cyst wall", "cyst excision"], typicalSites: ["skin", "ovary", "soft tissue", "digit"], describedAs: "cyst size, contents, wall thickness" },
  { type: "prostate chips", aliases: ["turp chips", "prostatic chips", "prostate chips"], typicalSites: ["prostate"], describedAs: "multiple grey-white chips, aggregate weight, representative or all embedded" },
  { type: "tonsil", aliases: ["tonsil", "tonsillectomy"], typicalSites: ["tonsil"], describedAs: "dimensions, surface, cut surface" },
];

const DIGIT_NAMES = ["first", "second", "third", "fourth", "fifth"];

export const SITES: Site[] = [
  { site: "skin", aliases: ["skin", "scalp", "face", "back", "forearm", "arm", "leg", "thigh", "chest wall"] },
  { site: "breast", aliases: ["breast", "nipple", "areola"] },
  { site: "axilla", aliases: ["axilla", "axillary"] },
  { site: "digit", aliases: [...DIGIT_NAMES.flatMap((d) => [`${d} toe`, `${d} finger`]), "great toe", "big toe", "little toe", "little finger", "thumb", "index finger", "middle finger", "ring finger", "toe", "finger", "digit", "nail bed"] },
  { site: "foot", aliases: ["foot", "heel", "sole"] },
  { site: "hand", aliases: ["hand", "palm", "wrist"] },
  { site: "lymph node", aliases: ["lymph node", "cervical lymph node", "axillary lymph node", "inguinal lymph node"] },
  { site: "gall bladder", aliases: ["gall bladder", "gallbladder"] },
  { site: "appendix", aliases: ["appendix", "appendicular"] },
  { site: "uterus", aliases: ["uterus", "myometrium"] },
  { site: "endometrium", aliases: ["endometrium", "endometrial"] },
  { site: "cervix", aliases: ["cervix", "cervical os", "ectocervix", "endocervix"] },
  { site: "ovary", aliases: ["ovary", "ovarian"] },
  { site: "fallopian tube", aliases: ["fallopian tube", "tube"] },
  { site: "thyroid", aliases: ["thyroid", "thyroid lobe", "isthmus"] },
  { site: "stomach", aliases: ["stomach", "gastric", "antrum", "fundus"] },
  { site: "duodenum", aliases: ["duodenum", "duodenal"] },
  { site: "oesophagus", aliases: ["oesophagus", "esophagus", "oesophageal"] },
  { site: "colon", aliases: ["colon", "colonic", "caecum", "sigmoid"] },
  { site: "rectum", aliases: ["rectum", "rectal"] },
  { site: "liver", aliases: ["liver", "hepatic"] },
  { site: "kidney", aliases: ["kidney", "renal"] },
  { site: "prostate", aliases: ["prostate", "prostatic"] },
  { site: "oral cavity", aliases: ["oral cavity", "tongue", "buccal mucosa", "lip", "gingiva", "palate"] },
  { site: "tonsil", aliases: ["tonsil", "tonsillar"] },
  { site: "soft tissue", aliases: ["soft tissue", "subcutaneous", "lipoma"] },
  { site: "bone", aliases: ["bone", "femur", "tibia", "phalanx", "metatarsal"] },
  { site: "umbilicus", aliases: ["umbilicus", "umbilical"] },
  { site: "inguinal region", aliases: ["inguinal", "groin"] },
];

export const LATERALITY = [
  "left", "right", "bilateral", "upper", "lower", "outer", "inner", "upper outer quadrant", "upper inner quadrant",
  "lower outer quadrant", "lower inner quadrant", "proximal", "distal", "medial", "lateral", "anterior", "posterior",
];

export const GROSSING_PHRASES = [
  "received in formalin", "received fresh", "received in saline", "labelled as", "a single", "multiple", "grey-white",
  "grey-brown", "grey-tan", "yellowish", "soft tissue bit", "tissue bits", "linear cores", "the largest measuring",
  "measuring", "in aggregate", "cut section shows", "cut surface", "firm", "soft", "rubbery", "gritty", "cystic space",
  "solid areas", "haemorrhagic", "necrotic", "capsule", "serosa", "mucosa", "wall thickness", "calculi", "margins inked",
  "bisected", "serially sliced", "representative sections", "entire tissue submitted", "submitted in", "all embedded",
  "cassette", "cassettes", "blocks", "labelled A", "skin ellipse", "nail", "bone",
];

export const MICROSCOPY_PHRASES = [
  "sections show", "sections studied show", "lined by", "stratified squamous epithelium", "columnar epithelium",
  "keratin", "laminated keratin", "cyst wall", "fibrocollagenous tissue", "fibrovascular", "stroma", "glands",
  "ducts", "lobules", "chronic inflammation", "acute inflammation", "lymphocytes", "plasma cells", "neutrophils",
  "histiocytes", "giant cells", "granulomas", "necrosis", "haemorrhage", "congested vessels", "dermis", "epidermis",
  "hyperkeratosis", "parakeratosis", "acanthosis", "ulceration", "atypia", "mitoses", "no atypia",
  "no evidence of malignancy", "no granulomas", "margins free",
];

export const DIAGNOSES_BY_SITE: Record<string, string[]> = {
  skin: [
    "epidermal inclusion cyst", "epidermoid cyst", "trichilemmal cyst", "seborrhoeic keratosis", "squamous cell carcinoma",
    "basal cell carcinoma", "dermatofibroma", "pyogenic granuloma", "psoriasiform dermatitis", "lichen planus",
    "verruca vulgaris", "intradermal naevus", "lipoma", "haemangioma",
  ],
  digit: ["gangrene", "osteomyelitis", "epidermal inclusion cyst", "glomus tumour", "ganglion cyst", "giant cell tumour of tendon sheath", "pyogenic granuloma"],
  breast: [
    "fibroadenoma", "fibrocystic change", "invasive ductal carcinoma", "invasive carcinoma of no special type",
    "ductal carcinoma in situ", "invasive lobular carcinoma", "phyllodes tumour", "breast abscess", "duct ectasia",
  ],
  "lymph node": ["reactive lymphoid hyperplasia", "granulomatous lymphadenitis", "tuberculous lymphadenitis", "metastatic carcinoma", "lymphoma"],
  "gall bladder": ["chronic cholecystitis", "acute on chronic cholecystitis", "cholesterolosis", "cholelithiasis", "adenocarcinoma"],
  appendix: ["acute appendicitis", "acute suppurative appendicitis", "gangrenous appendicitis", "periappendicitis", "lymphoid hyperplasia"],
  uterus: ["leiomyoma", "adenomyosis", "chronic cervicitis", "proliferative endometrium", "secretory endometrium"],
  endometrium: ["proliferative phase endometrium", "secretory phase endometrium", "endometrial hyperplasia without atypia", "atypical hyperplasia", "endometrioid carcinoma", "endometrial polyp"],
  cervix: ["chronic cervicitis", "squamous metaplasia", "low grade squamous intraepithelial lesion", "high grade squamous intraepithelial lesion", "squamous cell carcinoma"],
  thyroid: ["multinodular goitre", "colloid goitre", "hashimoto thyroiditis", "follicular adenoma", "papillary carcinoma"],
  stomach: ["chronic gastritis", "helicobacter associated gastritis", "intestinal metaplasia", "adenocarcinoma"],
  colon: ["tubular adenoma", "tubulovillous adenoma", "hyperplastic polyp", "adenocarcinoma", "colitis"],
  prostate: ["benign prostatic hyperplasia", "nodular hyperplasia", "prostatitis", "adenocarcinoma"],
  "soft tissue": ["lipoma", "fibrolipoma", "angiolipoma", "neurofibroma", "schwannoma", "dermatofibrosarcoma"],
  "oral cavity": ["squamous cell carcinoma", "leukoplakia", "fibroma", "mucocele"],
};

/**
 * Sound-alike mistakes speech-to-text makes in this setting (many from
 * Indian English dictation). Each becomes a SUGGESTION in code, never an
 * automatic change. Patterns are deliberately narrow (need context words).
 */
export const MISHEARINGS: Mishearing[] = [
  { pattern: "\\bbut (measuring|measures|measured)\\b", suggestion: "bit $1", reason: "\"but\" before a measurement is usually \"bit\" (a tissue bit)" },
  { pattern: "\\bfoam(?:y)? (area|areas|cut surface|nodule|mass)\\b", suggestion: "firm $1", reason: "\"foam\"/\"foamy\" is unusual for a cut surface; \"firm\" sounds alike" },
  { pattern: "\\b(linear|grey(?:-white)?|multiple|two|three|four|five) codes\\b", suggestion: "$1 cores", reason: "\"codes\" here is probably \"cores\"" },
  { pattern: "\\binto (cassettes?|blocks?)\\b", suggestion: "in two $1", reason: "\"into\" before cassettes is often \"in two\"; check the number" },
  { pattern: "\\bto (cassettes|blocks|bits|cores|pieces)\\b", suggestion: "two $1", reason: "\"to\" before a plural count noun is probably \"two\"" },
  { pattern: "\\bfor (cassettes|blocks|bits|cores|pieces)\\b", suggestion: "four $1", reason: "\"for\" before a plural count noun is probably \"four\"" },
  { pattern: "\\btree (cassettes|blocks|bits|cores|pieces)\\b", suggestion: "three $1", reason: "\"tree\" is probably \"three\"" },
  { pattern: "\\bsex (months|weeks|years|days)\\b", suggestion: "six $1", reason: "\"sex\" before a duration is probably \"six\"" },
  { pattern: "\\bmetered\\b", suggestion: "submitted", reason: "\"metered\" isn't a grossing word; probably \"submitted\"" },
  { pattern: "\\b(?:the )?largest measurement measuring\\b", suggestion: "the largest measuring", reason: "\"measurement measuring\" is probably \"measuring\" said once" },
  { pattern: "\\bcasette(s?)\\b", suggestion: "cassette$1", reason: "spelling: \"cassette\"" },
  { pattern: "\\blymph note(s?)\\b", suggestion: "lymph node$1", reason: "\"lymph note\" is probably \"lymph node\"" },
  { pattern: "\\bsquamish\\b", suggestion: "squamous", reason: "\"squamish\" is probably \"squamous\"" },
  { pattern: "\\bneck rosis\\b", suggestion: "necrosis", reason: "\"neck rosis\" is probably \"necrosis\"" },
  { pattern: "\\bulcer rated\\b", suggestion: "ulcerated", reason: "\"ulcer rated\" is probably \"ulcerated\"" },
  { pattern: "\\bkeratine\\b", suggestion: "keratin", reason: "spelling: \"keratin\"" },
  { pattern: "\\bmussel(s?)\\b", suggestion: "muscle$1", reason: "\"mussel\" is probably \"muscle\"" },
  { pattern: "\\b(?:sirosa|cirrosa)\\b", suggestion: "serosa", reason: "probably \"serosa\"" },
  { pattern: "\\bgranuloma tous\\b", suggestion: "granulomatous", reason: "probably \"granulomatous\"" },
  { pattern: "\\bformal in\\b", suggestion: "formalin", reason: "probably \"formalin\"" },
  // Seen in real dictations (Dec 2026 review): short one-line recordings.
  { pattern: "\\bsinoma\\b", suggestion: "carcinoma", reason: "\"sinoma\" is not a word; it sounds like \"carcinoma\"" },
  { pattern: "\\bprostatic gbs\\b", suggestion: "prostatic chips", reason: "\"prostatic GBS\" is probably \"prostatic chips\" (TURP chips)" },
  { pattern: "\\b(?:wild|wile|white) local excision\\b", suggestion: "wide local excision", reason: "probably \"wide local excision\"" },
  { pattern: "\\bat section (shows|lobulated|grey|gray|is|shows:)\\b", suggestion: "cut section $1", reason: "\"at section\" is probably \"cut section\"" },
  { pattern: "\\bgrey tan\\b", suggestion: "grey-tan", reason: "spelling: \"grey-tan\"" },
  // Compound terms split into two words by speech-to-text.
  { pattern: "\\bulcer(?:ative|o)?[\\s-]+proliferative\\b", suggestion: "ulceroproliferative", reason: "one word: \"ulceroproliferative\"" },
  { pattern: "\\bfibro[\\s-]+collagenous\\b", suggestion: "fibrocollagenous", reason: "one word: \"fibrocollagenous\"" },
  { pattern: "\\bfibro[\\s-]+fatty\\b", suggestion: "fibrofatty", reason: "one word: \"fibrofatty\"" },
  { pattern: "\\bpolypoid[\\s-]+al\\b", suggestion: "polypoidal", reason: "one word: \"polypoidal\"" },
  // Spoken abbreviations that come out as separate words or another script.
  { pattern: "\\bar so\\b", suggestion: "RSO", reason: "\"ar so\" is probably \"RSO\" (right salpingo-oophorectomy)" },
  { pattern: "\\bel so\\b", suggestion: "LSO", reason: "\"el so\" is probably \"LSO\" (left salpingo-oophorectomy)" },
  { pattern: "\\btee ay aych\\b", suggestion: "TAH", reason: "\"tee ay aych\" is probably \"TAH\"" },
  { pattern: "\\bbee es oh\\b", suggestion: "BSO", reason: "\"bee es oh\" is probably \"BSO\"" },
  { pattern: "अरसो", suggestion: "RSO", reason: "\"अरसो\" is probably \"RSO\" (speech-to-text used Hindi script)" },
];

/** Speech-to-text keyterms from the pack, most useful first. */
/** Common surgical/gynae abbreviations and their full forms, so speech-to-text spells them out. */
export const ABBREVIATIONS: { short: string; full: string }[] = [
  { short: "TAH", full: "total abdominal hysterectomy" },
  { short: "BSO", full: "bilateral salpingo-oophorectomy" },
  { short: "RSO", full: "right salpingo-oophorectomy" },
  { short: "LSO", full: "left salpingo-oophorectomy" },
  { short: "TAH-BSO", full: "total abdominal hysterectomy with bilateral salpingo-oophorectomy" },
  { short: "MRM", full: "modified radical mastectomy" },
  { short: "LSCS", full: "lower segment caesarean section" },
  { short: "D&C", full: "dilatation and curettage" },
  { short: "AUB", full: "abnormal uterine bleeding" },
  { short: "BPH", full: "benign prostatic hyperplasia" },
  { short: "TURP", full: "transurethral resection of the prostate" },
  { short: "MNG", full: "multinodular goitre" },
  { short: "salpingectomy", full: "salpingectomy" },
  { short: "salpingo-oophorectomy", full: "salpingo-oophorectomy" },
  { short: "hysterectomy", full: "hysterectomy" },
  { short: "lap chole", full: "laparoscopic cholecystectomy" },
];

/**
 * Known non-English-script slips, mapped to the English they almost
 * certainly stand for (offered as a one-tap suggestion, never applied
 * automatically). "अरसो" (Devanagari) → "RSO".
 */
export const SCRIPT_FIXES: Record<string, string> = {
  "अरसो": "RSO",
  "आरएसओ": "RSO",
  "बीएसओ": "BSO",
  "टीएएच": "TAH",
};

/**
 * Polyp-family and "pseudo-" vocabulary. Easy for speech-to-text to mishear or
 * drop: a lone "no polyps" can be "pseudopolyps". Listed as keyterms (so STT
 * listens for them) and in the Cleaner's reference vocabulary (so they're
 * spelled right). They are never added to a report on their own.
 */
export const POLYP_TERMS = [
  "polyp", "polyps", "polypoid", "polypoidal", "polypectomy",
  "pseudopolyp", "pseudopolyps", "inflammatory polyp", "hyperplastic polyp",
  "adenomatous polyp", "sessile polyp", "pedunculated polyp",
  "pseudomembrane", "pseudostratified", "pseudocyst",
];

/**
 * Terms written as a single word, never split. Speech-to-text often hears
 * them as two words ("ulcerative proliferative", "fibro collagenous"); they
 * are keyterms (so STT listens for them) and reference vocabulary (so the
 * Cleaner spells them as one word). See also the MISHEARINGS that join the
 * common split forms.
 */
export const COMPOUND_TERMS = [
  "ulceroproliferative", "polypoidal", "fibrocollagenous", "fibrocollagenised", "fibrofatty", "fibromuscular",
  "fibrovascular", "fibroadipose", "haemorrhagic", "hemorrhagic", "mucopurulent", "mucohaemorrhagic",
  "corticomedullary", "nodulocystic", "papillomatous", "osteocartilaginous", "fibrocalcific",
  "mucinous", "myxoid", "perivascular", "periductal", "clinicopathological",
];

export function packKeyterms(): string[] {
  return [
    ...["bit", "bits", "firm", "cassette", "cassettes", "formalin", "cores", "linear", "cystic", "excision"],
    ...["toe", "finger", "great toe", "thumb", "nail bed", "left", "right"],
    ...POLYP_TERMS,
    ...ABBREVIATIONS.flatMap((a) => [a.short, a.full]),
    ...SPECIMEN_TYPES.map((s) => s.type),
    ...COMPOUND_TERMS,
    ...MICROSCOPY_PHRASES.filter((p) => p.split(" ").length <= 3),
    ...Object.values(DIAGNOSES_BY_SITE).flat(),
    ...SITES.flatMap((s) => s.aliases),
  ];
}

/**
 * Reference vocabulary for the Cleaner (spelling only) and the Segmenter
 * (recognising specimens and phrases). Sorted and de-duplicated so the
 * cached prompt stays byte-identical.
 */
export function referenceVocabulary() {
  const uniq = (xs: string[]) => [...new Set(xs.map((x) => x.toLowerCase()))].sort((a, b) => a.localeCompare(b, "en"));
  return {
    specimenTypes: uniq(SPECIMEN_TYPES.flatMap((s) => [s.type, ...s.aliases])),
    sites: uniq([...SITES.flatMap((s) => s.aliases), ...LATERALITY]),
    grossing: uniq(GROSSING_PHRASES),
    microscopy: uniq([...MICROSCOPY_PHRASES, ...POLYP_TERMS, ...COMPOUND_TERMS]),
    diagnoses: uniq(Object.values(DIAGNOSES_BY_SITE).flat()),
  };
}

/** Which specimen type and site a text is about (for choosing similar examples). */
export function detectSpecimen(text: string): { specimen_type: string | null; site: string | null } {
  const t = ` ${text.toLowerCase().replace(/[^a-z0-9 ]/g, " ").replace(/\s+/g, " ")} `;
  const longestHit = <T,>(items: T[], names: (x: T) => string[]) => {
    let best: { item: T; len: number; at: number } | null = null;
    for (const item of items) {
      for (const n of names(item)) {
        const at = t.indexOf(` ${n.toLowerCase()} `);
        if (at >= 0 && (!best || n.length > best.len || (n.length === best.len && at < best.at))) best = { item, len: n.length, at };
      }
    }
    return best?.item ?? null;
  };
  const type = longestHit(SPECIMEN_TYPES, (s) => [s.type, ...s.aliases]);
  const site = longestHit(SITES, (s) => [s.site, ...s.aliases]);
  return { specimen_type: type?.type ?? null, site: site?.site ?? null };
}
