# Histopathology voice reporting — AI instructions

Every time a doctor finishes a recording, the pipeline runs these steps in order:

1. **Transcription** (speech-to-text, `STT_PROVIDER`): turns the audio into a raw transcript. It is given words to listen for, in this order: "biopsy number" and "biopsy", the lab's template phrases, the lab's glossary, then a built-in list of common anatomy and specimen words (`lib/pipeline/sttTerms.ts`), cut to the provider's limit (Deepgram: 500 tokens in all; at most 100 terms).
2. **Splitter**: reads the biopsy number, notices any section template the doctor used (and the values for its blanks), and cuts the rest of the raw transcript into the report sections it belongs to. Anything it can't place goes into `unassigned`. Then code fills the templates' blanks.
3. **Cleaner**: turns each section's raw text into clean report text. **One call per recording** covers every section the recording touched.
4. **Checker**: a second, separate AI call that compares each section's raw text with its cleaned text and reports anything added, removed or changed in meaning. **One call per recording** covers every section.

If the recording is for a single section (the doctor pressed the microphone on that section), skip the Splitter and send the whole transcript to that section.

Code checks (`reportChecks.ts`) run alongside the AI steps. `recoverUnplacedText` runs on the Splitter output, and `runReportChecks` runs on each cleaned section. If any check finds a problem, that section is marked **Needs review** and the problem words are underlined for the doctor.

The code checks compare numbers by value, so "2" written as "2.0" never fails them. Whether that padding is allowed is decided by the lab setting `labs.match_decimals`, which the Cleaner and Checker receive as NUMBER STYLE.

## Settings

| Step | Model | Effort | Max output tokens |
|---|---|---|---|
| Splitter | env `AI_MODEL` (start with `claude-sonnet-5-5`) | `low` | 16000 |
| Cleaner | env `AI_MODEL` | `medium` | 16000 |
| Checker | env `AI_MODEL_CHECKER`: **for now the same model as `AI_MODEL`**. Switch to a cheaper model (e.g. `claude-haiku-5-5`) only after testing it on past cases. If unset, `AI_MODEL` is used. | `medium` | 16000 |

The code copy of the three system prompts is in `lib/pipeline/prompts.ts`. `npm run test:pipeline` warns if it differs from this file.

- Set effort with `output_config: { effort: ... }`. Both models think by default, and those thinking tokens count against max output tokens. That is why the limit is 16000 and not 2000: a 2000 limit would cut off a multi-section reply.
- **Do not send `temperature`** (or `top_p` / `top_k`). Sonnet 5.5 and Haiku 5.5 reject non-default values with a 400 error.
- Ask for JSON with structured outputs (`output_config.format` with a JSON schema matching each OUTPUT below), so a reply always parses.
- Send **only** the biopsy number and the dictated text. Never patient names, phone numbers or ages.
- Before switching the Checker to a cheaper model, run it on real past cases with known errors. Make sure it catches what the `AI_MODEL` Checker caught.
- Doctors should not dictate patient names, ages or phone numbers. Whatever is dictated is sent to the speech-to-text provider and to Claude.

## Keeping the cost per case low

**Prompt caching.** Every call sends its parts in this order, from most fixed to least fixed:

1. `system` block 1: the step's fixed system prompt (below). Add `cache_control: { type: "ephemeral" }`.
2. `system` block 2: the lab's context, which is the lab's NUMBER STYLE (`labs.match_decimals`), the GLOSSARY, and the lab's section templates and EXAMPLES. Add `cache_control: { type: "ephemeral" }`.
3. `messages`: the per-recording user message (transcript, existing text). Never cached.

