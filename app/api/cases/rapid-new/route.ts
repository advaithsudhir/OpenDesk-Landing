// POST /api/cases/rapid-new
// JSON: { draft_token, specimen_label?, corrections? }
//
// Back-to-back recording: create the case from the draft, using the number the
// pipeline heard. Unlike confirm-new (the single-case flow, unchanged), this
// never asks the doctor first:
//   - no number heard  -> the case is created with no number, flagged "missing";
//   - the number is already used (another case, or a sibling in the same run)
//     -> the unique constraint rejects it, and the case is re-created with no
//        number but the heard number kept, flagged "duplicate" — never merged.
// A case with no number can't be approved, marked done or emailed
// (report_blockers), so it can never go out until the doctor adds the number.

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
  specimen_label: z.string().max(200).nullish(),
  corrections: z.record(z.string(), z.string()).nullish(),
});

export async function POST(request: Request) {
  try {
    const { supabase, user } = await requireUser();
    const parsed = Body.safeParse(await request.json().catch(() => null));
    if (!parsed.success) throw new HttpError(400, "Send draft_token.");
    const body = parsed.data;

    const draft = verifyDraft(body.draft_token, user.id);
    if (!draft) throw new HttpError(400, "This draft is invalid or has expired. Please dictate again.");

    const heard = (draft.biopsy.number ?? "").trim();
    const reportType = draft.report_type ?? "histopathology";

    const corrections = (body.corrections ?? {}) as Record<string, string>;
    const dictated = new Set(draft.sections.map((s) => s.section_key));
    const stray = Object.keys(corrections).filter((k) => !dictated.has(k as never));
    if (stray.length) throw new HttpError(400, `No dictation for ${stray.join(", ")}; edit those sections after the case is created.`);

    const labelKey = getReportType(reportType)?.labelSection ?? "nature_of_specimen";
    const natureText =
      corrections[labelKey] ?? draft.sections.find((s) => s.section_key === labelKey)?.text ?? "";
    const specimenLabel = body.specimen_label?.trim() ? cleanSpecimenLabel(body.specimen_label) : specimenLabelFrom(natureText);
    const sections = toSectionPayload(draft.sections, corrections);

    const create = (biopsyNo: string | null, heardNo: string | null) =>
      supabase.rpc("create_rapid_case_from_dictation", {
        p_lab_id: draft.lab_id,
        p_biopsy_no: biopsyNo,
        p_heard_biopsy_no: heardNo,
        p_specimen_label: specimenLabel || null,
        p_sections: sections,
        p_unplaced: draft.unassigned,
        p_report_type: reportType,
      });

    let flag: "missing" | "duplicate" | null = null;
    let stored: string | null = null;
    let res = heard ? await create(heard, null) : await create(null, null);
    if (!heard) {
      flag = "missing";
    } else if (res.error && (res.error.code === "23505" || /duplicate key|unique/i.test(res.error.message ?? ""))) {
      // The number is already used: keep it for display, store the case un-numbered.
      flag = "duplicate";
      res = await create(null, heard);
    } else if (!res.error) {
      stored = heard;
    }
    if (res.error) throw res.error;

    const caseId = res.data as string;
    await attachDraftUsage(draft.draft_id, draft.lab_id, caseId);

    return NextResponse.json({ case_id: caseId, biopsy_no: stored, heard_number: heard || null, flag });
  } catch (err) {
    return errorResponse(err);
  }
}
