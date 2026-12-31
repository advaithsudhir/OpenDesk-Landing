// The dictation pipeline v2, from a transcript to checked section text
// with suggestions. Follows histo-ai-prompts.md step by step:
//   segments (code) → Segmenter (one call) → resolveAssignments (code) →
//   biopsy number + templates (code) → Cleaner (one call, all sections) →
//   code checks per section → Checker (one call, all sections).
// Every word gets a home; uncertain things become suggestions that never
// change the text until the doctor accepts them. It saves nothing (the
// API routes do) and never logs any text.

import { sectionKeys, sectionLabel, type ReportType } from "../../config/report-types";
import { checkTemplateUse, fillTemplate, formatCytologyCategory, isCompoundTermFlag, isFillerOnly, isImpressionLeadInOmission, normaliseTnmStaging, runReportChecks, templateBlanks, trailingDiagnosisClause } from "../../reportChecks";
import { BIOPSY, NOT_PLACED, resolveAssignments, type Assignment } from "./assign";
import { findBiopsyNumber, formatCytologyNumber, formatSmearNumber, isBiopsyLeadOnly, matchesPattern, removeWordSequence } from "./biopsy";
import { callClaude } from "./claude";
import { aiModels } from "./config";
import { introducesFinding } from "./criticalTerms";
import {
  checkerLabContext,
  checkerSchema,
  checkerUserMessage,
  cleanerLabContext,
  cleanerSchema,
  cleanerUserMessage,
  segmenterLabContext,
  segmenterSchema,
  segmenterUserMessage,
  type CheckerInput,
  type CleanerOutput,
  type CleanerSectionInput,
} from "./prompts";
import { findMishearings, formatExamples, invertedFindingSuggestions, pickExamples } from "./labLearning";
import { stripPatientLead } from "./patientDetails";
import { fitsSection, isGrossMicroSwap } from "./sectionFit";
import { applyLabPreferences, learnedWordingFlags, suggestPreferences, type AppliedPreference } from "./preferences";
import { segmentTranscript, withoutHint, type Segment } from "./segment";
import { newSuggestionId, rebase, type Suggestion } from "./suggestions";
import { CHECKER_SYSTEM, CLEANER_SYSTEM, SEGMENTER_SYSTEM } from "./systemPrompts";
import {
  PipelineError,
  type AutoChange,
  type LabContext,
  type LowConfidenceWord,
  type Mode,
  type PipelineResult,
  type SectionIssue,
  type SectionResult,
  type UnassignedItem,
  type UsageRecord,
} from "./types";

/** One row per distinct rule (from→to), however many times it fired. */
function dedupeApplied(applied: AppliedPreference[]): AppliedPreference[] {
  const seen = new Set<string>();
  const out: AppliedPreference[] = [];
  for (const a of applied) {
    const k = `${a.from.toLowerCase()}→${a.to.toLowerCase()}`;
    if (seen.has(k)) continue;
    seen.add(k);
    out.push(a);
  }
  return out;
}

export type PipelineInput = {
  transcript: string;
  reportType: ReportType;
  lab: LabContext;
  mode: Mode;
  /** Given: everything goes to this section and the Segmenter is skipped. */
  sectionKey: string | null;
  /** The section open on screen, if any. */
  currentSection?: string | null;
  /** Each section's current text. */
  existing: Record<string, string>;
  /** Each section's pending suggestions and check source (kept in append mode). */
  existingState?: Record<string, { suggestions: Suggestion[]; check_source: string | null }>;
  /** Known biopsy number (dictating into an existing case). */
  biopsyNo?: string | null;
  /** Words speech-to-text was unsure of. */
  lowConfidence?: LowConfidenceWord[];
  /** Usage already spent on this recording, e.g. transcription. */
  priorUsage?: UsageRecord[];
};

const norm = (s: string) => s.trim().toLowerCase().replace(/\s+/g, " ");
const normWord = (w: string) => w.toLowerCase().replace(/[^a-z0-9.]/g, "").replace(/^\.+|\.+$/g, "");
const joinText = (...parts: (string | undefined | null)[]) =>
  parts.map((p) => p?.trim()).filter(Boolean).join(" ");