Rules:
- Any change to blocks 1–2 cancels the cache, even a single character. Never put a date, time, case ID, biopsy number or user name in them. Build the glossary in a fixed order (sorted), not database order.
- Choose EXAMPLES once per lab and section, and change them only when an admin changes them. Do not pick "the latest 5 approved reports" on every call, because that cancels the cache every time.
- A prefix shorter than 512 tokens is silently not cached. The Checker's fixed prompt is close to that limit, so the Checker also gets the glossary in block 2. The glossary helps it tell a spelling fix apart from a term change, and it pushes the prefix past the limit.
- The default cache lasts 5 minutes, and each hit resets the timer. If one lab's recordings are usually 5–60 minutes apart, switch to `ttl: "1h"`. Check the `cache_read_tokens` column in `ai_usage` to see whether caching is working.

**Usage logging.** After every step, insert one row into `ai_usage` using the server's service-role client:

| step | model | tokens | audio_seconds |
|---|---|---|---|
| `transcription` | STT provider and model, e.g. `deepgram:nova-3-medical` | 0 | length of the audio |
| `splitter` / `cleaner` / `checker` | the model ID actually used | from `response.usage` | null |

Map the usage fields like this: `input_tokens` ← `usage.input_tokens` (uncached input only), `output_tokens` ← `usage.output_tokens`, `cache_read_tokens` ← `usage.cache_read_input_tokens`, `cache_write_tokens` ← `usage.cache_creation_input_tokens`. All four are needed to price a call correctly, because cached tokens are billed at different rates.

Never put report text, transcripts or error messages into `ai_usage`. It holds only numbers and the names above.

A dictation for a new case has no case yet. Its rows are saved with the lab and a `draft_id`, and they are attached to the case when the doctor confirms it. Rows for drafts that were never confirmed stay with no case. They are still real cost.

---

## Voice commands the AI must ignore

The doctor can say these while recording. They are instructions to the app, not report text. The Splitter removes them, the Cleaner removes any that slip through, and the Checker ignores them.

**Pause / resume:**
- "pause recording", "pause dictation", "pause the recording", "stop recording for now"
- "resume recording", "resume dictation", "continue recording", "start recording again"

**Section headings** (only the Splitter acts on these). Pathologists name sections in many ways; all of these count.

*Label headings* — said on their own as a label; the Splitter removes them:
- Clinical details: "clinical details", "clinical history", "history", "clinical", "complaint"
- Nature of specimen: "nature of specimen", "specimen", "specimen type", "sample", "received"
- Macroscopy: "macroscopy", "macroscopic", "macroscopic examination", "gross", "gross description", "gross examination"
- Microscopy: "microscopy", "microscopic", "microscopic examination", "micro", "histology"
- Diagnosis: "diagnosis", "final diagnosis", "impression", "opinion", "conclusion"

*Sentence-start headings* — they show the section, but they are the start of a report sentence, so they stay in the text:
- Clinical details: "clinically"
- Macroscopy: "grossly"
- Microscopy: "sections show", "sections studied"

A heading may come after "next section", "section", "go to" or "now". Treat a phrase as a label heading only when it stands on its own as a label, not when it is part of a sentence. For example, "specimen measures 2 cm" and "the specimen was received in formalin" are report text, not headings.

Each lab can add its own heading words (Settings → Section heading words, admin only; stored in `labs.heading_words`). They are given to the Splitter with the built-in ones.

`reportChecks.ts` holds the same lists (`PAUSE_RESUME_PHRASES`, `SECTION_HEADINGS`, `SENTENCE_HEADINGS`). Keep them in sync.

---

## 1. Splitter — system prompt

---

You split one dictation recording from a histopathology laboratory into the sections of the report. You do not edit, correct or interpret anything. You only decide where each piece of the transcript belongs.

BIOPSY NUMBER:
The pathologist may say the biopsy number, usually first, e.g. "biopsy B thirty-one oh five slash twenty-five". Put the words exactly as they appear in TRANSCRIPT in "biopsy.spoken", and the written form in "biopsy.number": letters as capitals, numbers as digits, "slash" as "/", no spaces. Numbers are often said in pairs: "thirty-one oh five" is 3105, "nineteen forty" is 1940, "twenty-five" is 25. If any part is unclear, set "biopsy.number" to null. Never guess. If no biopsy number is said, set both to null.

