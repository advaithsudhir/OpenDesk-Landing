// PATCH /api/unplaced/[id] — clear one item from the "Not placed" box.
// JSON: { action: "dismiss" }
//    or { action: "move", section_key, mode?: "append" | "replace" }  (default append)
// Dismiss: doctors and admins only. The row is kept, marked dismissed, with
// who and when.
// Move: the text goes through the Cleaner, code checks and Checker into
// that section (no speech-to-text, no Splitter), then the row is marked
// moved, all in one save.

import { NextResponse } from "next/server";
import * as z from "zod/v4";
import { runPipeline } from "@/lib/pipeline/pipeline";
import { publicSection, toSectionPayload } from "@/lib/pipeline/save";
import {
  errorResponse,
  HttpError,
  loadLabContext,
  recordUsage,
  requireUser,
  roleIn,
  syncSpecimenLabel,
} from "@/lib/pipeline/server";
import { getReportType, sectionKeys } from "@/config/report-types";
import type { Suggestion } from "@/lib/pipeline/suggestions";
import { PipelineError, type UsageRecord } from "@/lib/pipeline/types";

export const runtime = "nodejs";
export const maxDuration = 300;

const Body = z.discriminatedUnion("action", [
  z.object({ action: z.literal("dismiss") }),
  z.object({
    action: z.literal("move"),
    section_key: z.string(),
    mode: z.enum(["append", "replace"]).default("append"),
  }),
]);

export async function PATCH(request: Request, { params }: { params: Promise<{ id: string }> }) {
  let labId: string | null = null;
  let caseId: string | null = null;
  let usage: UsageRecord[] = [];
  try {
    const { id } = await params;
    const { supabase, user } = await requireUser();
    const parsed = Body.safeParse(await request.json().catch(() => null));
    if (!parsed.success) throw new HttpError(400, 'Send { action: "dismiss" } or { action: "move", section_key }.');

    const { data: item } = await supabase
      .from("unplaced_text")
      .select("id, case_id, text, resolution, cases ( * )")
      .eq("id", id)
      .maybeSingle();
    if (!item) throw new HttpError(404, "Not found.");
    if (item.resolution) throw new HttpError(409, "This text was already moved or dismissed.");
    const theCase = item.cases as unknown as {
      lab_id: string;
      biopsy_no: string;
      status: string;
      specimen_label: string | null;
      report_type?: string;
    };
    const reportType = getReportType(theCase.report_type);

    if (parsed.data.action === "dismiss") {
      const { data, error } = await supabase
        .from("unplaced_text")
        .update({ resolution: "dismissed" })
        .eq("id", id)
        .select("id");
      if (error) throw error;
      if (!data?.length) throw new HttpError(403, "You can't change this case.");
      return NextResponse.json({ id, resolution: "dismissed" });
    }

    const role = await roleIn(supabase, theCase.lab_id, user.id);
    if (theCase.status === "sent" && role !== "doctor" && role !== "admin") {
      throw new HttpError(403, "Only a doctor can change a report that has been sent.");
    }
    labId = theCase.lab_id;
    caseId = item.case_id as string;
    const key = parsed.data.section_key;
    if (!sectionKeys(reportType).includes(key)) throw new HttpError(400, "Unknown section.");

    const { data: section } = await supabase
      .from("case_sections")
      .select("*")
      .eq("case_id", caseId)
      .eq("section_key", key)
      .single();
    const lab = await loadLabContext(supabase, labId, reportType.id);

    const result = await runPipeline({
      transcript: item.text as string,
      reportType,
      lab,
      existingState: {
        [key]: { suggestions: (section?.suggestions ?? []) as Suggestion[], check_source: section?.check_source ?? null },
      },
      mode: parsed.data.mode,
      sectionKey: key,
      existing: { [key]: section?.text ?? "" },
      biopsyNo: theCase.biopsy_no,
    });
    usage = result.usage;

    const { data: status, error } = await supabase.rpc("apply_dictation", {
      p_case_id: caseId,
      p_sections: toSectionPayload(result.sections),
      p_unplaced: result.unassigned,
      p_resolve_unplaced: id,
    });
    if (error) throw error;

    const nature = result.sections.find((s) => s.section_key === "nature_of_specimen");
    if (nature) await syncSpecimenLabel(supabase, caseId, theCase.specimen_label, section?.text ?? "", nature.text);

    return NextResponse.json({
      id,
      resolution: "moved",
      status,
      sections: result.sections.map(publicSection),
      unassigned: result.unassigned,
    });
  } catch (err) {
    if (err instanceof PipelineError && err.usage.length) usage = err.usage;
    return errorResponse(err);
  } finally {
    if (labId && caseId) await recordUsage(usage, { labId, caseId });
  }
}
