// Code-made segments: the transcript cut into numbered sentences/phrases.
// The AI only says which section each segment id belongs to, so it can
// never lose or invent words. Every word of the transcript ends up in
// exactly one of: a segment, `removed` (headings and voice commands it
// acted on), or `dropped` (segments that are only filler, like "um.").

import type { ReportType } from "../../config/report-types";
import { isFillerOnly, PAUSE_RESUME_PHRASES } from "../../reportChecks";

export type Segment = {
  /** "s1", "s2", … in spoken order. */
  id: string;
  /** The words as heard (a strong heading label is taken off the front). */
  text: string;
  /** Section named by a heading in this segment (a stripped label, or a kept "Sections show…"). */
  heading: string | null;
  /** Section an ambiguous start word suggests ("Specimen …", "Gross …"); the words stay in the text. */
  hint: string | null;
  /** How many words at the start make up that hint (0 if none). */
  hintWords: number;
  /** The heading in effect: this segment's own, or the last one said before it. */
  under: string | null;
};

export type Segmentation = {
  segments: Segment[];
  /** Headings and voice commands that were acted on, as heard. */
  removed: string[];
  /** Segments that were only filler words, as heard. */
  dropped: string[];
};

type Kind = "strong" | "start" | "sentence" | "split" | "command";
type Phrase = { words: string[]; section: string | null; kind: Kind };

