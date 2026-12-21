// POST /api/cases/redraft   { draft_token, report_type }
// The doctor switched the report type on the confirm screen. Re-run the whole
// pipeline on the SAME transcript (held, name-free, inside the signed draft)
// for the new type and return a fresh draft. Saves nothing but the ai_usage
// rows (under a new draft_id, attached to the case if the draft is confirmed).
// Patient-detail stripping runs again inside the pipeline.

import { randomUUID } from "node:crypto";
import { NextResponse } from "next/server";
import { getReportType } from "@/config/report-types";
import { PAUSED_MESSAGE } from "@/lib/app/context";
import { signDraft, verifyDraft } from "@/lib/pipeline/draft";
import { runPipeline } from "@/lib/pipeline/pipeline";
import { publicSection } from "@/lib/pipeline/save";
import {
  errorResponse,
  HttpError,
  loadLabContext,
  matchesPattern,
  recordUsage,
  requireLab,
  requireUser,
} from "@/lib/pipeline/server";
import { PipelineError, type UsageRecord } from "@/lib/pipeline/types";

export const runtime = "nodejs";
export const maxDuration = 300;

export async function POST(request: Request) {
  const draftId = randomUUID();
  let labId: string | null = null;
  let usage: UsageRecord[] = [];
  try {
    const { supabase, user } = await requireUser();
    ({ labId } = await requireLab(supabase, user.id));
    const body = (await request.json().catch(() => null)) as { draft_token?: unknown; report_type?: unknown } | null;
    if (typeof body?.draft_token !== "string" || typeof body?.report_type !== "string") {
      throw new HttpError(400, "Send draft_token and report_type.");
    }

    const draft = verifyDraft(body.draft_token, user.id);
    if (!draft) throw new HttpError(400, "This draft is invalid or has expired. Please dictate again.");
    if (draft.lab_id !== labId) throw new HttpError(403, "This draft belongs to another lab.");

    const reportType = getReportType(body.report_type);
    const lab = await loadLabContext(supabase, labId, reportType.id);
    if (lab.paused) throw new HttpError(403, PAUSED_MESSAGE);

    const result = await runPipeline({
      transcript: draft.transcript ?? "",
      reportType,
      lab,
      lowConfidence: [],
      mode: "replace",
      sectionKey: null,
      currentSection: null,
      existing: {},
      priorUsage: usage,
    });
    usage = result.usage;

    const number = result.biopsy.number;
    let alreadyExists: boolean | null = null;
    if (number) {
      const { count, error } = await supabase
        .from("cases")
        .select("id", { count: "exact", head: true })
        .eq("lab_id", labId)
        .eq("report_type", reportType.id)
        .eq("biopsy_no", number);
      if (!error) alreadyExists = (count ?? 0) > 0;
    }

    const draftToken = signDraft({
      draft_id: draftId,
      lab_id: labId,
      user_id: user.id,
      report_type: reportType.id,
      transcript: draft.transcript ?? "",
      biopsy: result.biopsy,
      sections: result.sections,
      unassigned: result.unassigned,
    });

    return NextResponse.json({
      draft_id: draftId,
      draft_token: draftToken,
      report_type: reportType.id,
      patient_removed: !!result.patientRemoved,
      biopsy: {
        number,
        spoken: result.biopsy.spoken,
        suggested: result.biopsy.suggested,
        matches_pattern: matchesPattern(number, lab.biopsyPattern),
        already_exists: alreadyExists,
      },
      sections: result.sections.map(publicSection),
      unassigned: result.unassigned,
    });
  } catch (err) {
    if (err instanceof PipelineError && err.usage.length) usage = err.usage;
    return errorResponse(err);
  } finally {
    if (labId) await recordUsage(usage, { labId, draftId });
  }
}
