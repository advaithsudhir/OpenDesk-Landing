// POST /api/cases/confirm-new
// JSON: {
//   draft_token,                      from dictate-new
//   biopsy_no,                        as confirmed or corrected by the doctor
//   specimen_label?,
//   corrections?: { [section_key]: text }   the doctor's edits to the AI text
// }
// Creates the case, fills its sections (history 'dictation', plus
// 'manual_edit' for each correction), saves the "Not placed" text and sets
// the status. Refuses an empty or duplicate biopsy number.

import { NextResponse } from "next/server";
import * as z from "zod/v4";
import { getReportType } from "@/config/report-types";
import { verifyDraft } from "@/lib/pipeline/draft";
import { toSectionPayload } from "@/lib/pipeline/save";
import { cleanSpecimenLabel, specimenLabelFrom } from "@/lib/pipeline/specimen";
import { attachDraftUsage, errorResponse, HttpError, requireUser } from "@/lib/pipeline/server";

export const runtime = "nodejs";

const Body = z.object({
  draft_token: z.string().min(1),
  biopsy_no: z.string(),
  specimen_label: z.string().max(200).nullish(),
  corrections: z.record(z.string(), z.string()).nullish(),
});

export async function POST(request: Request) {
  try {
    const { supabase, user } = await requireUser();
    const parsed = Body.safeParse(await request.json().catch(() => null));
    if (!parsed.success) throw new HttpError(400, "Send draft_token and biopsy_no.");
    const body = parsed.data;

    const draft = verifyDraft(body.draft_token, user.id);
    if (!draft) throw new HttpError(400, "This draft is invalid or has expired. Please dictate again.");

    const biopsyNo = body.biopsy_no.trim();
    if (!biopsyNo) throw new HttpError(400, "A biopsy number is required.");

    const reportType = draft.report_type ?? "histopathology";
    const { count } = await supabase
      .from("cases")
      .select("id", { count: "exact", head: true })
      .eq("lab_id", draft.lab_id)
      .eq("report_type", reportType)
      .eq("biopsy_no", biopsyNo);
    if ((count ?? 0) > 0) throw new HttpError(409, `${biopsyNo} already exists.`);

    const corrections = (body.corrections ?? {}) as Record<string, string>;
    const dictated = new Set(draft.sections.map((s) => s.section_key));
    const stray = Object.keys(corrections).filter((k) => !dictated.has(k as never));
    if (stray.length) {
      throw new HttpError(400, `No dictation for ${stray.join(", ")}; edit those sections after the case is created.`);
    }

    // The doctor's label, cleaned; if none, one made from the type's label
    // section (Nature of specimen for most types, Specimen for FNAC).
    const labelKey = getReportType(reportType)?.labelSection ?? "nature_of_specimen";
    const natureText =
      corrections[labelKey] ?? draft.sections.find((s) => s.section_key === labelKey)?.text ?? "";
    const specimenLabel = body.specimen_label?.trim()
      ? cleanSpecimenLabel(body.specimen_label)
      : specimenLabelFrom(natureText);

    const { data: caseId, error } = await supabase.rpc("create_case_from_dictation", {
      p_lab_id: draft.lab_id,
      p_biopsy_no: biopsyNo,
      p_specimen_label: specimenLabel || null,
      p_sections: toSectionPayload(draft.sections, corrections),
      p_unplaced: draft.unassigned,
      p_report_type: reportType,
    });
    if (error) throw error;

    await attachDraftUsage(draft.draft_id, draft.lab_id, caseId as string);

    const { data: created } = await supabase.from("cases").select("id, status").eq("id", caseId).single();
    return NextResponse.json({ case_id: caseId, status: created?.status ?? null });
  } catch (err) {
    return errorResponse(err);
  }
}
