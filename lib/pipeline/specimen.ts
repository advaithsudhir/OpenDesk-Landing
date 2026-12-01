// The short specimen label shown in the case list, e.g. "Ray amputation
// specimen, 3rd toe". Made from the Nature of specimen text, and kept in
// step with it unless the doctor typed their own label.

export const SPECIMEN_LABEL_MAX = 40;

const trimEnd = (s: string) => s.replace(/[\s.,;:!?\-–—]+$/, "");

/** Cleans a label: one line, no trailing punctuation, at most ~40 characters (cut at a word). */
export function cleanSpecimenLabel(label: string): string {
  let s = trimEnd(label.replace(/\s+/g, " ").trim());
  if (s.length > SPECIMEN_LABEL_MAX) {
    const cut = s.slice(0, SPECIMEN_LABEL_MAX + 1);
    const space = cut.lastIndexOf(" ");
    s = trimEnd(space > SPECIMEN_LABEL_MAX / 2 ? cut.slice(0, space) : s.slice(0, SPECIMEN_LABEL_MAX));
  }
  return s ? s[0].toUpperCase() + s.slice(1) : "";
}

/** A label from the Nature of specimen text: its first sentence, cleaned. */
export function specimenLabelFrom(natureText: string): string {
  const firstSentence = natureText.replace(/\s+/g, " ").trim().split(/(?<=[.;])\s/)[0] ?? "";
  return cleanSpecimenLabel(firstSentence);
}

/**
 * Should the label follow a change to Nature of specimen? Yes if it's
 * empty or is still the one made from the old text; no if the doctor
 * typed their own.
 */
export function labelIsAutomatic(currentLabel: string | null | undefined, oldNatureText: string | null | undefined): boolean {
  const current = (currentLabel ?? "").trim();
  if (!current) return true;
  return current.toLowerCase() === specimenLabelFrom(oldNatureText ?? "").toLowerCase();
}