/**
 * The lab template meant: exact name; else the name without a trailing
 * "(...)"; else the template whose phrase was spoken. Each step counts
 * only if exactly one template matches.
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
    if (err instanceof PipelineError) {
      err.usage = [...usage, ...err.usage.filter((u) => !usage.includes(u))];
      throw err;
    }
    throw new PipelineError(err instanceof Error ? `Pipeline failed (${err.name})` : "Pipeline failed", usage, 500);
  }
}

async function run(input: PipelineInput, usage: UsageRecord[]): Promise<PipelineResult> {
  const { lab, mode, reportType: rt } = input;
  const keys = sectionKeys(rt);
  const models = aiModels();
  // A patient line (name / age / sex) is removed here for EVERY report type,
  // before the AI sees it and before any text is stored. Patient identity
  // comes from the lab system, never the dictation.
  const stripped = stripPatientLead(input.transcript.trim());
  const transcript = stripped.text;
  const patientRemoved = stripped.removed;
  const existing = (k: string) => input.existing[k] ?? "";
  const detectContext = rt.detectContext ?? (() => ({ specimen_type: null, site: null }));

  const unassigned: UnassignedItem[] = [];
  const issues = new Map<string, SectionIssue[]>();
  const addIssue = (k: string, i: SectionIssue) => issues.set(k, [...(issues.get(k) ?? []), i]);

  /* 1. Segments (code) ----------------------------------------------- */

  const segmentation = segmentTranscript(transcript, rt, lab.headingWords);
  const segments = new Map<string, Segment>(segmentation.segments.map((s) => [s.id, { ...s }]));
  const order = segmentation.segments.map((s) => s.id);
  /** Segments used up by the biopsy number or a template. */
  const consumed = new Set<string>();

  let biopsy: PipelineResult["biopsy"] = { spoken: null, number: null, suggested: false };
  let assignments: Assignment[] = [];
  let segmenterDebug: unknown = null;
  const templateFill = new Map<string, { filled: string; heard: string }>();

  // Heading words must never stay in the text: a section's own label at the
  // start of its cleaned text comes off. Unambiguous labels always; ambiguous
  // ones ("history", "gross") only when followed by ":", "," or "-".
  const labelRes = new Map<string, { strong: RegExp | null; start: RegExp | null }>();
  const esc = (w: string) => w.replace(/[.*+?^${}()|[\]\\]/g, "\\$&").replace(/\s+/g, "\\s+");
  for (const key of keys) {
    const h = rt.headings[key];
    const own = lab.headingWords[key] ?? [];
    const strong = [...(h?.strong ?? []), ...own.filter((w) => w.trim().includes(" "))];
    const start = [...(h?.startOnly ?? []), ...own.filter((w) => !w.trim().includes(" "))];
    labelRes.set(key, {
      strong: strong.length ? new RegExp(`^(?:${strong.map(esc).join("|")})(?:[\\s:,.\\-–—]+)(?=\\S)`, "i") : null,
      start: start.length ? new RegExp(`^(?:${start.map(esc).join("|")})\\s*[:,\\-–—]\\s*(?=\\S)`, "i") : null,
    });
  }
  const stripOwnLabel = (text: string, key: string): string => {
    const r = labelRes.get(key);
    let t = text;
    if (r?.strong) t = t.replace(r.strong, "");
    if (r?.start) t = t.replace(r.start, "");
    return t === text ? text : t.charAt(0).toUpperCase() + t.slice(1);
  };

  // Dictating into an existing case: filled sections, and the grossing stage
  // (the report type's first group), are off-limits unless their heading is said.
  const filled = keys.filter((k) => existing(k).trim());
  const laterDictation = !input.sectionKey && filled.length > 0;
  const offLimits = new Set<string>(laterDictation ? [...(rt.groups[0]?.keys ?? []), ...filled] : []);
  const allowed = keys.filter((k) => !offLimits.has(k));
  /** Segments moved away from an off-limits section (they get a "Move to …?" suggestion back). */
  const redirected = new Set<string>();

  // Style examples for the Segmenter: the lab's approved reports most like
  // this dictation (same specimen type/site first), or its templates.
  const segmenterTarget = detectContext([transcript, existing("nature_of_specimen"), existing("macroscopy")].join(" "));
  const segmenterPicked = pickExamples(lab.examples ?? [], segmenterTarget, 3);
  const segmenterExamples = formatExamples(rt, segmenterPicked, lab.templates);

  /* 2. Segmenter, or straight into one section ------------------------ */

  if (input.sectionKey) {
    assignments = order.map((id) => ({
      segment_id: id,
      section: input.sectionKey!,
      confidence: "high",
      how: "heading",
      second_choice: null,
      reason: "dictated into this section",
    }));
  } else if (order.length) {
    const { data, usage: u } = await callClaude({
      step: "segmenter",
      model: models.main,
      effort: "low",
      fixedPrompt: SEGMENTER_SYSTEM,
      labContext: segmenterLabContext(rt, lab),
      examples: segmenterExamples,
      userMessage: segmenterUserMessage(input.currentSection ?? null, segmentation.segments, {
        filled,
        offLimits: [...offLimits],
      }),
      schema: segmenterSchema(keys),
    });
    usage.push(u);
    segmenterDebug = data;

    // 3. Every segment exactly once.
    assignments = resolveAssignments(
      segmentation.segments,
      data.assignments,
      keys,
      input.currentSection && !offLimits.has(input.currentSection) ? input.currentSection : allowed[0] ?? keys[0]
    );

    // Short negative findings ("No atypia.", "No evidence of malignancy.")
    // go to microscopy unless said after the diagnosis heading.
    const nf = rt.negativeFindings;
    if (nf) {
      const patterns = nf.patterns.map((p) => new RegExp(p, "i"));
      assignments = assignments.map((a) => {
        const seg = segments.get(a.segment_id)!;
        if (!keys.includes(a.section) || a.section === nf.section || seg.under === nf.unlessUnder) return a;
        if (!patterns.some((p) => p.test(seg.text.trim()))) return a;
        return { ...a, section: nf.section, confidence: "high", how: "meaning", second_choice: null, reason: "a short negative finding: microscopy" };
      });
    }

    // Later dictation into an existing case: never silently fill or add to
    // an already-filled or grossing-stage section unless its heading was
    // said. The text goes to the best allowed section instead, with a
    // "Move to …?" suggestion; if no section is allowed, to Not placed.
    assignments = assignments.map((a) => {
      if (!keys.includes(a.section) || !offLimits.has(a.section)) return a;
      const seg = segments.get(a.segment_id)!;
      const explicit = seg.heading === a.section || (seg.hint === a.section && a.how === "heading");
      if (explicit) return a;
      const why = filled.includes(a.section) ? "already filled" : "a grossing section";
      const target = a.second_choice && allowed.includes(a.second_choice) ? a.second_choice : allowed[0] ?? null;
      if (!target) {
        return { ...a, section: NOT_PLACED, second_choice: a.section, reason: `looks like ${sectionLabel(rt, a.section).toLowerCase()}, which is ${why}` };
      }
      redirected.add(a.segment_id);
      return {
        ...a,
        section: target,
        confidence: "low",
        how: "meaning",
        second_choice: a.section,
        reason: `It may belong in ${sectionLabel(rt, a.section).toLowerCase()}, but that is ${why}, so it wasn't added there automatically`,
      };
    });

    // An ambiguous start word the Segmenter confirmed as a label for the
    // segment's own section ("Received: skin biopsy") comes off.
    for (const a of assignments) {
      const seg = segments.get(a.segment_id)!;
      if (!seg.hint || !seg.hintWords || a.how !== "heading" || a.section !== seg.hint) continue;
      const { text } = withoutHint(seg);
      if (text && !isFillerOnly(text)) seg.text = text;
      else consumed.add(seg.id); // only the label was said
    }

    // 4. Case number: the Segmenter's, else a pattern search (a suggestion).
    let number: string | null;
    let spoken = data.biopsy.spoken;
    let core: string | null = null;
    let segId = data.biopsy.segment_id;
    let suggested = false;
    if (rt.numberFormat === "smear") {
      // "PBF 361/26", keeping the space; the lab's year setting (2 or 4 digits)
      // and smear prefix (default from the report type). A misheard prefix
      // (PB, PF...) is normalised and the number marked for the doctor to confirm.
      const yearDigits = Number(lab.typeSettings?.[rt.id]?.year_digits) === 4 ? 4 : 2;
      const prefix = String(lab.typeSettings?.[rt.id]?.prefix || rt.numberPrefix || "");
      const smear = formatSmearNumber(data.biopsy.number ?? data.biopsy.spoken, { yearDigits, prefix });
      number = smear.number;
      if (smear.prefixNormalized) suggested = true; // confirm screen shows "Heard: …"
    } else if (rt.numberFormat === "cytology") {
      // "C26-582": the lab's cytology prefix (default from the report type), the
      // two-digit year (filled in when only the running number is said), and the
      // number. A missing/misheard prefix or a filled year asks for confirmation.
      const prefix = String(lab.typeSettings?.[rt.id]?.prefix || rt.numberPrefix || "C");
      const cyto = formatCytologyNumber(data.biopsy.number ?? data.biopsy.spoken, { prefix });
      number = cyto.number;
      if (cyto.prefixNormalized) suggested = true;
    } else {
      number = data.biopsy.number ? data.biopsy.number.replace(/\s+/g, "").toUpperCase() : null;
      if (!number || matchesPattern(number, lab.biopsyPattern) === false) {
        const guess = findBiopsyNumber(transcript, lab.biopsyPattern);
        if (guess) {
          number = guess.number;
          spoken = guess.heard;
          core = guess.core;
          segId = null;
          suggested = true;
        }
      }
    }
    if (number) {
      biopsy = { spoken, number, suggested };
      const candidates = [segId, ...order].filter((id): id is string => !!id && segments.has(id));
      for (const id of candidates) {
        const seg = segments.get(id)!;
        const stripped =
          (spoken ? removeWordSequence(seg.text, spoken) : null) ?? (core ? removeWordSequence(seg.text, core) : null);
        if (stripped === null) continue;
        if (!stripped || isFillerOnly(stripped) || isBiopsyLeadOnly(stripped)) consumed.add(id);
        else seg.text = stripped;
        break;
      }
      // Leftover "biopsy number" / "C number" segments.
      for (const id of order) if (!consumed.has(id) && isBiopsyLeadOnly(segments.get(id)!.text)) consumed.add(id);
    }
    // Segments the Segmenter called the biopsy number but that weren't used as one.
    assignments = assignments.map((a) => {
      if (a.section !== BIOPSY || consumed.has(a.segment_id)) return a;
      if (!number) {
        return { ...a, section: NOT_PLACED, reason: "looks like a biopsy number, but it couldn't be read" };
      }
      const seg = segments.get(a.segment_id)!;
      const section = [seg.heading, seg.under, seg.hint].find((s) => s && keys.includes(s)) ?? keys[0];
      return { ...a, section, confidence: "low", how: "meaning", second_choice: null, reason: "said with the biopsy number" };
    });

    // 5. Templates.
    for (const used of data.templates_used) {
      const ids = used.segment_ids.filter((id) => segments.has(id) && !consumed.has(id));
      if (!ids.length) continue;
      const spokenText = ids.map((id) => segments.get(id)!.text).join(" ");
      const def = findTemplate(lab, used.template_name, spokenText);
      if (!def || !keys.includes(def.section_key)) continue; // its segments keep their own assignments
      const key = def.section_key;
      ids.forEach((id) => consumed.add(id));

      const use = checkTemplateUse(spokenText, def.trigger_phrases, templateBlanks(def.body), used.values);
      if (use.leftover) {
        unassigned.push({ text: use.leftover, reason: `said with template "${def.name}" but not used`, likely_section: key });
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
        unassigned.push({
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
      const prev = templateFill.get(key);
      templateFill.set(key, { filled: joinText(prev?.filled, fill.text), heard: joinText(prev?.heard, spokenText) });
    }

    // 6. Not placed: only what the Segmenter said is not report content.
    for (const a of assignments) {
      if (a.section !== NOT_PLACED || consumed.has(a.segment_id)) continue;
      consumed.add(a.segment_id);
      const text = segments.get(a.segment_id)!.text;
      if (!isFillerOnly(text)) unassigned.push({ text, reason: a.reason || "not report content", likely_section: a.second_choice });
    }

    // 6b. Gross description routed to Microscopy on a new/empty case belongs in
    // Macroscopy ("macroscopy" is often heard as "microscopy"). Move it back
    // when it clearly reads as gross and not microscopy, and Macroscopy is open.
    if (allowed.includes("macroscopy") && !filled.includes("macroscopy")) {
      assignments = assignments.map((a) => {
        if (a.section !== "microscopy" || consumed.has(a.segment_id)) return a;
        const t = segments.get(a.segment_id)!.text;
        if (fitsSection("macroscopy", t) && !fitsSection("microscopy", t)) {
          return {
            ...a,
            section: "macroscopy",
            how: "meaning",
            confidence: "medium",
            second_choice: "microscopy",
            reason: "gross description; 'microscopy' was probably misheard for 'macroscopy'",
          };
        }
        return a;
      });
    }
  }

  const assignmentOf = new Map(assignments.map((a) => [a.segment_id, a]));

  /* 7. Per-section segments ------------------------------------------ */

  type Piece = { id: string; raw: string; assignment: Assignment | null };
  const pieces = new Map<string, Piece[]>();
  for (const key of keys) {
    const list: Piece[] = [];
    const tpl = templateFill.get(key);
    if (tpl) list.push({ id: `t_${key}`, raw: tpl.filled, assignment: null });
    for (const id of order) {
      const a = assignmentOf.get(id);
      if (!a || consumed.has(id) || a.section !== key) continue;
      list.push({ id, raw: segments.get(id)!.text, assignment: a });
    }
    if (list.length) pieces.set(key, list);
  }
  const cleanKeys = keys.filter((k) => pieces.has(k));

  const lowWords = new Map<string, LowConfidenceWord>();
  for (const w of input.lowConfidence ?? []) lowWords.set(normWord(w.word), w);
  const lowFor = (key: string) =>
    [...new Set(pieces.get(key)!.flatMap((p) => p.raw.split(/\s+/)).filter((w) => lowWords.has(normWord(w))).map(normWord))];

  /* 8. Cleaner: one call for every section ---------------------------- */

  // Style examples for the Cleaner: the lab's approved reports most like
  // this one (specimen type/site from what was placed in nature of specimen
  // and macroscopy, else from the whole dictation).
  const placed = ["nature_of_specimen", "macroscopy"].flatMap((k) => [existing(k), ...(pieces.get(k) ?? []).map((p) => p.raw)]).join(" ");
  const cleanerTarget = detectContext(placed).specimen_type || detectContext(placed).site ? detectContext(placed) : segmenterTarget;
  const cleanerPicked = pickExamples(lab.examples ?? [], cleanerTarget, 3);
  const cleanerExamples = formatExamples(rt, cleanerPicked, lab.templates);

  const cleanerInputs: CleanerSectionInput[] = cleanKeys.map((key) => ({
    key,
    lowConfidence: lowFor(key),
    segments: pieces.get(key)!.map((p) => ({ id: p.id, text: p.raw })),
  }));
  const cleanedSections = new Map<string, CleanerOutput["sections"][number]>();
  let cleanerDebug: unknown = null;

  const clean = async (inputs: CleanerSectionInput[]) => {
    const { data, usage: u } = await callClaude({
      step: "cleaner",
      model: models.main,
      effort: "medium",
      fixedPrompt: CLEANER_SYSTEM,
      labContext: cleanerLabContext(rt, lab),
      examples: cleanerExamples,
      userMessage: cleanerUserMessage(input.biopsyNo ?? biopsy.number, inputs),
      schema: cleanerSchema(keys),
    });
    usage.push(u);
    const asked = new Set(inputs.map((i) => i.key));
    for (const s of data.sections) if (asked.has(s.section_key) && !cleanedSections.has(s.section_key)) cleanedSections.set(s.section_key, s);
    return data;
  };

  if (cleanerInputs.length) {
    try {
      cleanerDebug = await clean(cleanerInputs);
    } catch (err) {
      if (!(err instanceof PipelineError)) throw err;
      usage.push(...err.usage);
    }
    for (const ci of cleanerInputs.filter((c) => !cleanedSections.has(c.key))) {
      try {
        await clean([ci]);
      } catch (err) {
        if (!(err instanceof PipelineError)) throw err;
        usage.push(...err.usage);
      }
    }
  }

  /* 9. Assemble each section: text, suggestions, code checks ---------- */

  const results = new Map<string, SectionResult>();
  const newParts = new Map<string, { raw: string; cleaned: string; removed: string[] }>();

  for (const key of cleanKeys) {
    const list = pieces.get(key)!;
    const reply = cleanedSections.get(key);
    const cleanedById = new Map((reply?.segments ?? []).map((s) => [s.segment_id, s.text]));
    let missing = 0;

    const base = mode === "append" ? existing(key).trim() : "";
    let text = base;
    const spans = new Map<string, { start: number; end: number; text: string }>();
    // Approved lab rules, applied to the newly dictated text only (never to
    // text already saved). applyLabPreferences re-checks each rule's safety,
    // so a rule that touches a number, negation, side or critical word is
    // skipped here even if it was somehow stored as automatic.
    const prefApplied: AppliedPreference[] = [];
    for (const p of list) {
      let piece = cleanedById.get(p.id);
      if (piece === undefined) {
        missing++;
        piece = p.raw;
      }
      piece = stripOwnLabel(piece.trim(), key);
      if (!piece) continue;
      const pref = applyLabPreferences(piece, lab.preferences ?? []);
      piece = pref.text;
      prefApplied.push(...pref.applied);
      piece = normaliseTnmStaging(piece); // "PT3N1B" → "pT3 N1b"
      if (rt.categoryRomanNumerals) piece = formatCytologyCategory(piece); // "TBSRTC category two" → "TBSRTC Category II"
      const sep = text && !text.endsWith("\n") ? " " : "";
      const start = text.length + sep.length;
      text = text + sep + piece;
      spans.set(p.id, { start, end: start + piece.length, text: piece });
    }
    if (missing) {
      addIssue(key, {
        source: "pipeline",
        type: "NOT_CLEANED",
        message: "Part of this section wasn't cleaned, so it shows the words as heard.",
      });
    }

    // Talk at the bench the Cleaner took out ("pass me the next cassette") goes
    // to Not placed, never dropped; the code checks and the Checker leave it out.
    let rawNew = list.map((p) => p.raw).join(" ");
    const chatter = (reply?.chatter ?? []).map((c) => c.text.trim()).filter(Boolean);
    for (const c of chatter) {
      unassigned.push({ text: c, reason: "sounds like talk at the bench, not report text", likely_section: key });
      rawNew = removeWordSequence(rawNew, c) ?? rawNew;
    }
    let cleanedNew = list.map((p) => spans.get(p.id)?.text ?? "").filter(Boolean).join(" ");

    // Fixed boilerplate (e.g. the Pap "(The Bethesda system 2014)" footer): write
    // it as the last line once the section has dictated content, and feed it to
    // every check as if it were said, so it never trips a not-dictated, added or
    // number flag. Skipped when the section is empty or already has the line.
    const appendLine = (rt.autoAppend ?? []).find((a) => a.section === key)?.line;
    if (appendLine && text.trim() && !text.includes(appendLine)) {
      text += (text.endsWith("\n") ? "" : "\n") + appendLine;
      rawNew = `${rawNew} ${appendLine}`.trim();
      cleanedNew = `${cleanedNew} ${appendLine}`.trim();
    }

    // Suggestions: kept ones (append mode), the Cleaner's, placement, template blanks.
    const suggestions: Suggestion[] =
      mode === "append" ? rebase(text, input.existingState?.[key]?.suggestions ?? []) : [];
    for (const s of reply?.suggestions ?? []) {
      const span = spans.get(s.segment_id);
      if (!span || !s.current_text.trim() || s.current_text.trim() === s.suggested_text.trim()) continue;
      // A word suggestion must never bring in a finding that wasn't said
      // (e.g. "filled firm" → "foamy firm"): drop it. The doctor's real word
      // stays; only the pack's one-way corrections may introduce a word.
      if (introducesFinding(s.current_text, s.suggested_text)) continue;
      let at = span.text.indexOf(s.current_text);
      if (at < 0) at = span.text.toLowerCase().indexOf(s.current_text.toLowerCase());
      if (at < 0) continue;
      const start = span.start + at;
      suggestions.push({
        id: newSuggestionId(),
        section_key: key,
        start,
        end: start + s.current_text.length,
        current_text: text.slice(start, start + s.current_text.length),
        suggested_text: s.suggested_text,
        kind: s.kind,
        reason: s.reason,
        confidence: s.confidence,
      });
    }
    for (const p of list) {
      const a = p.assignment;
      const span = spans.get(p.id);
      if (!a || !span || a.confidence === "high" || !a.second_choice) continue;
      // Never suggest moving text into a filled or grossing section on a later
      // dictation, except to give back text that was kept out of one.
      const isRedirect = redirected.has(p.id);
      if (offLimits.has(a.second_choice) && !isRedirect) continue;
      // Gross text kept in Macroscopy because "macroscopy" was misheard as
      // "microscopy" (and no gross text elsewhere): keep it, no suggestion.
      if (!isRedirect && isGrossMicroSwap(key, a.second_choice) && fitsSection(key, span.text) && !filled.includes(a.second_choice)) continue;
      // Otherwise only suggest a move when genuinely unsure, or when the
      // content doesn't clearly fit here (it likely just followed a heading).
      if (!isRedirect && a.confidence !== "low" && fitsSection(key, span.text)) continue;
      suggestions.push({
        id: newSuggestionId(),
        section_key: key,
        start: span.start,
        end: span.end,
        current_text: span.text,
        suggested_text: span.text,
        kind: "placement",
        reason: isRedirect
          ? `${a.reason.replace(/\.$/, "")}.`
          : `Could also be ${sectionLabel(rt, a.second_choice).toLowerCase()}. Placed here because: ${a.reason.replace(/\.$/, "")}.`,
        confidence: a.confidence,
        target_section: a.second_choice,
        raw_text: p.raw,
      });
    }
    // Known sound-alike mistakes ("but measuring" → "bit measuring"): suggestions,
    // even when speech-to-text was confident.
    for (const m of findMishearings(rt.commonMishearings, text, base.length)) {
      if (suggestions.some((o) => m.start < o.end && m.end > o.start)) continue;
      suggestions.push({
        id: newSuggestionId(),
        section_key: key,
        start: m.start,
        end: m.end,
        current_text: m.current_text,
        suggested_text: m.suggested_text,
        kind: "possible_mishearing",
        reason: m.reason,
        confidence: "medium",
      });
    }
    // A lone short negative ("No polyps.") may be a speech-to-text inversion:
    // flag it for a look (concrete alternative when we know one).
    for (const m of invertedFindingSuggestions(rt.invertibleFindings ?? [], text, base.length, rt.negativeFindings?.patterns ?? [])) {
      if (suggestions.some((o) => m.start < o.end && m.end > o.start)) continue;
      suggestions.push({
        id: newSuggestionId(),
        section_key: key,
        start: m.start,
        end: m.end,
        current_text: m.current_text,
        suggested_text: m.suggested_text,
        kind: "possible_mishearing",
        reason: m.reason,
        confidence: "medium",
      });
    }
    // Lab rules that aren't safe to apply automatically (numbers, negations,
    // sides, critical words) are only ever offered as suggestions.
    for (const m of suggestPreferences(text, lab.preferences ?? [], base.length)) {
      if (suggestions.some((o) => m.start < o.end && m.end > o.start)) continue;
      suggestions.push({
        id: newSuggestionId(),
        section_key: key,
        start: m.start,
        end: m.end,
        current_text: m.current_text,
        suggested_text: m.suggested_text,
        kind: "term",
        reason: m.reason,
        confidence: "medium",
      });
    }
    // FLAG, NEVER FIX: where a draft repeats a wording this lab's doctors have
    // corrected before (≥2×), offer "check this wording" — the doctor decides.
    // Diagnosis/impression lines get the extra look (extraCare). Already-decided
    // rules go through suggestPreferences above, so they're excluded here.
    {
      const extraCare = key === rt.moveToDiagnosis?.section || /diagnos|impression/i.test(key);
      for (const m of learnedWordingFlags(lab.editRules ?? [], text, base.length, { decided: lab.preferences ?? [], extraCare })) {
        if (suggestions.some((o) => m.start < o.end && m.end > o.start)) continue;
        suggestions.push({
          id: newSuggestionId(),
          section_key: key,
          start: m.start,
          end: m.end,
          current_text: m.current_text,
          suggested_text: m.suggested_text,
          kind: "possible_mishearing",
          reason: m.reason,
          confidence: "medium",
        });
      }
    }
    // A bare diagnosis noun trailing a non-diagnosis section after other content
    // ("… are adequate. Iron deficiency anaemia."): OFFER a move to Diagnosis.
    // Never moved automatically — the doctor taps it.
    if (rt.moveToDiagnosis && key !== rt.moveToDiagnosis.section && keys.includes(rt.moveToDiagnosis.section)) {
      const dx = trailingDiagnosisClause(text, rt.moveToDiagnosis.nouns);
      if (dx && !suggestions.some((o) => dx.start < o.end && dx.end > o.start)) {
        suggestions.push({
          id: newSuggestionId(),
          section_key: key,
          start: dx.start,
          end: dx.end,
          current_text: text.slice(dx.start, dx.end),
          suggested_text: text.slice(dx.start, dx.end),
          kind: "placement",
          reason: `Reads like a diagnosis — move to ${sectionLabel(rt, rt.moveToDiagnosis.section).toLowerCase()}?`,
          confidence: "medium",
          target_section: rt.moveToDiagnosis.section,
        });
      }
    }
    for (const m of text.slice(base.length).matchAll(/\[([^\[\]]+)\]/g)) {
      const start = base.length + m.index!;
      suggestions.push({
        id: newSuggestionId(),
        section_key: key,
        start,
        end: start + m[0].length,
        current_text: m[0],
        suggested_text: "",
        kind: "template_blank",
        reason: `Type the ${m[1].trim()}`,
        confidence: "low",
      });
    }

    for (const i of runReportChecks(rawNew, cleanedNew, "", rt.safetyTerms ?? []).issues) {
      addIssue(key, { source: "code", type: i.type, message: i.message, detail: i.detail });
    }

    const previousSource = input.existingState?.[key]?.check_source ?? base;
    const tpl = templateFill.get(key);
    results.set(key, {
      section_key: key,
      mode,
      expected_text: existing(key),
      raw_transcript: joinText(tpl?.heard, list.filter((p) => p.assignment).map((p) => p.raw).join(" ")),
      text,
      check_source: joinText(mode === "append" ? previousSource : "", rawNew),
      // Never show a word suggestion that changes nothing (same before and
      // after): it would only offer a no-op the doctor can't apply.
      suggestions: suggestions
        .filter(
          (s) =>
            s.kind === "placement" ||
            s.kind === "template_blank" ||
            s.current_text.trim() !== s.suggested_text.trim(),
        )
        .sort((a, b) => a.start - b.start),
      auto_changes: [
        ...(reply?.changes ?? []).map((c): AutoChange => ({ from: c.from, to: c.to, type: c.type })),
        // One "Lab preference applied" row per distinct rule that fired.
        ...dedupeApplied(prefApplied).map((a): AutoChange => ({ from: a.from, to: a.to, type: "lab_preference" })),
      ],
      ai_flags: [],
      check_issues: [],
      needs_review: false,
    });
    newParts.set(key, { raw: rawNew, cleaned: cleanedNew, removed: chatter });
  }

  /* 9b. Required sections not dictated: leave empty, flag "Not dictated" */
  // e.g. the impression / interpretation on a cytology report. The tool never
  // fills it in; it flags the empty section so the doctor adds it before
  // approving. Only when the section is currently empty (never overwrites text
  // that is already there, e.g. an impression dictated in an earlier pass).
  for (const key of rt.requireDictated ?? []) {
    if (results.has(key) || !keys.includes(key) || existing(key).trim()) continue;
    results.set(key, {
      section_key: key,
      mode: "replace",
      expected_text: existing(key),
      raw_transcript: "",
      text: "",
      check_source: "",
      suggestions: [],
      auto_changes: [],
      ai_flags: [],
      check_issues: [],
      needs_review: false,
    });
    addIssue(key, {
      source: "pipeline",
      type: "NOT_DICTATED",
      message: `Not dictated — add the ${sectionLabel(rt, key).toLowerCase()} before approving.`,
    });
  }

  /* 10. Checker: one call for every cleaned section ------------------- */

  const checkerInputs: CheckerInput[] = cleanKeys
    .filter((k) => cleanedSections.has(k) && newParts.get(k)!.cleaned)
    .map((key) => ({ key, rawText: newParts.get(key)!.raw, cleanedText: newParts.get(key)!.cleaned, removed: newParts.get(key)!.removed }));
  const checked = new Map<string, { ok: boolean; issues: SectionIssue[] }>();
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
        schema: checkerSchema(keys),
      });
      usage.push(u);
      checkerDebug = data;
      for (const s of data.sections) {
        if (checked.has(s.section_key)) continue;
        // Drop two intended-by-design flags: a standard impression lead-in
        // reported as OMITTED, and a pack compound term reported as a TERM
        // change. Every other flag is kept.
        const kept = s.issues.filter(
          (i) =>
            !(i.type === "OMITTED" && (rt.impressionLeadIns?.length ?? 0) > 0 && isImpressionLeadInOmission(rt.impressionLeadIns!, i.transcript_text)) &&
            !(i.type === "TERM" && (rt.checkerCompoundTerms?.length ?? 0) > 0 && isCompoundTermFlag(rt.checkerCompoundTerms!, i.cleaned_text)),
        );
        checked.set(s.section_key, {
          ok: s.ok && kept.length === 0,
          issues: kept.map((i) => ({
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
    if (!c) addIssue(ci.key, { source: "pipeline", type: "NOT_CHECKED", message: "The Checker didn't check this section." });
    else {
      for (const i of c.issues) addIssue(ci.key, i);
      if (!c.ok && !c.issues.length) addIssue(ci.key, { source: "checker", type: "NOT_OK", message: "The Checker marked this section as not ok." });
    }
  }

  /* 11. needs_review = any issue from any check ----------------------- */

  for (const r of results.values()) {
    r.check_issues = issues.get(r.section_key) ?? [];
    r.needs_review = r.check_issues.length > 0;
  }

  return {
    biopsy,
    patientRemoved,
    sections: [...results.values()],
    unassigned: unassigned.filter((u) => u.text.trim() && !isFillerOnly(u.text)),
    usage,
    debug: {
      segments: segmentation,
      segmenter: segmenterDebug,
      assignments,
      cleaner: cleanerDebug,
      examples: { segmenter: segmenterPicked.map((e) => e.case_id), cleaner: cleanerPicked.map((e) => e.case_id), target: cleanerTarget },
      checker: checkerDebug,
    },
  };
}
