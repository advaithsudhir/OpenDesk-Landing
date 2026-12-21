// POST /api/dictate
// Form data:
//   case_id
//   mode             "replace" or "append"
//   section_key?     given: everything goes into that section (no Splitter)
//   current_section? the section open on screen (helps the Splitter)
//   audio
// Runs the pipeline, saves the sections, history and "Not placed" text,
// and updates the status ('pending_micro' / 'to_review'; a 'sent' case's
// status is never changed).

import { NextResponse } from "next/server";
import { runPipeline } from "@/lib/pipeline/pipeline";
import { publicSection, toSectionPayload } from "@/lib/pipeline/save";
import {
  errorResponse,
  HttpError,
  loadLabContext,
  parseSectionKey,
  readAudio,
  recordUsage,
  requireUser,
  roleIn,
  caseKeyterms,
  sttTerms,
  syncSpecimenLabel,
} from "@/lib/pipeline/server";
import { transcribe } from "@/lib/pipeline/stt";
import { getReportType, sttContextFor } from "@/config/report-types";
import { PAUSED_MESSAGE } from "@/lib/app/context";
import type { Suggestion } from "@/lib/pipeline/suggestions";
import { PipelineError, type Mode, type UsageRecord } from "@/lib/pipeline/types";

export const runtime = "nodejs";
export const maxDuration = 300;

export async function POST(request: Request) {
  let labId: string | null = null;
  let caseId: string | null = null;
  let usage: UsageRecord[] = [];
  try {
    const { supabase, user } = await requireUser();
    const form = await request.formData();

    caseId = typeof form.get("case_id") === "string" ? (form.get("case_id") as string) : null;
    const mode = form.get("mode");
    if (!caseId) throw new HttpError(400, "case_id is required.");
    if (mode !== "replace" && mode !== "append") throw new HttpError(400, 'mode must be "replace" or "append".');

    const { data: theCase } = await supabase
      .from("cases")
      .select("*") // "*": works before and after the report_type migration
      .eq("id", caseId)
      .maybeSingle();
    if (!theCase) throw new HttpError(404, "Case not found.");
    const role = await roleIn(supabase, theCase.lab_id, user.id);
    if (theCase.status === "sent" && role !== "doctor" && role !== "admin") {
      throw new HttpError(403, "Only a doctor can change a report that has been sent.");
    }
    labId = theCase.lab_id as string;
    const reportType = getReportType(theCase.report_type);
    const sectionKey = form.get("section_key") ? parseSectionKey(form.get("section_key"), reportType) : null;
    if (form.get("section_key") && !sectionKey) throw new HttpError(400, "Unknown section_key.");
    const currentSection = parseSectionKey(form.get("current_section"), reportType);

    const { data: rows, error: secErr } = await supabase
      .from("case_sections")
      .select("*")
      .eq("case_id", caseId);
    if (secErr) throw new HttpError(500, "Couldn't read the case's sections.");
    const existing: Record<string, string> = Object.fromEntries((rows ?? []).map((r) => [r.section_key, r.text ?? ""]));
    const existingState = Object.fromEntries(
      (rows ?? []).map((r) => [r.section_key, { suggestions: (r.suggestions ?? []) as Suggestion[], check_source: r.check_source ?? null }])
    );

    const { bytes, mimeType } = await readAudio(form);
    const lab = await loadLabContext(supabase, labId, reportType.id);
    if (lab.paused) throw new HttpError(403, PAUSED_MESSAGE);
    // Help speech-to-text with the section being dictated and words already
    // in this case's other sections.
    const sttSection = sectionKey ?? currentSection;
    const stt = await transcribe(bytes, mimeType, sttTerms(lab, caseKeyterms(existing), reportType), sttContextFor(reportType, sttSection));
    usage = [stt.usage];

    const result = await runPipeline({
      transcript: stt.transcript,
      reportType,
      lab,
      lowConfidence: stt.lowConfidence,
      existingState,
      mode: mode as Mode,
      sectionKey,
      currentSection,
      existing,
      biopsyNo: theCase.biopsy_no,
      priorUsage: usage,
    });
    usage = result.usage;

    let status = theCase.status as string;
    if (result.sections.length || result.unassigned.length) {
      const { data, error } = await supabase.rpc("apply_dictation", {
        p_case_id: caseId,
        p_sections: toSectionPayload(result.sections),
        p_unplaced: result.unassigned,
        p_resolve_unplaced: null,
      });
      if (error) throw error;
      status = data as string;
      const nature = result.sections.find((s) => s.section_key === "nature_of_specimen");
      if (nature) {
        await syncSpecimenLabel(supabase, caseId, theCase.specimen_label, existing.nature_of_specimen ?? "", nature.text);
      }
    }

    return NextResponse.json({
      case_id: caseId,
      status,
      sections: result.sections.map(publicSection),
      // AssemblyAI failed; Deepgram transcribed this recording.
      stt_backup: !!stt.usedBackup,
      patient_removed: !!result.patientRemoved,
      unassigned: result.unassigned,
      // If a biopsy number was said and it isn't this case's, warn the doctor.
      biopsy_heard: result.biopsy.number,
      biopsy_matches_case: result.biopsy.number ? result.biopsy.number === theCase.biopsy_no : null,
    });
  } catch (err) {
    if (err instanceof PipelineError && err.usage.length) usage = err.usage;
    return errorResponse(err);
  } finally {
    if (labId && caseId) await recordUsage(usage, { labId, caseId });
  }
}
