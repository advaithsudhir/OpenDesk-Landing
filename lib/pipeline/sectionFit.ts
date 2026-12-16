// Does a piece of text clearly belong to a section? Used to drop low-value
// placement suggestions: when the content plainly fits where it was placed,
// OpenDesk doesn't nag the doctor to move it. Pure and conservative — it
// only claims a clear fit for the sections with reliable signatures.

const GROSS = /\b(fragment|fragments|aggregate|measures?|measuring|processed|embedded|cut section|grey|gray|brown|white|yellow|tan|nodular|lobulated|serosa|mucosa|calculi|chips|\d+\s*(?:cm|mm|g|ml))\b|\d+\s*[×x]\s*\d/i;
const MICRO = /\b(sections?\s+show|lined by|epithelium|epithelial|cells?|atypia|hyperplasia|metaplasia|infiltrat|no evidence|dysplas|carcinoma|granuloma|keratin|stroma|glands?|features of|consistent with|suggestive of)\b/i;
const SPECIMEN = /\b(biopsy|excision|specimen|resection|mastectomy|hysterectomy|cholecystectomy|appendix|appendicectomy|curettings?|polyp|chips|nodule|lump|cyst|received)\b/i;

/** True only when `text` clearly matches `sectionKey` (macroscopy / microscopy / nature_of_specimen). */
export function fitsSection(sectionKey: string, text: string): boolean {
  const t = (text ?? "").trim();
  if (t.length < 3) return false;
  if (sectionKey === "macroscopy") return GROSS.test(t) && !MICRO.test(t);
  if (sectionKey === "microscopy") return MICRO.test(t) && !GROSS.test(t);
  if (sectionKey === "nature_of_specimen") return SPECIMEN.test(t) && t.split(/\s+/).length <= 12;
  return false;
}

/** The two sections speech-to-text swaps most ("macroscopy" heard as "microscopy"). */
export const isGrossMicroSwap = (from: string, to: string) =>
  (from === "macroscopy" && to === "microscopy") || (from === "microscopy" && to === "macroscopy");
