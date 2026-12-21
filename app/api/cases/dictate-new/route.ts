// POST /api/cases/dictate-new
// Form data: audio (the recording).
// Runs speech-to-text and the whole pipeline, and returns a DRAFT for the
// doctor to check. Saves nothing except the ai_usage rows (with a draft_id,
// attached to the case if the draft is confirmed).

import { randomUUID } from "node:crypto";
import { NextResponse } from "next/server";
import { getReportType } from "@/config/report-types";
import { PAUSED_MESSAGE } from "@/lib/app/context";
import { signDraft } from "@/lib/pipeline/draft";
import { stripPatientLead } from "@/lib/pipeline/patientDetails";
import { runPipeline } from "@/lib/pipeline/pipeline";
import { publicSection } from "@/lib/pipeline/save";
import {
  errorResponse,
  HttpError,
  loadLabContext,
  matchesPattern,
  readAudio,
  recordUsage,
  requireLab,
  requireUser,
  sttTerms,
} from "@/lib/pipeline/server";
import { transcribe } from "@/lib/pipeline/stt";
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
    const form = await request.formData();
    const reportType = getReportType(typeof form.get("report_type") === "string" ? (form.get("report_type") as string) : null);
    const { bytes, mimeType } = await readAudio(form);
    const lab = await loadLabContext(supabase, labId, reportType.id);
    if (lab.paused) throw new HttpError(403, PAUSED_MESSAGE);

    const stt = await transcribe(bytes, mimeType, sttTerms(lab, [], reportType), reportType.sttContext);
    usage = [stt.usage];
    const result = await runPipeline({
      transcript: stt.transcript,
      reportType,
      lab,
      lowConfidence: stt.lowConfidence,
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
      // Post-strip transcript only (no patient name), so switching the report
      // type on the confirm screen can re-sort the same words.
      transcript: stripPatientLead(stt.transcript.trim()).text,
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
        // Found by searching the transcript: the doctor must confirm it.
        suggested: result.biopsy.suggested,
        matches_pattern: matchesPattern(number, lab.biopsyPattern),
        already_exists: alreadyExists,
      },
      sections: result.sections.map(publicSection),
      // AssemblyAI failed; Deepgram transcribed this recording.
      stt_backup: !!stt.usedBackup,
      unassigned: result.unassigned,
    });
  } catch (err) {
    if (err instanceof PipelineError && err.usage.length) usage = err.usage;
    return errorResponse(err);
  } finally {
    if (labId) await recordUsage(usage, { labId, draftId });
  }
}
