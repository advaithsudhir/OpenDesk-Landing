// The dictation pipeline, from a transcript to checked section text.
// Follows histo-ai-prompts.md step by step:
//   Splitter (one call) → recoverUnplacedText → template filling →
//   Cleaner (one call, all sections) → runReportChecks per section →
//   Checker (one call, all sections).
// It saves nothing: the API routes do that. It never logs any text.

import {
  checkTemplateUse,
  fillTemplate,
  isFillerOnly,
  likelySectionFor,
  recoverUnplacedText,
  runReportChecks,
  templateBlanks,
  type SplitResult,
} from "../../reportChecks";
import { findBiopsyNumber, isBiopsyLeadOnly, matchesPattern, removeWordSequence } from "./biopsy";
import { callClaude } from "./claude";
import { aiModels } from "./config";
import {
  CheckerSchema,
  CleanerSchema,
  SplitterSchema,
  checkerLabContext,
  checkerUserMessage,
  cleanerLabContext,
  cleanerUserMessage,
  splitterLabContext,
  splitterUserMessage,
  type CheckerInput,
  type CleanerInput,
  type CleanerOutput,
} from "./prompts";
import { CHECKER_SYSTEM, CLEANER_SYSTEM, SPLITTER_SYSTEM } from "./systemPrompts";
import {
  PipelineError,
  SECTION_KEYS,
  type LabContext,
  type Mode,
  type PipelineResult,
  type SectionIssue,
  type SectionKey,
  type SectionResult,
  type UnassignedItem,
  type UsageRecord,
} from "./types";

export type PipelineInput = {
  transcript: string;
  lab: LabContext;
  mode: Mode;
  /** Given: everything goes to this section and the Splitter is skipped. */
  sectionKey: SectionKey | null;
  /** The section open on screen, if any (Splitter's CURRENT_SECTION). */
  currentSection?: SectionKey | null;
  /** Each section's current text. */
  existing: Partial<Record<SectionKey, string>>;
  /** Known biopsy number (dictating into an existing case). */
  biopsyNo?: string | null;
  /** Usage already spent on this recording, e.g. transcription. */
  priorUsage?: UsageRecord[];
};

const wordCount = (s: string) => s.split(/\s+/).filter(Boolean).length;

/** Section names as the doctor reads them in "Not placed" reasons. */
const SECTION_NAMES: Record<SectionKey, string> = {
  clinical_details: "clinical details",
  nature_of_specimen: "nature of specimen",
  macroscopy: "macroscopy",
  microscopy: "microscopy",
  diagnosis: "diagnosis",
};
const orList = (xs: string[]) => (xs.length <= 1 ? xs.join("") : `${xs.slice(0, -1).join(", ")} or ${xs.at(-1)}`);
const asSectionKey = (s: string | null | undefined): SectionKey | null =>
  (SECTION_KEYS as readonly string[]).includes(s ?? "") ? (s as SectionKey) : null;

/** The gentle flag for text the Splitter placed by meaning: underlines the section's first few words. */
export const PLACED_BY_MEANING = "placed by meaning, please check";
const norm = (s: string) => s.trim().toLowerCase().replace(/\s+/g, " ");
const joinText = (...parts: (string | undefined)[]) =>
  parts.map((p) => p?.trim()).filter(Boolean).join(" ");

/**
 * The lab template the Splitter meant. The model doesn't always copy the
 * name exactly (e.g. drops "(example)"), so try, in order: the exact name;
 * the name without a trailing "(...)"; the template whose phrase was
 * spoken. Each step counts only if exactly one template matches.
 */
function findTemplate(lab: LabContext, name: string, spoken: string) {
  const base = (s: string) => norm(s).replace(/\s*\([^)]*\)\s*$/, "");
  const said = ` ${norm(spoken).replace(/[^a-z0-9 ]/g, " ").replace(/\s+/g, " ")} `;
  const tiers = [
    lab.templates.filter((t) => norm(t.name) === norm(name)),
    lab.templates.filter((t) => base(t.name) === base(name)),
    lab.templates.filter((t) => t.trigger_phrases.some((p) => said.includes(` ${norm(p)} `))),
  ];
  return tiers.find((matches) => matches.length === 1)?.[0] ?? null;
}

export async function runPipeline(input: PipelineInput): Promise<PipelineResult> {
  const usage: UsageRecord[] = [...(input.priorUsage ?? [])];
  try {
    return await run(input, usage);
  } catch (err) {
    // Keep every bit of usage already spent, so it can still be recorded.
    if (err instanceof PipelineError) {
      err.usage = [...usage, ...err.usage.filter((u) => !usage.includes(u))];
      throw err;
    }
    throw new PipelineError(err instanceof Error ? `Pipeline failed (${err.name})` : "Pipeline failed", usage, 500);
  }
}

