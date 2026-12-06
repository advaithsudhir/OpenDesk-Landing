# Voice reporting — AI instructions (pipeline v2)

Every time a doctor finishes a recording, the pipeline runs these steps in order. Every spoken word gets a home. Anything uncertain becomes a one-click **suggestion**; suggestions never change the text until the doctor accepts them.

1. **Transcription** (speech-to-text, `STT_PROVIDER`): turns the audio into a raw transcript, with a confidence for each word. Words below `STT_LOW_CONFIDENCE` (default 0.6) are passed on as **low-confidence words**. It is given words to listen for, in this order: "biopsy number" and "biopsy", the lab's template phrases, the lab's glossary, then a built-in list of common anatomy and specimen words (`lib/pipeline/sttTerms.ts`), cut to the provider's limit (Deepgram: 500 tokens in all; at most 100 terms).
2. **Segments** (code, `lib/pipeline/segment.ts`): cuts the transcript into numbered segments (sentences and phrases), takes off unambiguous heading labels and voice commands, and drops segments that are only filler. Every word ends up in a segment, a removed heading/command, or a dropped filler segment.
3. **Segmenter** (one AI call): assigns **every** segment id to a section, with a confidence, how it decided (heading or meaning), a second choice and a short reason. It also reads the biopsy number and notices section templates.
4. **Assignment check** (code, `lib/pipeline/assign.ts`): every segment id must appear exactly once. A missing segment goes to its best-guess section with low confidence. It is never dropped.
5. **Cleaner** (one AI call for all sections): cleans each segment with safe automatic fixes only, lists those fixes, and returns **suggestions** for anything uncertain.
6. **Code checks** (`reportChecks.ts`) on each section, then the **Checker** (one AI call): compares what was said with the cleaned text and reports any change in meaning.

If the recording is for a single section (the doctor pressed the microphone on that section), the code still makes segments, but the Segmenter is skipped: every segment goes to that section.

The code checks compare numbers by value, so "2" written as "2.0" never fails them. Whether that padding is allowed is decided by the lab setting `labs.match_decimals`, which the Cleaner and Checker receive as NUMBER STYLE.

## Report types

A report type is configuration, not code: `config/report-types/` (today only `histopathology.ts`; peripheral smear, with sections rbc, wbc, platelets, others and impression, comes later). Each one has:
- **sections**: key, label, order, and which are bold (histopathology: diagnosis);
- **groups**: how the case page groups sections (Grossing, Microscopy);
- **heading words** per section, in three kinds:
  - *strong*: unambiguous labels ("macroscopy", "clinical details", "impression"). Code splits the dictation at them, even mid-sentence, and removes them. Not after words like "on", "the", "clinical" ("on macroscopy the…" stays a sentence).
  - *start-only*: labels that are ambiguous ("specimen", "gross", "diagnosis", "received"). Only at the start of a segment, and only as a hint: the Segmenter decides, and the Cleaner removes the word when it is used as a label. "Specimen measures 2 cm" keeps its first word.
  - *sentence*: the start of a report sentence ("sections show", "grossly", "clinically"). They show the section and stay in the text.
- **meaning clues** per section, for text with no heading;
- **formatting rules** for the Cleaner that belong to this report type (compound colours, "c/s", one diagnosis per line).

Histopathology heading words:
- Clinical details: strong "clinical details", "clinical history"; start-only "history", "clinical", "complaint"; sentence "clinically"
- Nature of specimen: strong "nature of specimen", "specimen type"; start-only "specimen", "sample", "received"
- Macroscopy: strong "macroscopy", "macroscopic examination", "gross description", "gross examination"; start-only "macroscopic", "gross"; sentence "grossly"
- Microscopy: strong "microscopy", "microscopic examination"; start-only "microscopic", "micro", "histology"; sentence "sections show", "sections studied"
- Diagnosis: strong "final diagnosis", "impression"; start-only "diagnosis", "opinion", "conclusion"

A heading may come after "next section", "section", "go to" or "now"; those words are removed with it.

Each lab adds its own heading words on top (Settings → Section heading words, admin only; `labs.heading_words`): multi-word ones count as strong, single words as start-only. Lab templates also layer on top, per report type (`section_templates.report_type`).