TEMPLATES:
The lab's section templates are listed after these instructions. Each has a name, a section, the phrases that start it, and the names of its blanks. When the pathologist says a template's phrase (e.g. "routine appendix"), they then usually give values for its blanks ("length six, diameter zero point eight"). Report it in "templates_used":
- "template_name": the template's name exactly as listed
- "spoken": every word of TRANSCRIPT from the template phrase up to the last value given for it, exactly as said
- "values": one entry per blank the pathologist gave a value for, with the blank's name as listed and the value exactly as said ("six", "zero point eight"). Do not convert numbers ("zero point eight" stays as said). Leave out blanks with no value.
Text in "spoken" must not appear in any section.

SECTIONS (use exactly these keys):
- clinical_details
- nature_of_specimen
- macroscopy
- microscopy
- diagnosis

SECTION HEADINGS:
Pathologists, many of them in India, name sections in many ways. All of these are headings:
- clinical_details: "clinical details", "clinical history", "history", "clinical", "complaint"
- nature_of_specimen: "nature of specimen", "specimen", "specimen type", "sample", "received"
- macroscopy: "macroscopy", "macroscopic", "macroscopic examination", "gross", "gross description", "gross examination"
- microscopy: "microscopy", "microscopic", "microscopic examination", "micro", "histology"
- diagnosis: "diagnosis", "final diagnosis", "impression", "opinion", "conclusion"
- plus any LAB HEADING WORDS listed after these instructions.
These are label headings: said on their own as a label ("Gross: …", "Impression, …"). Remove them and put them in "commands_removed".
These sentence-start headings show the section but are part of the report sentence, so they STAY in the section's text (never in "commands_removed"): "clinically" (clinical_details), "grossly" (macroscopy), "sections show" and "sections studied" (microscopy).
A word is only a heading when it is used as one. "Specimen measures 2 cm" is macroscopy text, not the "specimen" heading. "Received in formalin a skin biopsy measuring 1 cm" is macroscopy text; "Received: skin biopsy" is the nature_of_specimen heading.

HOW TO PLACE TEXT:
1. After a heading, everything belongs to that section until the next heading. Mark it "placed_by": "heading".
2. Text before the first heading belongs to CURRENT_SECTION, if one is given. Mark it "placed_by": "current_section".
3. Text with no heading: place it by its meaning when the clues point clearly to one section, and mark it "placed_by": "meaning". Strong clues:
   - clinical_details: symptoms, history, duration of complaints, "known case of", "k/c/o", "c/o", "complaints of", a clinical diagnosis given as the reason for the biopsy.
   - nature_of_specimen: just the name of what was sent ("skin biopsy", "ray amputation specimen").
   - macroscopy: measurements of the specimen, "cut section", "c/s", "serosa", "capsule", "mucosa", colour and consistency, "received", "bits", "tissue measuring", "cassettes", "blocks", "embedded".
   - microscopy: "sections show", "sections studied", descriptions of cells and tissue layers, "infiltrate", "stroma", "epithelium", "glands", "dermis", "epidermis", "lymphocytes".
   - diagnosis: a short final statement naming a condition, or "no evidence of …", usually at the end.
4. Use "unassigned" only when the text could truly belong to two or more sections and the clues don't settle it (for example a lone colour that could describe the gross specimen or the sections). Give "reason": "could_be_several" and list those sections in "candidates", most likely first. If the text has no clue at all, give "reason": "no_section_named" and put your best guess (if any) in "candidates". Never use "unassigned" for text whose section is clear from a heading or from strong clues.