async function run(input: PipelineInput, usage: UsageRecord[]): Promise<PipelineResult> {
  const { lab, mode } = input;
  const models = aiModels();
  const transcript = input.transcript.trim();
  const existing = (k: SectionKey) => input.existing[k] ?? "";

  const unassigned: UnassignedItem[] = [];
  const issues = new Map<SectionKey, SectionIssue[]>();
  const addIssue = (k: SectionKey, i: SectionIssue) => issues.set(k, [...(issues.get(k) ?? []), i]);

  /** What goes to the Cleaner as TRANSCRIPT (a filled template + dictated text). */
  const rawText = new Map<SectionKey, string>();
  /** What was actually heard for the section (saved as raw_transcript). */
  const heard = new Map<SectionKey, string>();
  let biopsy: PipelineResult["biopsy"] = { spoken: null, number: null, suggested: false };
  let splitterDebug: unknown = null;
  /** Sections that got text the Splitter placed by meaning (no heading said). */
  const meaningPlaced = new Set<SectionKey>();

  /* 1. Splitter, or straight into one section ----------------------- */

  if (input.sectionKey) {
    if (transcript) {
      rawText.set(input.sectionKey, transcript);
      heard.set(input.sectionKey, transcript);
    }
  } else if (transcript) {
    const { data, usage: u } = await callClaude({
      step: "splitter",
      model: models.main,
      effort: "low",
      fixedPrompt: SPLITTER_SYSTEM,
      labContext: splitterLabContext(lab),
      userMessage: splitterUserMessage(input.currentSection ?? null, transcript),
      schema: SplitterSchema,
    });
    usage.push(u);
    splitterDebug = data;

    const extraUnassigned: UnassignedItem[] = [];
    const alsoPlaced: string[] = [];

    // Biopsy number.
    if (data.biopsy.spoken?.trim()) {
      if (wordCount(data.biopsy.spoken) > 12) {
        extraUnassigned.push({ text: data.biopsy.spoken, reason: "biopsy number text too long to check" });
      } else {
        alsoPlaced.push(data.biopsy.spoken);
        biopsy = {
          spoken: data.biopsy.spoken,
          number: data.biopsy.number ? data.biopsy.number.replace(/\s+/g, "").toUpperCase() : null,
          suggested: false,
        };
      }
    }

    // Templates: check the values were said, then fill the blanks.
    const templateText = new Map<SectionKey, string>();
    const templateHeard = new Map<SectionKey, string>();
    for (const used of data.templates_used) {
      const def = findTemplate(lab, used.template_name, used.spoken);
      if (!def) {
        extraUnassigned.push({ text: used.spoken, reason: `template "${used.template_name}" not found` });
        continue;
      }
      const key = def.section_key;
      alsoPlaced.push(used.spoken);

      const use = checkTemplateUse(used.spoken, def.trigger_phrases, templateBlanks(def.body), used.values);
      if (use.leftover) {
        extraUnassigned.push({
          text: use.leftover,
          reason: `said with template "${def.name}" but not used`,
          likely_section: key,
        });
      }
      if (use.invented.length) {
        addIssue(key, {
          source: "template",
          type: "INVENTED_VALUE",
          message: `A value in template "${def.name}" wasn't in what was said.`,
          detail: use.invented,
        });
      }

      const fill = fillTemplate(def.body, used.values);
      for (const v of fill.unknownValues) {
        extraUnassigned.push({
          text: `${v.blank} ${v.value}`,
          reason: `template "${def.name}" has no blank "${v.blank}"`,
          likely_section: key,
        });
      }
      if (fill.unfilled.length) {
        addIssue(key, {
          source: "template",
          type: "BLANKS_NOT_FILLED",
          message: `Blanks not filled: ${fill.unfilled.join(", ")}`,
          detail: fill.unfilled,
        });
      }
      templateText.set(key, joinText(templateText.get(key), fill.text));
      templateHeard.set(key, joinText(templateHeard.get(key), used.spoken));
    }

    // Sections, then make sure nothing was dropped or invented.
    const sections: SplitResult["sections"] = {};
    for (const s of data.sections) {
      sections[s.section_key] = joinText(sections[s.section_key], s.text);
      if (s.placed_by === "meaning" && s.text.trim()) meaningPlaced.add(s.section_key);
    }
    // The Splitter's own "unassigned", with reasons in plain words.
    const splitterUnassigned: UnassignedItem[] = data.unassigned.map((u) => {
      const candidates = [...new Set(u.candidates)];
      const reason =
        u.reason === "could_be_several" && candidates.length >= 2
          ? `could be ${orList(candidates.map((c) => SECTION_NAMES[c]))}`
          : "no section name said";
      return { text: u.text, reason, likely_section: candidates[0] ?? null };
    });
    const guard = recoverUnplacedText(
      transcript,
      { sections, unassigned: [...splitterUnassigned, ...extraUnassigned], commands_removed: data.commands_removed },
      alsoPlaced,
      Object.values(lab.headingWords).flat().filter((w): w is string => typeof w === "string")
    );
    unassigned.push(...guard.unassigned);
    for (const [key, invented] of Object.entries(guard.inventedWords) as [SectionKey, string[]][]) {
      addIssue(key, {
        source: "splitter",
        type: "INVENTED",
        message: "This section has words that weren't in the dictation.",
        detail: invented,
      });
    }

    // No clear biopsy number from the Splitter: search the whole transcript
    // for one matching the lab's pattern. Only a suggestion for the doctor
    // to confirm. Its words come out of the sections and "Not placed".
    if (!biopsy.number || matchesPattern(biopsy.number, lab.biopsyPattern) === false) {
      const guess = findBiopsyNumber(transcript, lab.biopsyPattern);
      if (guess) {
        biopsy = { spoken: guess.heard, number: guess.number, suggested: true };
        const strip = (text: string) => removeWordSequence(text, guess.heard) ?? removeWordSequence(text, guess.core);
        for (const key of SECTION_KEYS) {
          const text = guard.sections[key];
          const stripped = text ? strip(text) : null;
          if (stripped !== null) guard.sections[key] = stripped;
        }
        for (let i = unassigned.length - 1; i >= 0; i--) {
          const stripped = strip(unassigned[i].text);
          if (stripped === null) continue;
          if (stripped && !isFillerOnly(stripped)) unassigned[i] = { ...unassigned[i], text: stripped };
          else unassigned.splice(i, 1);
        }
      }
    }

    // With a biopsy number found, leftover lead words ("C number", misheard
    // "biopsy number") are not worth a "Not placed" item.
    if (biopsy.number) {
      for (let i = unassigned.length - 1; i >= 0; i--) if (isBiopsyLeadOnly(unassigned[i].text)) unassigned.splice(i, 1);
    }

    // A likely section for each "Not placed" item, to pre-select in "Move to…".
    for (const u of unassigned) u.likely_section ??= likelySectionFor(transcript, u.text, guard.sections);

    for (const key of SECTION_KEYS) {
      const raw = joinText(templateText.get(key), guard.sections[key]);
      if (raw) {
        rawText.set(key, raw);
        heard.set(key, joinText(templateHeard.get(key), guard.sections[key]));
      }
    }
  }

  const keys = SECTION_KEYS.filter((k) => rawText.has(k));
  const biopsyForAI = input.biopsyNo ?? biopsy.number;

  /* 2. Cleaner: one call for every section ---------------------------- */

  const cleanerInputs: CleanerInput[] = keys.map((key) => ({
    key,
    mode,
    existingText: existing(key),
    rawText: rawText.get(key)!,
  }));
  const cleaned = new Map<SectionKey, CleanerOutput["sections"][number]>();
  let cleanerDebug: unknown = null;

  const clean = async (inputs: CleanerInput[]) => {
    const { data, usage: u } = await callClaude({
      step: "cleaner",
      model: models.main,
      effort: "medium",
      fixedPrompt: CLEANER_SYSTEM,
      labContext: cleanerLabContext(lab),
      userMessage: cleanerUserMessage(biopsyForAI, inputs),
      schema: CleanerSchema,
    });
    usage.push(u);
    const asked = new Set(inputs.map((i) => i.key));
    // Sections the Cleaner wasn't asked for are ignored: their words are
    // still in their own section's raw text.
    for (const s of data.sections) if (asked.has(s.section_key) && !cleaned.has(s.section_key)) cleaned.set(s.section_key, s);
    return data;
  };

  if (cleanerInputs.length) {
    try {
      cleanerDebug = await clean(cleanerInputs);
    } catch (err) {
      if (!(err instanceof PipelineError)) throw err;
      usage.push(...err.usage);
    }
    // A section missing from the reply is retried alone, once.
    for (const ci of cleanerInputs.filter((c) => !cleaned.has(c.key))) {
      try {
        await clean([ci]);
      } catch (err) {
        if (!(err instanceof PipelineError)) throw err;
        usage.push(...err.usage);
      }
    }
  }

  /* 3. Code checks per section --------------------------------------- */

  const results = new Map<SectionKey, SectionResult>();
  for (const ci of cleanerInputs) {
    const key = ci.key;
    const before = mode === "append" ? existing(key) : "";
    const c = cleaned.get(key);
    let text: string;
    if (c) {
      text = c.text;
      for (const m of c.misplaced) {
        if (!m.text.trim()) continue;
        const likely = asSectionKey(m.likely_section);
        unassigned.push({
          text: m.text,
          reason: likely ? `seems to belong in ${SECTION_NAMES[likely]}` : `said in ${SECTION_NAMES[key]}, but seems to belong elsewhere`,
          likely_section: likely,
        });
      }
      const code = runReportChecks(ci.rawText, text, before);
      for (const i of code.issues) addIssue(key, { source: "code", type: i.type, message: i.message, detail: i.detail });
    } else {
      // Never drop it: show the raw dictation and ask for review.
      text = mode === "append" && before.trim() ? `${before}\n${ci.rawText}` : ci.rawText;
      addIssue(key, {
        source: "pipeline",
        type: "NOT_CLEANED",
        message: "The Cleaner didn't return this section, so it shows the raw dictation.",
      });
    }
    results.set(key, {
      section_key: key,
      mode,
      expected_text: existing(key),
      raw_transcript: heard.get(key) ?? ci.rawText,
      text,
      ai_flags: [
        ...(c?.flags ?? []),
        // Gentle flag (underlined, not Needs review) on the first few words.
        ...(c && meaningPlaced.has(key) && text.trim()
          ? [{ text: text.trim().match(/^\S+(?:\s+\S+){0,3}/)![0], reason: PLACED_BY_MEANING }]
          : []),
      ],
      check_issues: [],
      needs_review: false,
    });
  }

  /* 4. Checker: one call for every cleaned section -------------------- */

  const checkerInputs: CheckerInput[] = keys
    .filter((k) => cleaned.has(k))
    .map((key) => {
      const before = mode === "append" ? existing(key).trim() : "";
      return {
        key,
        // In append mode the existing text counts as already said.
        rawText: before ? `${before}\n${rawText.get(key)!}` : rawText.get(key)!,
        cleanedText: results.get(key)!.text,
        misplaced: cleaned.get(key)!.misplaced.map((m) => m.text),
      };
    });
  const checked = new Map<SectionKey, { ok: boolean; issues: SectionIssue[] }>();
  let checkerDebug: unknown = null;

  if (checkerInputs.length) {
    try {
      const { data, usage: u } = await callClaude({
        step: "checker",
        model: models.checker,
        effort: "medium",
        fixedPrompt: CHECKER_SYSTEM,
        labContext: checkerLabContext(lab),
        userMessage: checkerUserMessage(checkerInputs),
        schema: CheckerSchema,
      });
      usage.push(u);
      checkerDebug = data;
      for (const s of data.sections) {
        if (checked.has(s.section_key)) continue;
        checked.set(s.section_key, {
          ok: s.ok && s.issues.length === 0,
          issues: s.issues.map((i) => ({
            source: "checker" as const,
            type: i.type,
            message: i.explanation,
            transcript_text: i.transcript_text,
            cleaned_text: i.cleaned_text,
          })),
        });
      }
    } catch (err) {
      if (!(err instanceof PipelineError)) throw err;
      usage.push(...err.usage);
    }
  }

  for (const ci of checkerInputs) {
    const c = checked.get(ci.key);
    if (!c) {
      addIssue(ci.key, { source: "pipeline", type: "NOT_CHECKED", message: "The Checker didn't check this section." });
    } else {
      for (const i of c.issues) addIssue(ci.key, i);
      if (!c.ok && !c.issues.length) {
        addIssue(ci.key, { source: "checker", type: "NOT_OK", message: "The Checker marked this section as not ok." });
      }
    }
  }

  /* 5. needs_review = any issue from any check ------------------------ */

  for (const r of results.values()) {
    r.check_issues = issues.get(r.section_key) ?? [];
    r.needs_review = r.check_issues.length > 0;
  }

  return {
    biopsy,
    sections: [...results.values()],
    // Single filler words ("with", "and", "um") are not worth a "Not placed" item.
    unassigned: unassigned.filter((u) => u.text.trim() && !isFillerOnly(u.text)),
    usage,
    debug: { splitter: splitterDebug, cleaner: cleanerDebug, checker: checkerDebug },
  };
}
