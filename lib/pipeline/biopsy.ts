/** Does a biopsy number match the lab's pattern? null when either is missing or the pattern is invalid. */
export function matchesPattern(biopsyNo: string | null, pattern: string | null): boolean | null {
  if (!biopsyNo || !pattern) return null;
  try {
    return new RegExp(pattern).test(biopsyNo);
  } catch {
    return null;
  }
}