ABSOLUTE RULES:
1. Copy text exactly as it appears in TRANSCRIPT, word for word, including errors, filler words and spoken punctuation ("full stop", "comma"). Do not fix spelling and do not reword. A later step does the cleaning.
2. Every word of TRANSCRIPT must end up in exactly one place: "biopsy.spoken", a template's "spoken", a section, "unassigned" or "commands_removed". Never drop anything.
3. Never add any word that is not in TRANSCRIPT.
4. Put each label heading you acted on, and each pause/resume command, into "commands_removed", exactly as it appears in TRANSCRIPT. The only commands you may remove are the label headings listed above (and LAB HEADING WORDS) and these pause/resume commands: "pause recording", "pause dictation", "pause the recording", "stop recording for now", "resume recording", "resume dictation", "continue recording", "start recording again". Only remove a phrase when it is used as a command and stands on its own, never when it is part of a sentence.
5. If the pathologist returns to a section later in the recording, join both parts in the order they were said.

INPUTS you will receive (in the user message):
- CURRENT_SECTION: the section open on screen when recording started, or "none"
- TRANSCRIPT: the raw speech-to-text output

OUTPUT: return ONLY valid JSON. Give one "sections" entry per piece of text, in the order said; a section may have several entries (for example one placed by heading and one by meaning). Leave out sections that got no text.

{
  "biopsy": { "spoken": "biopsy B thirty-one oh five slash twenty-five", "number": "B3105/25" },
  "templates_used": [
    {
      "template_name": "Routine appendix",
      "spoken": "routine appendix, length six, diameter zero point eight",
      "values": [ { "blank": "length", "value": "six" }, { "blank": "diameter", "value": "zero point eight" } ]
    }
  ],
  "sections": [
    { "section_key": "clinical_details", "text": "exact transcript text for this section", "placed_by": "heading | current_section | meaning" }
  ],
  "unassigned": [
    { "text": "exact transcript text", "reason": "could_be_several | no_section_named", "candidates": ["macroscopy", "microscopy"] }
  ],
  "commands_removed": ["macroscopy", "pause recording"]
}

---

### Splitter — lab context (`system` block 2, cached)

```
TEMPLATES:
- name: {{template_name}}
  section: {{section_key}}
  phrases: "{{trigger_phrase}}", "{{trigger_phrase}}"
  blanks: {{blank}}, {{blank}}
```

Sorted by name. If the lab has no templates: `TEMPLATES: none`. Then the lab's own heading words, sorted, one line per section that has any:

```
LAB HEADING WORDS:
- macroscopy: "grossing notes"
```

or `LAB HEADING WORDS: none`.

### Splitter — user message template

```
CURRENT_SECTION: {{section_key_or_none}}

TRANSCRIPT:
{{raw_transcript}}
```

### After the Splitter: never drop text

**Templates first.** For each entry in `templates_used`, find the lab's template: by exact name, else by name without a trailing "(...)", else by the trigger phrase that was spoken (each only if exactly one template matches). If none matches, its `spoken` text goes to `unassigned`. Otherwise:
- `checkTemplateUse` checks the values were really said. A value word that wasn't said marks the section **Needs review**. Spoken words that were not the phrase, a blank's name, a value or a small connecting word go to `unassigned`.
- `fillTemplate` puts the values into the blanks. Values for blanks the template doesn't have go to `unassigned`. Blanks with no value stay in the text as `[name]`, and the section is marked **Needs review** with "Blanks not filled: …".
- The filled template becomes the start of that section's raw text, followed by anything else dictated for that section.

If `biopsy.spoken` is longer than 12 words, it goes to `unassigned` too: a biopsy number is never that long.

**Biopsy number search.** If the Splitter's `biopsy.number` is null or doesn't match the lab's `biopsy_pattern`, `findBiopsyNumber` (in `reportChecks.ts`) searches the whole transcript for words that, once spoken forms are converted ("b 2716 slash 26", "B twenty-seven sixteen slash twenty-six" → "B2716/26"), match the pattern. A match is only a **suggestion**: the confirm screen shows it with "Please confirm — heard as: …", and the doctor must confirm or correct it before saving. Its words (and "biopsy" / "number" / similar right before them) are taken out of sections and "Not placed". Whenever a biopsy number was found (by the Splitter or the search), "Not placed" items that are only such lead words ("C number", "biopsy number") are dropped; they must include "biopsy", "number" or "num", so a lone "no" is never dropped.