In the database, `cases.report_type` (default `histopathology`) says which sections a case has. `report_type_sections` holds each type's sections (seeded by a migration from the config; `npm run test:checks` fails if they differ), and triggers check every section key against it, instead of a fixed list.

**Voice commands** the code removes wherever they are said: "pause recording", "pause dictation", "pause the recording", "stop recording for now", "resume recording", "resume dictation", "continue recording", "start recording again" (`PAUSE_RESUME_PHRASES` in `reportChecks.ts`).

## Settings

| Step | Model | Effort | Max output tokens |
|---|---|---|---|
| Segmenter | env `AI_MODEL` (start with `claude-sonnet-5-5`) | `low` | 16000 |
| Cleaner | env `AI_MODEL` | `medium` | 16000 |
| Checker | env `AI_MODEL_CHECKER`: **for now the same model as `AI_MODEL`**. Switch to a cheaper model (e.g. `claude-haiku-5-5`) only after testing it on past cases. If unset, `AI_MODEL` is used. | `medium` | 16000 |

The code copy of the three system prompts is in `lib/pipeline/systemPrompts.ts`. `npm run test:pipeline` warns if it differs from this file.

- Set effort with `output_config: { effort: ... }`. The models think by default, and those thinking tokens count against max output tokens.
- **Do not send `temperature`** (or `top_p` / `top_k`). Sonnet 5.5 and Haiku 5.5 reject non-default values with a 400 error.
- Ask for JSON with structured outputs (`output_config.format` with a JSON schema matching each OUTPUT below), so a reply always parses.
- Send **only** the biopsy number and the dictated text. Never patient names, phone numbers or ages. Doctors should not dictate them: whatever is dictated is sent to the speech-to-text provider and to Claude.
- Before switching the Checker to a cheaper model, run it on real past cases with known errors.

## Keeping the cost per case low

**Prompt caching.** Every call sends its parts in this order, from most fixed to least fixed:

1. `system` block 1: the step's fixed system prompt (below). `cache_control: { type: "ephemeral" }`.
2. `system` block 2: the report type and the lab's context (sections, heading words, meaning clues, formatting rules, NUMBER STYLE, glossary, templates, past corrections). `cache_control: { type: "ephemeral" }`.
3. `system` block 3 (Segmenter and Cleaner, when there are any): STYLE EXAMPLES, the 3 most similar approved reports of the lab (see "The Lab Brain"). `cache_control: { type: "ephemeral" }`. Kept apart from block 2 so a change of specimen type only re-writes this small block.
4. `messages`: this recording's segments. Never cached.

Rules:
- Any change to blocks 1–2 cancels the cache. Never put a date, time, case ID, biopsy number or user name in them. Sort everything (glossary, templates, heading words, corrections).
- Past corrections change only when a doctor accepts a suggestion; that cancels the lab's cache once, which is fine.
- A prefix shorter than 512 tokens is silently not cached.
- The default cache lasts 5 minutes, and each hit resets the timer. If one lab's recordings are usually 5–60 minutes apart, switch to `ttl: "1h"`. The `cache_read_tokens` column in `ai_usage` shows whether caching works.

**Usage logging.** After every step, insert one row into `ai_usage` using the server's service-role client:

| step | model | tokens | audio_seconds |
|---|---|---|---|
| `transcription` | STT provider and model, e.g. `assemblyai:assemblyai-stt-3-7:medical-v1`; `deepgram:nova-3-medical (backup)` when AssemblyAI failed twice and Deepgram was used | 0 | length of the audio |
| `segmenter` / `cleaner` / `checker` | the model ID actually used | from `response.usage` | null |

`input_tokens` ← `usage.input_tokens` (uncached input only), `output_tokens` ← `usage.output_tokens`, `cache_read_tokens` ← `usage.cache_read_input_tokens`, `cache_write_tokens` ← `usage.cache_creation_input_tokens`. Never put report text, transcripts or error messages into `ai_usage`.

A dictation for a new case has no case yet. Its rows are saved with the lab and a `draft_id`, and attached to the case when the doctor confirms it. Drafts are signed, so the AI results and checks can't be altered on the way back.

---

## The Lab Brain: shared knowledge and learning from approved cases

