// Suggests a biopsy-number pattern from a few sample numbers, for the new
// lab wizard. "B997/26", "B1003/26", "B12/27" → ^B\d{2,4}/\d{2}$.
// Pure: also used in the browser to show which samples match.

type Token = { kind: "letters" | "digits" | "other"; text: string };

function tokens(s: string): Token[] {
  const out: Token[] = [];
  for (const ch of s) {
    const kind = /[A-Za-z]/.test(ch) ? "letters" : /\d/.test(ch) ? "digits" : "other";
    const last = out[out.length - 1];
    if (last && last.kind === kind && kind !== "other") last.text += ch;
    else out.push({ kind, text: ch });
  }
  return out;
}

// "/" and "-" need no escaping outside [...], so patterns stay readable: ^B\d{3}/\d{2}$
const escape = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
const count = (min: number, max: number) => (min === max ? `{${min}}` : `{${min},${max}}`);

/** Same normalising as the database: no spaces, capitals. */
export const normaliseBiopsyNo = (s: string) => s.replace(/\s+/g, "").toUpperCase();

export type PatternSuggestion = { pattern: string } | { error: string };

export function suggestBiopsyPattern(samples: string[]): PatternSuggestion {
  const clean = samples.map(normaliseBiopsyNo).filter(Boolean);
  if (clean.length < 2) return { error: "Type at least two sample numbers." };
  const all = clean.map(tokens);
  const shape = (t: Token[]) => t.map((x) => (x.kind === "other" ? `o:${x.text}` : x.kind)).join(" ");
  if (new Set(all.map(shape)).size > 1) {
    return { error: "These numbers don't share one shape (letters, digits and separators in the same order). Check them, or type the pattern yourself." };
  }
  const parts = all[0].map((t, i) => {
    const column = all.map((ts) => ts[i].text);
    if (t.kind === "other") return escape(t.text);
    if (t.kind === "letters") {
      return new Set(column).size === 1 ? escape(t.text) : `[A-Z]${count(Math.min(...column.map((c) => c.length)), Math.max(...column.map((c) => c.length)))}`;
    }
    return `\\d${count(Math.min(...column.map((c) => c.length)), Math.max(...column.map((c) => c.length)))}`;
  });
  return { pattern: `^${parts.join("")}$` };
}

/** Whether a (possibly user-typed) pattern is a valid regular expression; and which samples it matches. */
export function testPattern(pattern: string, samples: string[]): { valid: boolean; matches: { sample: string; ok: boolean }[] } {
  try {
    const re = new RegExp(pattern);
    return { valid: true, matches: samples.filter((s) => s.trim()).map((s) => ({ sample: s, ok: re.test(normaliseBiopsyNo(s)) })) };
  } catch {
    return { valid: false, matches: [] };
  }
}