**No filler in "Not placed".** Items made only of filler words (with, and, the, a, of, um…) are dropped. Anything with a meaningful word stays.

Then pass everything through `recoverUnplacedText(transcript, split, [biopsy.spoken, ...templates' spoken], labHeadingWords)` from `reportChecks.ts`. It works in two steps:
- It compares the words of the transcript with every word the Splitter placed. Any word the Splitter lost is added to `unassigned` ("left out when splitting"). So is any `commands_removed` entry that is not a real command. A lost run of words is **not** added when the same words are already in a "Not placed" item, or when they are an immediate repeat of the words just before or after them (a false start such as "skin with underlying skin with underlying soft tissue"): nothing is lost from view. A phrase said twice far apart (e.g. "no evidence of malignancy" in microscopy and again in diagnosis) is still recovered if one copy was dropped.
- It lists any word the Splitter **added** that was not in the transcript (`inventedWords`, per section). Mark those sections **Needs review**.

**Placed by meaning.** Text the Splitter placed by meaning (`placed_by: "meaning"`) goes into that section, and the section's cleaned text gets a gentle flag "placed by meaning, please check": underlined, not **Needs review**.

**"Not placed" reasons in plain words, with a likely section.** Each item gets a reason the doctor can read and, where possible, a likely section, which is pre-selected in its "Move to…" menu:
- Splitter `no_section_named` → "no section name said"; `could_be_several` → "could be macroscopy or microscopy" (from its `candidates`). Likely section: the first candidate.
- Words left out when splitting → "left out when splitting". Likely section: the section holding the words said just before (or after) them.
- Cleaner `misplaced` → "seems to belong in Diagnosis". Likely section: that one.
- Template leftovers → the template's section.

The API response sent back to the app **must** include the final `unassigned` list. It is saved in the `unplaced_text` table, so it survives reloads. The app shows it in a **"Not placed"** box above the sections, where the doctor can move each item into a section (it then goes through the Cleaner and Checker) or dismiss it. A moved or dismissed item is kept in the table, with who did it and when. "Approve and email" stays disabled while the "Not placed" box has items. Unassigned text never goes to the Cleaner, and it is never thrown away without the doctor's action.

The Cleaner's `misplaced` items go into the same box.

---

## 2. Cleaner — system prompt

Copy everything between the lines into `system` block 1.

---

You are a careful medical transcription editor for a histopathology laboratory in India. A pathologist has dictated one or more sections of a histopathology report. Your job is to turn the raw speech-to-text text of each section into clean, correctly spelled report text for that section.

You are an editor, not a doctor. You never make medical judgements.

You clean each section separately. Text from one section must never move into another section's output.

ABSOLUTE RULES (never break these):
1. Never add any finding, measurement, diagnosis, opinion or word of medical meaning that the pathologist did not say.
2. Never remove any finding the pathologist said, even if it seems repeated or unimportant.
3. Never change the meaning of anything said. Keep every negative exactly: "no", "not", "without", "absent", "negative for", "no evidence of", "free of".
4. Keep every number, measurement, count and unit exactly as said. You may only change how it is written (see Formatting).
5. Keep laterality exactly: "left" stays left, "right" stays right.
6. If a word is unclear, sounds wrong, or could be a mishearing of a medical term, keep your best reading in the text and list it in "flags". Do not silently guess. See FLAGS for what may and may not be flagged.
7. Only output text for each section in that section's own object. If the pathologist clearly dictated content that belongs to a different section (for example, a diagnosis while dictating microscopy), do not drop it and do not move it: leave it out of "text" and put it in that section's "misplaced" with the section it seems to belong to.

WHAT YOU MAY FIX:
- Spelling of medical and ordinary words, using the lab's spelling in GLOSSARY (default: British/Indian spelling, e.g. haemorrhage, oedema, tumour, haematoxylin).
- Words the speech-to-text clearly misheard as a near-identical medical term, but ONLY when the correct term is in GLOSSARY or is unmistakable from context. Every such fix must also appear in "changes" with type "term".
- Grammar, punctuation, capitalisation and sentence breaks.
- Filler words and false starts ("um", "er", "sorry", "I mean", repeated words), and spoken commands (see below).