const norm = (w: string) => w.toLowerCase().replace(/[^a-z0-9/]/g, "");
const endsSentence = (token: string) => /[.?!;]["')\]]*$/.test(token);
const LEAD_WORDS = [["next", "section"], ["section"], ["go", "to"], ["now"], ["next"]];
/** A strong heading right after one of these is part of a sentence ("on macroscopy the…"), not a label. */
const NOT_BEFORE_A_LABEL = new Set([
  "a", "an", "the", "of", "for", "with", "no", "and", "or", "on", "in", "at", "by", "clinical", "differential",
  "provisional", "working",
  // "cut section shows …" is macroscopy, not the microscopy "section shows"
  "cut",
]);

function phrasesFor(rt: ReportType, labHeadings: Record<string, string[]>): Phrase[] {
  const out: Phrase[] = [];
  const add = (text: string, section: string | null, kind: Kind) => {
    const words = text.split(/\s+/).map(norm).filter(Boolean);
    if (words.length) out.push({ words, section, kind });
  };
  for (const [section, h] of Object.entries(rt.headings)) {
    h.strong.forEach((p) => add(p, section, "strong"));
    h.startOnly.forEach((p) => add(p, section, "start"));
    h.sentence.forEach((p) => add(p, section, "sentence"));
    (h.splitBefore ?? []).forEach((p) => add(p, section, "split"));
  }
  for (const [section, words] of Object.entries(labHeadings)) {
    if (!rt.headings[section]) continue;
    for (const w of words ?? []) add(w, section, w.trim().includes(" ") ? "strong" : "start");
  }
  PAUSE_RESUME_PHRASES.forEach((p) => add(p, null, "command"));
  // Longest first, so "final diagnosis" wins over "diagnosis".
  return out.sort((a, b) => b.words.length - a.words.length);
}

export function segmentTranscript(
  transcript: string,
  rt: ReportType,
  labHeadings: Record<string, string[]> = {}
): Segmentation {
  const phrases = phrasesFor(rt, labHeadings);
  const tokens = transcript.split(/\s+/).filter(Boolean);
  const normed = tokens.map(norm);

  // Ordered sentence-headings: the same sentence (e.g. "Satisfactory for
  // evaluation.") that is kept in the text but maps to a different section by
  // how many times it has been said. Counted and matched below.
  const ordered = (rt.orderedSentenceHeadings ?? []).map((o) => ({
    words: o.phrase.split(/\s+/).map(norm).filter(Boolean),
    sections: o.sections,
    seen: 0,
  }));
  const orderedAt = (i: number): { rule: (typeof ordered)[number]; len: number } | null => {
    for (const o of ordered) {
      const len = o.words.length;
      if (!len || i + len > tokens.length) continue;
      if (o.words.every((w, j) => normed[i + j] === w)) return { rule: o, len };
    }
    return null;
  };

  const matchAt = (i: number): { phrase: Phrase; len: number; lead: number } | null => {
    for (const phrase of phrases) {
      const leads = phrase.kind === "strong" ? [[], ...LEAD_WORDS] : [[]];
      for (const lead of leads) {
        const all = [...lead, ...phrase.words];
        if (i + all.length > tokens.length) continue;
        if (all.every((w, j) => normed[i + j] === w)) return { phrase, len: all.length, lead: lead.length };
      }
    }
    return null;
  };

  // "specimen" followed by a specimen description counts as the heading
  // anywhere ("… two months specimen core biopsy …", "… specimen. Core biopsy").
  const labelRules = Object.entries(rt.headings).flatMap(([section, h]) =>
    h.labelIfFollowedBy
      ? h.labelIfFollowedBy.words.map((w) => ({
          section,
          words: w.split(/\s+/).map(norm),
          followers: new Set(h.labelIfFollowedBy!.followers.map(norm)),
        }))
      : []
  );
  const labelAt = (i: number): { section: string; len: number } | null => {
    for (const r of labelRules) {
      const len = r.words.length;
      if (i + len >= tokens.length) continue;
      if (!r.words.every((w, j) => normed[i + j] === w)) continue;
      if (r.followers.has(normed[i + len])) return { section: r.section, len };
    }
    return null;
  };

  const segments: Omit<Segment, "id">[] = [];
  const removed: string[] = [];
  const dropped: string[] = [];
  let cur: string[] = [];
  let curHeading: string | null = null;
  let curHint: string | null = null;
  let curHintWords = 0;
  let under: string | null = null;

  const close = () => {
    if (cur.length) {
      const text = cur.join(" ");
      if (isFillerOnly(text)) dropped.push(text);
      else segments.push({ text, heading: curHeading, hint: curHint, hintWords: curHintWords, under: curHeading ?? under });
    }
    if (curHeading) under = curHeading;
    cur = [];
    curHeading = null;
    curHint = null;
    curHintWords = 0;
  };

  let i = 0;
  while (i < tokens.length) {
    const label = labelAt(i);
    if (label && !(cur.length && NOT_BEFORE_A_LABEL.has(norm(cur[cur.length - 1])))) {
      close();
      curHeading = label.section;
      removed.push(tokens.slice(i, i + label.len).join(" "));
      i += label.len;
      continue; // the description that follows is this heading's text
    }
    // Ordered sentence-heading ("Satisfactory for evaluation."): keep the words
    // and set the section for this occurrence. Only at the start of a sentence,
    // so a mid-sentence mention is left as ordinary text.
    const ord = orderedAt(i);
    if (ord && !(cur.length && NOT_BEFORE_A_LABEL.has(norm(cur[cur.length - 1])))) {
      close();
      curHeading = ord.rule.sections[Math.min(ord.rule.seen, ord.rule.sections.length - 1)];
      ord.rule.seen++;
      cur.push(...tokens.slice(i, i + ord.len));
      i += ord.len;
      if (endsSentence(tokens[i - 1])) close();
      continue;
    }

    const m = matchAt(i);
    const kind = m?.phrase.kind;
    const lastToken = m ? tokens[i + m.len - 1] : tokens[i];

    if (m && kind === "command") {
      removed.push(tokens.slice(i, i + m.len).join(" "));
      i += m.len;
      if (endsSentence(lastToken)) close();
      continue;
    }
    if (m && kind === "strong" && !(cur.length && NOT_BEFORE_A_LABEL.has(norm(cur[cur.length - 1])))) {
      close();
      curHeading = m.phrase.section;
      removed.push(tokens.slice(i, i + m.len).join(" "));
      i += m.len;
      if (endsSentence(lastToken)) close(); // "Clinical details." on its own: applies to what follows
      continue;
    }
    if (m && kind === "sentence" && !(cur.length && NOT_BEFORE_A_LABEL.has(norm(cur[cur.length - 1])))) {
      close();
      curHeading = m.phrase.section;
      cur.push(...tokens.slice(i, i + m.len));
      i += m.len;
      if (endsSentence(lastToken)) close();
      continue;
    }
    if (m && kind === "split") {
      if (cur.length) close();
      curHint = m.phrase.section;
      cur.push(...tokens.slice(i, i + m.len));
      i += m.len;
      if (endsSentence(lastToken)) close();
      continue;
    }
    if (m && kind === "start" && cur.length === 0) {
      curHint = m.phrase.section;
      curHintWords = m.len;
      cur.push(...tokens.slice(i, i + m.len));
      i += m.len;
      if (endsSentence(lastToken)) close();
      continue;
    }
    // Diagnosis reattach: a misheard "Impression" (e.g. "in") joining an
    // impression clause onto the previous section's sentence. Split it back
    // to the diagnosis section when the clause clearly reads as an impression.
    const re = rt.impressionReattach;
    if (
      re &&
      cur.length > 0 &&
      curHeading !== re.section &&
      under !== re.section &&
      re.cues.includes(normed[i]) &&
      !re.stopAfter.includes(normed[i + 1] ?? "")
    ) {
      // The rest of this sentence, from the word after the cue.
      const rest: string[] = [];
      for (let j = i + 1; j < tokens.length; j++) {
        rest.push(normed[j]);
        if (endsSentence(tokens[j])) break;
      }
      const restText = rest.join(" ");
      if (re.signals.some((s) => restText.includes(s))) {
        close(); // end the previous section's segment
        removed.push(tokens[i]); // the misheard "Impression"
        curHeading = re.section;
        i += 1;
        continue;
      }
    }
    cur.push(tokens[i]);
    if (endsSentence(tokens[i])) close();
    i++;
  }
  close();

  return { segments: segments.map((s, n) => ({ id: `s${n + 1}`, ...s })), removed, dropped };
}

/**
 * A segment's text without its start word, once the Segmenter has
 * confirmed that word was a label for the segment's own section ("Received:
 * skin biopsy" → "skin biopsy"). `removed` is the label as heard.
 */
export function withoutHint(seg: Segment): { text: string; removed: string } {
  const tokens = seg.text.split(/\s+/).filter(Boolean);
  const removed = tokens.slice(0, seg.hintWords).join(" ");
  const text = tokens.slice(seg.hintWords).join(" ").replace(/^[\s:,\-–—]+/, "");
  return { text, removed };
}
