// POST /api/cases/[id]/approve
// A doctor approves the report. Saves, for the lab to learn from:
//   - a de-identified copy of the final report (biopsy number removed) with
//     its specimen type and site, used later as a style example;
//   - per section, the AI's draft, the approved text and the word changes
//     between them (repeated changes become rules for the Cleaner).
// The database refuses unless the case is ready (approve_case).
// Email sending comes in Phase 5.

import { NextResponse } from "next/server";
import { detectSpecimen } from "@/config/knowledge/histopathology";
import { deidentify, diffEdits } from "@/lib/pipeline/labLearning";
import { errorResponse, HttpError, requireUser } from "@/lib/pipeline/server";

export const runtime = "nodejs";

type HistoryRow = { section_id: string; source: string; text_after: string | null; seq: number | null; created_at: string };

export async function POST(_request: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    const { id } = await params;
    const { supabase } = await requireUser();

    // "*": works before and after the test-cases migration (is_test).
    const { data: theCase } = await supabase.from("cases").select("*").eq("id", id).maybeSingle();
    if (!theCase) throw new HttpError(404, "Case not found.");

    const { data: rows, error: secErr } = await supabase
      .from("case_sections")
      .select("id, section_key, text")
      .eq("case_id", id);
    if (secErr) throw new HttpError(500, "Couldn't read the case's sections.");
    const sections = rows ?? [];

    // The AI's draft of each section: the text its latest dictation produced.
    const { data: history } = await supabase
      .from("section_history")
      .select("section_id, source, text_after, seq, created_at")
      .in("section_id", sections.map((s) => s.id))
      .eq("source", "dictation");
    const latestDraft = new Map<string, string>();
    const sorted = ((history ?? []) as HistoryRow[]).sort(
      (a, b) => (a.seq ?? 0) - (b.seq ?? 0) || (a.created_at < b.created_at ? -1 : 1)
    );
    for (const h of sorted) latestDraft.set(h.section_id, h.text_after ?? "");

    const clean = (t: string) => deidentify(t, theCase.biopsy_no);
    const finalSections: Record<string, string> = {};
    const edits: { section_key: string; ai_text: string; final_text: string; changes: unknown }[] = [];
    for (const s of sections) {
      const finalText = clean(s.text ?? "");
      finalSections[s.section_key] = finalText;
      const draft = latestDraft.get(s.id);
      if (draft === undefined) continue; // typed by hand: there is no AI draft
      const aiText = clean(draft);
      const changes = diffEdits(aiText, finalText);
      edits.push({ section_key: s.section_key, ai_text: aiText, final_text: finalText, changes });
    }

    // (approve_case saves no example or edits for a test case.)
    const specimen = detectSpecimen(`${finalSections.nature_of_specimen ?? ""}\n${finalSections.macroscopy ?? ""}`);

    const { data: approvedAt, error } = await supabase.rpc("approve_case", {
      p_case_id: id,
      p_specimen_type: specimen.specimen_type,
      p_site: specimen.site,
      p_sections: finalSections,
      p_edits: edits,
    });
    if (error) {
      // The migration that adds approve_case hasn't been run yet.
      if (error.code === "PGRST202" || error.code === "42883") {
        throw new HttpError(503, "Approval isn't set up yet: run migration 20261209000000_lab_examples.sql.");
      }
      throw error;
    }

    return NextResponse.json({
      approved_at: approvedAt,
      // A test case: the database saved nothing for learning.
      is_test: !!theCase.is_test,
      specimen_type: specimen.specimen_type,
      site: specimen.site,
      edits: edits.reduce((n, e) => n + (Array.isArray(e.changes) ? e.changes.length : 0), 0),
    });
  } catch (err) {
    return errorResponse(err);
  }
}