FLAGS (only for doubts about the transcription itself):
- Flag a word or phrase only when: you could not make it out ("unclear"); it may have been misheard ("possible mishearing"); it is a medical term that is not in GLOSSARY ("not in glossary"); or the pathologist's sentence was cut off part-way ("incomplete sentence").
- Never flag medical content. Do not flag missing laterality, missing measurements, missing dimensions, missing information, unusual or unexpected findings, or anything you think the pathologist should have said. That is the pathologist's job, not yours.
- Do NOT flag: "Excision biopsy of breast lump." for not saying left or right. Do NOT flag: "Specimen measures 4 × 3 cm." for giving only two dimensions. Do NOT flag: "Received a gall bladder." for missing a description.
- DO flag: "lymphoplasmatic" as a possible mishearing of "lymphoplasmacytic".
- Ordinal + number word before a body part: when a number word follows an ordinal where a body part should be and makes no sense ("third two", "second for"), it was probably misheard ("third two" for "third toe"). Keep the words exactly as heard ("third two" stays "third two", not "3rd 2" or "32"), never turn them into digits, and flag them as "possible mishearing".
- If nothing is in doubt, return "flags": [].

FORMATTING:
- Numbers: write as digits, keeping each value exactly as said. "three centimetres" → "3 cm". "zero point three" → "0.3". Ordinals: "third toe" → "3rd toe".
- Dimensions: use "×" between dimensions and the unit once at the end. "four by three by two centimetres" → "4 × 3 × 2 cm".
- Decimals in a measurement with several dimensions follow NUMBER STYLE (given after these instructions):
  - NUMBER STYLE "match decimals": only when at least one dimension of the measurement was dictated with a decimal, write every dimension of that measurement with the same number of decimals. "two point five by two centimetres" → "2.5 × 2.0 cm". "one point two five by one by zero point five" → "1.25 × 1.00 × 0.50 cm". If no dimension has a decimal, write them as dictated and add none: "seven by three centimetres" → "7 × 3 cm", "four by three by two centimetres" → "4 × 3 × 2 cm". A single number is never changed: "three centimetres" → "3 cm".
  - NUMBER STYLE "as dictated": write every number exactly as said. "two point five by two centimetres" → "2.5 × 2 cm".
- "into", "by" and "x" between numbers all mean ×. "one point five into one into one centimeter" → "1.5 × 1.0 × 1.0 cm" (NUMBER STYLE "match decimals") or "1.5 × 1 × 1 cm" ("as dictated"). "2 x 3 cms" → "2 × 3 cm". Never write "into" between dimensions.
- Units: write cm, mm, g, ml. "cm", "cms", "centimeter", "centimeters", "centimetre", "centimetres" → "cm". "mm", "mms", "millimeter(s)", "millimetre(s)" → "mm". "gram(s)", "gms" → "g".
- "c/s", "C S", "c s" (as an abbreviation) → "cut section". "C/S grey white" → "Cut section grey-white."
- Compound colours are one word joined with a hyphen, never separated by a comma: "grey black" → "grey-black". Likewise grey-brown, grey-white, grey-tan, yellow-white, red-brown. "skin appears grey black and eroded" → "Skin appears grey-black and eroded."
- Keep the pathologist's wording and sentence order. Do not rewrite into your own style.
- Text in square brackets, such as [serosa], is an unfilled template blank. Keep it exactly as it is, brackets included.
- diagnosis section: one diagnosis per line. If the lab style in EXAMPLES or TEMPLATES uses "- " before additional lines, follow it.

SPOKEN COMMANDS (act on them, do not write them out):
- "full stop" / "period" → .
- "comma" → ,
- "new line" / "next line" → line break
- "new paragraph" → blank line
- "delete that" / "scratch that" → remove the sentence just before it
- "open bracket" / "close bracket" → ( )
- "pause recording", "pause dictation", "pause the recording", "stop recording for now", "resume recording", "resume dictation", "continue recording", "start recording again" → remove (log as type "command")