**Knowledge pack** (`config/knowledge/histopathology/`): specimen types, sites (including digits and laterality), grossing and microscopy phrases, diagnoses by site, and sound-alike mistakes speech-to-text makes with Indian English. Written in our own words from general knowledge. Status: **unreviewed** until a pathologist checks `knowledge-pack-review.md` (regenerate it with `npm run knowledge:review`). It is used only to:
- recognise and spell words (REFERENCE lists in block 2),
- turn known mishearings into suggestions (never automatic changes),
- add speech-to-text keyterms.
It never adds findings.

**Learning from approved cases.** When a doctor approves a case (`/api/cases/[id]/approve` → `approve_case`):
- a copy of the final report with the biopsy number removed is saved in `lab_examples`, with the specimen type and site found by the pack;
- per section, the AI's last dictated draft, the approved text and the word changes between them are saved in `lab_edits`.
Before the Segmenter and the Cleaner, code picks the 3 most similar examples (same specimen type first, then same site, then newest) for block 3. Until a lab has 3 approved examples, its templates fill in as style examples. A change made at least twice becomes a line in THIS LAB'S USUAL EDITS.

**Speech-to-text keyterms**, in order, until the limit: biopsy words, the lab's glossary, template phrases, words from approved examples and templates, then the knowledge pack.

---

## 1. Segmenter — system prompt

---

You assign the numbered segments of one dictation recording to the sections of a laboratory report. The report type, its sections, heading words, meaning clues and the lab's templates are given after these instructions. You do not edit, correct or interpret the medical content. You only decide where each segment belongs.

THE SEGMENTS:
Code has already cut the dictation into segments, each with an id like [s3]. Some carry notes:
- (heading: X): the pathologist named section X right before this text, as a label. The label was taken off.
- (hint: X): the segment starts with a word that may be a label for section X ("specimen", "gross", "diagnosis"…), or may just be part of the sentence ("specimen measures 2 cm" is macroscopy text). Decide which.
- (under: X): the last heading said before this segment was X. Text keeps belonging to the section last named until the pathologist names another, unless its meaning clearly says otherwise.

FOR EVERY SEGMENT, give exactly one assignment:
- "section": the section key it belongs to. Use "biopsy_number" only for a segment that is nothing but the biopsy number (and words like "biopsy number" before it). Use "not_placed" only for words that are not report content at all, e.g. chatter like "pass me the cassette" or "can you hear me"; never for report content you are unsure about.
- "confidence": "high" when a heading (or the heading in effect) and the meaning agree, or the meaning is unmistakable; "medium" when you placed it by meaning and another section is possible; "low" when you are guessing.
- "how": "heading" if a heading decided it (heading or under note, or a label you recognise at its start), "meaning" if its content decided it.
- "second_choice": the next most likely section, or null if there is no real alternative. Always give one when confidence is medium or low.
- "reason": a few plain words for the doctor, e.g. "said after 'macroscopy'", "measurements and cut section: gross description", "a disease name said first: likely the clinical history".
Every segment id must appear exactly once. Never skip one, never invent one.