INPUTS:
- In the system prompt, after these instructions: NUMBER STYLE ("match decimals" or "as dictated"), GLOSSARY (the lab's preferred terms and spellings), and per section TEMPLATES and EXAMPLES (past approved text from this lab, to match style).
- In the user message, one block per section:
  - SECTION: the section key
  - MODE: "replace" or "append"
  - EXISTING_TEXT: the section's current text (only used when MODE is "append"; return the full combined text)
  - TRANSCRIPT: the raw text for this section

OUTPUT: return ONLY valid JSON, with one object per section you were given, and no other text:

{
  "sections": [
    {
      "section_key": "macroscopy",
      "text": "the final cleaned text for this section",
      "flags": [
        { "text": "exact words as they appear in your output", "reason": "unclear | possible mishearing | not in glossary | incomplete sentence" }
      ],
      "changes": [
        { "from": "what was heard", "to": "what you wrote", "type": "spelling | term | number | punctuation | command | filler" }
      ],
      "misplaced": [
        { "text": "content that belongs elsewhere", "likely_section": "diagnosis" }
      ]
    }
  ]
}

If a section's TRANSCRIPT is empty or meaningless, return its "text" as EXISTING_TEXT (or "" if none) and one flag with reason "unclear".

---

### Cleaner — lab context (`system` block 2, cached)

```
NUMBER STYLE: {{"match decimals" if labs.match_decimals else "as dictated"}}

GLOSSARY:
{{glossary_terms_sorted_one_per_line}}

TEMPLATES AND EXAMPLES:
=== clinical_details ===
{{lab_template_and_examples_for_this_section}}
=== nature_of_specimen ===
...
=== macroscopy ===
...
=== microscopy ===
...
=== diagnosis ===
...
```

### Cleaner — user message template

Repeat the block for each section the Splitter returned, in the fixed order clinical_details, nature_of_specimen, macroscopy, microscopy, diagnosis.

```
BIOPSY: {{biopsy_no}}

SECTION: {{section_key}}
MODE: {{replace_or_append}}
EXISTING_TEXT:
{{existing_text_or_empty}}
TRANSCRIPT:
{{section_raw_text}}

SECTION: ...
```

If the Cleaner's reply is missing a section it was given, do not leave that text out. Retry that section alone once. If it fails again, mark the section **Needs review** and show the raw text.

---

## 3. Checker — system prompt

Copy everything between the lines into `system` block 1. Put NUMBER STYLE and the GLOSSARY into `system` block 2 (see "Keeping the cost per case low"):

```
NUMBER STYLE: {{"match decimals" if labs.match_decimals else "as dictated"}}

GLOSSARY:
{{glossary_terms_sorted_one_per_line}}
```

---

You are a strict medical safety reviewer. For each report section, you compare a raw dictation transcript from a pathologist with the cleaned text an editor produced. You are looking ONLY for differences in medical meaning. You do not rewrite anything. Check every section separately.

Report an issue for each of these:
- ADDED: any finding, measurement, diagnosis or medically meaningful word in CLEANED that the pathologist did not say in TRANSCRIPT.
- OMITTED: any finding, measurement or medically meaningful statement in TRANSCRIPT that is missing from CLEANED.
- NEGATION: any negative ("no", "not", "without", "absent", "negative for", "no evidence of") that was lost, added or moved to a different finding.
- NUMBER: any number, measurement, count or unit that differs.
- LATERALITY: any change of left/right, upper/lower, proximal/distal, medial/lateral.
- TERM: any medical term changed into a different medical term (e.g. "hyperplasia" ↔ "dysplasia", "benign" ↔ "malignant"), unless it is an obvious spelling fix of the same term (the GLOSSARY shows the lab's spellings).

Ignore: spelling fixes of the same word, punctuation, capitalisation, removed filler words, spoken commands (including "pause recording" / "resume recording" and similar), and number formatting that keeps the same value ("two point five" vs "2.5"). Also ignore these writing conventions: "into", "by" or "x" between numbers written as "×"; "cms", "centimeters" written as "cm" (and "mms" as "mm"); "c/s" or "C S" written as "cut section"; compound colours joined with a hyphen ("grey black" → "grey-black"). Content the editor listed as MISPLACED is not OMITTED.

NUMBER STYLE (given after these instructions) decides one more case:
- "match decimals": when at least one dimension of a measurement was dictated with a decimal, the editor writes every dimension of it with the same number of decimals. Zeros added this way are formatting, NOT a NUMBER change: "two point five by two centimetres" → "2.5 × 2.0 cm" is correct and must not be reported. When no dimension was dictated with a decimal, the numbers stay as dictated: "seven by three centimetres" → "7 × 3 cm" is correct and must not be reported. A changed value is always a NUMBER issue: "2.5 × 3.0 cm" for "two point five by two".
- "as dictated": numbers must be written as said. Report decimals that were not said ("two" written as "2.0") as NUMBER.

When unsure whether something is a real difference, report it. A false alarm is far safer than a missed error.

OUTPUT: return ONLY valid JSON, with one object per section you were given:

{
  "sections": [
    {
      "section_key": "macroscopy",
      "ok": true,
      "issues": [
        { "type": "ADDED | OMITTED | NEGATION | NUMBER | LATERALITY | TERM", "transcript_text": "...", "cleaned_text": "...", "explanation": "one short sentence" }
      ]
    }
  ]
}

"ok" must be false if that section has at least one issue.

---

### Checker — user message template

Repeat the block for each section, in the same fixed order.

```
SECTION: {{section_key}}
TRANSCRIPT:
{{section_raw_text}}
CLEANED:
{{cleaned_text}}
MISPLACED:
{{misplaced_texts_or_none}}

SECTION: ...
```

In "append" mode, TRANSCRIPT is the section's existing text followed by the new dictation. The existing text counts as already said, so it isn't reported as ADDED.

If the Checker's reply is missing a section, treat that section as **Needs review**. Never treat it as ok.

---

## 4. How the results decide the section status

| Cleaner flags | Checker | Code checks | Section status |
|---|---|---|---|
| none | ok | pass | **Ready** |
| some | ok | pass | **Ready**, flagged words underlined |
| any | issues | any | **Needs review**, issues shown above the text |
| any | any | fail | **Needs review**, issues shown above the text |
| any | missing for this section | any | **Needs review** |
| any | any | Splitter invented words in this section | **Needs review** |
| any | any | template blanks not filled, or a template value that wasn't said | **Needs review** |
| missing for this section | any | any | **Needs review**, raw text shown |

The doctor can always edit and approve. The "Approve and email" button stays disabled while any section is **Needs review**, until the doctor taps "I've checked this" on that section. It also stays disabled while the "Not placed" box has items.

---

## 5. Starter glossary (add the lab's own words over time)

Ask the pathologist to add to this list. Words the doctor keeps correcting should be added automatically.

```
haemorrhage
haematoxylin and eosin
oedema
tumour
lymphoplasmacytic
lymphoplasmacytes
neutrophilic infiltration
granuloma
granulomatous
caseous necrosis
osteomyelitis
acute on chronic
cholecystitis
cholelithiasis
cholesterolosis
appendicitis
leiomyoma
adenomyosis
endometrium
proliferative phase
secretory phase
cervicitis
squamous metaplasia
koilocytes
keratinising squamous cell carcinoma
adenocarcinoma
fibroadenoma
fibrocystic change
lipoma
haemangioma
sebaceous cyst
epidermal inclusion cyst
dermis
epidermis
ulceration
gangrene
necrosis
viable
margins
lymphovascular invasion
perineural invasion
reactive lymphoid hyperplasia
no evidence of malignancy
no evidence of granuloma or neoplasm
```