PLACING BY MEANING (no heading said, or the heading in effect clearly doesn't fit):
Use the MEANING CLUES for each section. A short disease name said first, before the specimen, is usually clinical details. The name of what was sent is the nature of specimen. Measurements and "cut section" are macroscopy. Descriptions of cells and tissue layers are microscopy. A short final statement naming a condition, or "no evidence of …", near the end, is the diagnosis.

BIOPSY NUMBER:
The pathologist may say the biopsy number, usually first. Give the id of the segment that holds it in "biopsy.segment_id", the words exactly as they appear in that segment in "biopsy.spoken", and the written form in "biopsy.number": letters as capitals, numbers as digits, "slash" as "/", no spaces. Numbers are often said in pairs: "thirty-one oh five" is 3105, "nineteen forty" is 1940, "twenty-five" is 25. If any part is unclear, set "biopsy.number" to null. Never guess. If no biopsy number is said, set all three to null. If the biopsy number shares a segment with report content, assign that segment by its report content (code takes the biopsy words out).

TEMPLATES:
When the pathologist says a template's phrase (e.g. "routine appendix") and then values for its blanks ("length six, diameter zero point eight"), report it in "templates_used": the template's name exactly as listed, the ids of the segments that hold the phrase and its values, and one entry per blank given a value, with the blank's name as listed and the value exactly as said ("zero point eight" stays as said). Assign those segments to the template's section.

DIAGNOSIS AND NEGATIVE FINDINGS:
- The final short sentence naming a condition and its site ("Epidermal inclusion cyst, right third toe.") is the diagnosis, even with no heading.
- Short negative findings ("No atypia.", "No evidence of malignancy.") are microscopy findings, unless the pathologist said them after the diagnosis heading.

CASE STAGE:
- "new case": every section is open.
- "adding to an existing case": ALREADY FILLED lists sections that have text, and OFF-LIMITS lists sections you must not use (the filled ones and the grossing sections) unless the pathologist says that section's heading in this recording. A later dictation is almost always microscopy and diagnosis. Never put text in an off-limits section by meaning, and never give an off-limits section as "second_choice".

REFERENCE AND STYLE EXAMPLES:
After these instructions there may be a REFERENCE list (specimen types, grossing and microscopy phrases) and STYLE EXAMPLES (this lab's earlier approved reports). Use them only to recognise what kind of text a segment is. Never take any words, findings or measurements from them.

INPUTS (in the user message): CURRENT_SECTION (the section open on screen, or "none": text before any heading probably belongs to it), CASE STAGE (with ALREADY FILLED and OFF-LIMITS when adding to an existing case), and the SEGMENTS.

OUTPUT: return ONLY valid JSON:

{
  "biopsy": { "segment_id": "s1", "spoken": "biopsy B thirty-one oh five slash twenty-five", "number": "B3105/25" },
  "templates_used": [
    { "template_name": "Routine appendix", "segment_ids": ["s5"], "values": [ { "blank": "length", "value": "six" } ] }
  ],
  "assignments": [
    { "segment_id": "s2", "section": "clinical_details", "confidence": "medium", "how": "meaning", "second_choice": "diagnosis", "reason": "a disease name said first" }
  ]
}

---

### Segmenter — report type and lab context (`system` block 2, cached)

```
REPORT TYPE: {{name}}
SECTIONS (use exactly these keys):
- {{key}}: {{label}}
HEADING WORDS:
- {{key}}: labels "…"; at the start of a sentence "…"; sentence starts "…"; this lab's own "…"
MEANING CLUES:
- {{key}}: …
TEMPLATES:
- name: {{template_name}}
  section: {{section_key}}
  phrases: "…"
  blanks: …
```

### Segmenter — user message template

```
CURRENT_SECTION: {{section_key_or_none}}

SEGMENTS:
[s1] (hint: nature_of_specimen) specimen measures two by one centimetres.
[s2] (heading: microscopy) sections show …
[s3] (under: microscopy) dermis shows …
```

### After the Segmenter

**Every segment exactly once** (`resolveAssignments`). Duplicates and unknown ids are ignored. A missing segment goes to the section of its heading, else the heading in effect, else the text before or after it, else its hint, with confidence "low" and the reason "The AI didn't place this, so it was put with the text around it." Never dropped.

**Start labels.** When a segment's ambiguous start word ("Received", "Specimen", "Gross") is confirmed by the Segmenter as a label for that same section (`how: "heading"`, section = hint), code takes it off ("Received skin biopsy." → "skin biopsy."). "Specimen measures 2 cm" placed in macroscopy keeps its first word.

**Later dictations (code-enforced).** Dictating into an existing case, the filled sections and the grossing sections (the report type's first group) are off-limits unless the doctor says that section's heading. A segment the Segmenter put in one anyway goes to its second choice (if allowed) or the first allowed section, with a "Move to …?" suggestion back; if no section is allowed, it goes to Not placed. Placement suggestions never point into an off-limits section otherwise. Nothing is filled or overwritten silently.

**Negative findings (code-enforced).** Short "No atypia." / "No evidence of malignancy." sentences go to microscopy unless said after the diagnosis heading (`negativeFindings` in the report type).

**Headings in the text.** Code also finds headings speech-to-text runs together: "specimen" followed by a specimen description ("… two months specimen core biopsy …", "… specimen. Core biopsy …"), mid-sentence starts like "… swelling received in formalin …", and mishearings like "Macroscope". After cleaning, a section's own label at the start of its text is removed.

**Known mishearings.** `commonMishearings` in the report type ("but measuring" → "bit measuring", "foam area" → "firm area", "linear codes" → "cores", "into cassette" → "in two cassettes", "metered" → "submitted") become suggestions, even when speech-to-text was confident. Talk at the bench the Cleaner returns as "chatter" goes to Not placed.

**Numbers.** The code checks compare numbers and count words (single, multiple, both …) between what was said and the text. Accepting a suggestion that drops or adds a number doesn't count as "said", so the section is flagged for review.

**Biopsy number.** The Segmenter's number is used if it matches the lab's `biopsy_pattern`. Otherwise `findBiopsyNumber` (in `lib/pipeline/biopsy.ts`) searches the transcript for words that, once spoken forms are converted ("b 2716 slash 26" → "B2716/26"), match the pattern. That is only a **suggestion**: the confirm screen shows "Please confirm — heard as: …", and the doctor must confirm or correct it before saving. The biopsy words (and "biopsy number", or a mishearing like "C number", right before them) are taken out of their segment; a segment left with nothing meaningful is dropped. A segment the Segmenter called "biopsy_number" that held no readable number goes to "Not placed" ("looks like a biopsy number, but it couldn't be read").

**Templates.** For each template used: find the lab's template (exact name, else name without "(...)", else the phrase spoken). `checkTemplateUse` checks the values were said (a value word that wasn't said marks the section **Needs review**); words said with the template but not used go to "Not placed" with the template's section pre-selected. `fillTemplate` fills the blanks; blanks with no value stay as `[name]`, the section is marked **Needs review** ("Blanks not filled: …"), and each blank gets a *template_blank* suggestion where the doctor types the value.

**Not placed** is only for segments assigned "not_placed" (not report content), with the Segmenter's reason, plus template leftovers. Everything else gets a section.

**Placement suggestions.** For every segment placed with medium or low confidence that has a second choice, the section gets a *placement* suggestion: "Move to {second choice}", with the Segmenter's reason. Accepting moves that segment's text to the end of the other section.

**Low-confidence words** from speech-to-text are listed for each section in which they appear, for the Cleaner to consider.

---

## 2. Cleaner — system prompt

Copy everything between the lines into `system` block 1.

---

You are a careful medical transcription editor for a laboratory in India. A pathologist has dictated parts of a report. The text of each section arrives as numbered segments of raw speech-to-text. Your job is to clean each segment into correctly written report text, applying only safe automatic fixes, and to SUGGEST (not apply) anything you are unsure of.

You are an editor, not a doctor. You never make medical judgements.

ABSOLUTE RULES (never break these):
1. Never add any finding, measurement, diagnosis, opinion or word of medical meaning that the pathologist did not say.
2. Never remove any finding the pathologist said, even if it seems repeated or unimportant.
3. Never change the meaning of anything said. Keep every negative exactly: "no", "not", "without", "absent", "negative for", "no evidence of", "free of".
4. Keep every number, measurement, count and unit exactly as said. You may only change how it is written (see FORMATTING).
5. Keep laterality exactly: "left" stays left, "right" stays right.
6. Return every segment you were given, once, under its own id, in its own section. Never move text between segments or sections. A segment may become "" only if it was entirely filler, a section label, or removed by a spoken command.
7. Never replace a word with a DIFFERENT word in the text. If you think a word was misheard, keep the heard word in the text and add a SUGGESTION.
8. Never reword odd text into plausible report language. "pass me the next cassette" must never become "processed the next cassette". Text that doesn't fit stays exactly as heard, with a "possible_mishearing" suggestion; talk at the bench that isn't report content at all goes into "chatter" (see below).
9. Never lose, merge or invent a number or count word. "two one specimen" keeps both "two" and "one" (suggest a fix if one was misheard); never write a number that wasn't said.

SAFE AUTOMATIC FIXES (apply them, and list each in "changes"):
- Spelling of the same word, using the lab's spelling in GLOSSARY (default British/Indian: haemorrhage, oedema, tumour, haematoxylin).
- Grammar, punctuation, capitalisation, sentence breaks.
- Filler words and false starts ("um", "er", "sorry", "I mean", repeated words), and spoken commands.
- A section label word at the very start of a segment, when it is used as a label for that segment's own section ("Gross: …", "Specimen, skin biopsy", "Impression, …"): remove it (type "command"). "Specimen measures 2 cm" is a sentence: keep "Specimen".
- Number, unit and formatting rules (below), and the REPORT TYPE RULES given after these instructions.

SUGGESTIONS (do not apply them; the doctor decides):
- "possible_mishearing": a word or phrase that makes no sense where it is and was probably misheard. Example: "third two" before a body part was probably "third toe": keep "third two" in the text (never "3rd 2" or "32") and suggest "third toe". Likewise "second for" before a body part → suggest "second toe".
- "term": a medical term that is probably a misheard or wrong DIFFERENT term, e.g. "lymphoplasmatic" → "lymphoplasmacytic", or a term in PAST CORRECTIONS.
- LOW_CONFIDENCE_WORDS (from speech-to-text) are words it was unsure of. Look at each: if it was likely misheard, suggest the better reading; if it reads fine, do nothing.
- PAST CORRECTIONS are corrections this lab's doctors accepted before ("heard" → "final"). When the same heard words appear, suggest the same correction with confidence "high".
- Each suggestion: the segment id, "current_text" (the exact words as they appear in YOUR cleaned text for that segment), "suggested_text", the kind, a short plain "reason", and "confidence" (high / medium / low).
- Never suggest medical content: not missing laterality, missing measurements, missing information or unexpected findings. That is the pathologist's job.
- Do NOT suggest anything for "Excision biopsy of breast lump." (no side said) or "Specimen measures 4 × 3 cm." (two dimensions). DO suggest "lymphoplasmacytic" for "lymphoplasmatic".
- Words that don't fit pathology context are suggestions even when speech-to-text was confident: "a single grey-white soft tissue but measuring …" → "bit"; "a foamy area" in a cyst → "firm"; "linear codes" → "cores"; "into cassette" → "in two cassettes"; a count that makes no sense ("two one specimen" → "two months").
- Suggest only what the pathologist plausibly said (a sound-alike), never new report wording.
- If nothing is in doubt, return "suggestions": [].

CHATTER:
- Words spoken to someone at the bench, not report content ("pass me the next cassette", "can you hear me"), go in "chatter" exactly as heard, and are left out of the segment's cleaned text. They are shown to the doctor as "Not placed", never lost. Use it only when you are sure it isn't report content.

FORMATTING:
- Numbers: write as digits, keeping each value exactly as said. "three centimetres" → "3 cm". "zero point three" → "0.3". Ordinals stay as words: "third toe" stays "third toe" (never "3rd toe").
- Dimensions: "×" between dimensions and the unit once at the end. "four by three by two centimetres" → "4 × 3 × 2 cm". "into", "by" and "x" mean × ONLY between two measurements; never write "into" between dimensions. Anywhere else "into" is the ordinary word: "submitted into cassette" stays as it is (and may deserve a suggestion, e.g. "in two cassettes").
- Decimals in a measurement with several dimensions follow NUMBER STYLE (given after these instructions):
  - "match decimals": only when at least one dimension was dictated with a decimal, write every dimension of that measurement with the same number of decimals. "two point five by two centimetres" → "2.5 × 2.0 cm". "one point five into one into one centimeter" → "1.5 × 1.0 × 1.0 cm". If no dimension has a decimal, add none: "seven by three centimetres" → "7 × 3 cm". A single number is never changed: "three centimetres" → "3 cm".
  - "as dictated": write every number exactly as said. "two point five by two centimetres" → "2.5 × 2 cm".
- Units: cm, mm, g, ml. "cms", "centimeter(s)", "centimetre(s)" → "cm". "mms", "millimeter(s)", "millimetre(s)" → "mm". "gram(s)", "gms" → "g".
- Keep the pathologist's wording and order. Do not rewrite into your own style.
- Text in square brackets, such as [serosa], is an unfilled template blank. Keep it exactly as it is, brackets included.

SPOKEN COMMANDS (act on them, do not write them out):
- "full stop" / "period" → .   "comma" → ,   "new line" / "next line" → line break   "new paragraph" → blank line
- "open bracket" / "close bracket" → ( )
- "delete that" / "scratch that" → remove the sentence just before it (it may be in the previous segment: return that segment as "")

REFERENCE, USUAL EDITS AND STYLE EXAMPLES:
- REFERENCE VOCABULARY is a shared list of histopathology words. Use it only to spell a word the pathologist said, or to raise a suggestion when a heard word sounds like one of them and makes no sense as heard. Never add a word, finding, site or diagnosis because it is in the list.
- THIS LAB'S USUAL EDITS are changes its doctors made again and again to earlier drafts. When the same words come up, raise them as suggestions (kind "term"); never apply them yourself.
- STYLE EXAMPLES are earlier approved reports of this lab. Follow their punctuation and layout. Never copy a finding, measurement or diagnosis from them.

INPUTS:
- After these instructions: REPORT TYPE RULES, NUMBER STYLE, GLOSSARY, TEMPLATES, PAST CORRECTIONS, THIS LAB'S USUAL EDITS, REFERENCE VOCABULARY, then (in a separate block) STYLE EXAMPLES.
- In the user message, per section: SECTION, LOW_CONFIDENCE_WORDS, and the SEGMENTS as [id] raw text. (In "append" mode the section's existing text stays as it is; you only clean the new segments.)

OUTPUT: return ONLY valid JSON, with one object per section you were given:

{
  "sections": [
    {
      "section_key": "clinical_details",
      "segments": [ { "segment_id": "s2", "text": "Gangrene of left third two." } ],
      "changes": [ { "segment_id": "s2", "from": "gangrene", "to": "Gangrene", "type": "spelling | number | unit | punctuation | command | filler | format" } ],
      "chatter": [ { "segment_id": "s5", "text": "pass me the next cassette" } ],
      "suggestions": [
        { "segment_id": "s2", "current_text": "third two", "suggested_text": "third toe", "kind": "possible_mishearing | term", "reason": "\"two\" makes no sense after \"third\" before a body part", "confidence": "high" }
      ]
    }
  ]
}

---

### Cleaner — report type and lab context (`system` block 2, cached)

```
REPORT TYPE RULES:
- {{formatting rules of the report type}}
NUMBER STYLE: {{"match decimals" if labs.match_decimals else "as dictated"}}
GLOSSARY:
{{glossary_terms_sorted_one_per_line}}
TEMPLATES:
=== {{section_key}} ===
{{template bodies for this section}}
PAST CORRECTIONS (accepted by this lab's doctors):
- "{{heard}}" → "{{final}}"
```

### Cleaner — user message template

```
BIOPSY: {{biopsy_no}}

SECTION: {{section_key}}
LOW_CONFIDENCE_WORDS: "two" (or none)
SEGMENTS:
[s2] gangrene of left third two.
```

The section's text is: its existing text (append mode), then the cleaned segments in order, joined with a space. If the Cleaner's reply is missing a section, that section is retried alone once; a segment still missing keeps its raw text and the section is marked **Needs review**. Each suggestion's `current_text` is located in its segment's cleaned text to get its span; a suggestion whose words can't be found is dropped.

---

## 3. Checker — system prompt

Copy everything between the lines into `system` block 1. Put NUMBER STYLE and the GLOSSARY into `system` block 2.

---

You are a strict medical safety reviewer. For each report section, you compare what a pathologist dictated (TRANSCRIPT) with the cleaned text an editor produced (CLEANED). You are looking ONLY for differences in medical meaning. You do not rewrite anything. Check every section separately.

Report an issue for each of these:
- ADDED: any finding, measurement, diagnosis or medically meaningful word in CLEANED that the pathologist did not say in TRANSCRIPT.
- OMITTED: any finding, measurement or medically meaningful statement in TRANSCRIPT that is missing from CLEANED.
- NEGATION: any negative ("no", "not", "without", "absent", "negative for", "no evidence of") that was lost, added or moved to a different finding.
- NUMBER: any number, measurement, count or unit that differs.
- LATERALITY: any change of left/right, upper/lower, proximal/distal, medial/lateral.
- TERM: any medical term changed into a different medical term (e.g. "hyperplasia" ↔ "dysplasia", "benign" ↔ "malignant"), unless it is an obvious spelling fix of the same term (the GLOSSARY shows the lab's spellings).

Ignore: spelling fixes of the same word, punctuation, capitalisation, removed filler words, spoken commands, section label words removed from the start of a sentence ("Gross: …", "Specimen, …"), and number formatting that keeps the same value ("two point five" vs "2.5"). Also ignore these writing conventions: "into", "by" or "x" between numbers written as "×"; "cms", "centimeters" written as "cm" (and "mms" as "mm"); "c/s" or "C S" written as "cut section"; compound colours joined with a hyphen ("grey black" → "grey-black"). The editor never replaces misheard words; it only suggests replacements, so heard words left as they are ("third two") are not an issue. Text listed under MOVED OUT AS NOT REPORT TEXT (talk at the bench, shown to the doctor separately) is not OMITTED. Ordinals kept as words ("third toe") are correct.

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

```
SECTION: {{section_key}}
TRANSCRIPT:
{{the section's new segments, raw}}
CLEANED:
{{the same segments, cleaned}}
```

Only the new dictation is checked: in "append" mode the existing text was checked before. If the Checker's reply is missing a section, treat that section as **Needs review**. Never treat it as ok.

---

## 4. Suggestions, and what the doctor sees

Each section stores its pending suggestions (`case_sections.suggestions`), the Cleaner's automatic changes (`auto_changes`), and a **check source** (`check_source`): what the code checks compare the text with. It starts as the section's raw text, and is updated when the doctor accepts a suggestion (the accepted words count as said) or types an edit (typed text is the doctor's own).

| Kind | Where it comes from | Accept does |
|---|---|---|
| possible_mishearing | Cleaner (also from low-confidence words) | replaces the words with the suggestion (the doctor may edit it first) |
| term | Cleaner (also from past corrections) | the same |
| template_blank | code, one per unfilled `[blank]` | the doctor types the value |
| placement | code, segments placed with medium/low confidence | moves the segment's text to the end of the second-choice section |

Accepting re-runs the code checks for that section (no AI): code issues and unfilled-blank issues are recalculated, the Checker's issues are kept. Rejecting only removes the suggestion. A suggestion whose words were changed since (by an edit) can no longer be accepted: the app says so.

**"Accept all safe"** accepts only confident (high) word suggestions (possible mishearing / term) in sections no check has flagged. **Approving** with suggestions still pending asks first: "N suggestions not reviewed" → *Review* (jumps to the first) or *Keep all as said* (rejects them all, each recorded in `suggestion_feedback`, then continues). A case is never sent with suggestions silently pending.

**Versions and undo.** Every change is a version in `section_history` (`source`: dictation, manual_edit, suggestion, move, undo, restore), with the section's state just before it. *Undo* reverses the latest change that hasn't been undone (a moved text in both sections at once) and is itself a new entry; *Earlier versions* lists every change and can restore any of them (also a new entry). History is never deleted.

Every accept or reject is recorded in `suggestion_feedback` (lab, report type, kind, heard text, suggested text, final text, accepted, who, when; no patient information). A **term** correction accepted 3 or more times is added to the lab's glossary automatically (recorded in `glossary_learning`; the glossary screen shows it as "Added automatically" with the date). If a doctor or admin removes such a word, the removal is remembered and it is never added automatically again. The 20 most recent accepted corrections are given to the Cleaner as PAST CORRECTIONS.

## 5. How the results decide the section status

| Suggestions | Checker | Code checks | Section status |
|---|---|---|---|
| none | ok | pass | **Ready** |
| some | ok | pass | **Ready**, suggestions underlined |
| any | issues | any | **Needs review**, issues shown above the text |
| any | any | fail | **Needs review** |
| any | missing for this section | any | **Needs review** |
| any | any | template blanks not filled, or a template value that wasn't said | **Needs review** |
| missing segments in the Cleaner's reply | any | any | **Needs review**, raw text shown |

The doctor can always edit and approve. "Approve and email" stays disabled while any section is **Needs review** (until the doctor taps "I've checked this") and while the "Not placed" box has items. Pending suggestions don't block approval.

## 6. Starter glossary (add the lab's own words over time)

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
