// POST /api/sections/[id]/suggestions
// JSON: { suggestion_id, action: "accept" | "reject", text? }
//   accept  applies the suggestion (text = the doctor's edited version, or
//           the value for a template blank), re-runs the code checks for the
//           changed section(s) (no AI), and records the feedback.
//           A placement suggestion moves the text to the other section.
//   reject  removes the suggestion and records the feedback.
// A term correction accepted 3+ times is added to the lab's glossary.

import { NextResponse } from "next/server";
import * as z from "zod/v4";
import { createAdminClient } from "@/lib/supabase/admin";
import { errorResponse, HttpError, requireUser, roleIn } from "@/lib/pipeline/server";
import {
  applySuggestion,
  recheck,
  StaleSuggestionError,
  type SectionState,
  type Suggestion,
} from "@/lib/pipeline/suggestions";
import type { SectionIssue } from "@/lib/pipeline/types";

export const runtime = "nodejs";

/** Accepted this many times, a term correction joins the lab's glossary. */
const GLOSSARY_AFTER = 3;

const Body = z.object({
  suggestion_id: z.string().min(1),
  action: z.enum(["accept", "reject"]),
  text: z.string().max(500).nullish(),
});

export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    const { id } = await params;
    const { supabase, user } = await requireUser();
    const parsed = Body.safeParse(await request.json().catch(() => null));
    if (!parsed.success) throw new HttpError(400, 'Send suggestion_id and action ("accept" or "reject").');
    const { suggestion_id, action, text } = parsed.data;

    const { data: section } = await supabase.from("case_sections").select("*").eq("id", id).maybeSingle();
    if (!section) throw new HttpError(404, "Section not found.");
    const { data: theCase } = await supabase.from("cases").select("*").eq("id", section.case_id).single();
    const role = await roleIn(supabase, theCase.lab_id, user.id);
    if (theCase.status === "sent" && role !== "doctor" && role !== "admin") {
      throw new HttpError(403, "Only a doctor can change a report that has been sent.");
    }
    if (!((section.suggestions ?? []) as Suggestion[]).some((s) => s.id === suggestion_id)) {
      throw new HttpError(404, "That suggestion is no longer there.");
    }

    const { data: rows, error: rowsError } = await supabase.from("case_sections").select("*").eq("case_id", section.case_id);
    if (rowsError || !rows) throw new HttpError(500, "Couldn't read the case's sections.");
    const byKey = new Map(rows.map((r) => [r.section_key as string, r]));
    const states: SectionState[] = rows.map((r) => ({
      section_key: r.section_key,
      text: r.text ?? "",
      suggestions: (r.suggestions ?? []) as Suggestion[],
      check_source: r.check_source ?? r.text ?? "",
    }));

    let outcome;
    try {
      outcome = applySuggestion(states, suggestion_id, action, text ?? null);
    } catch (err) {
      if (err instanceof StaleSuggestionError) throw new HttpError(409, err.message);
      throw new HttpError(400, err instanceof Error ? err.message : "That suggestion can't be applied.");
    }

    const payload = outcome.changed.map((st) => {
      const row = byKey.get(st.section_key)!;
      const base = { section_key: st.section_key, expected_text: row.text ?? "", text: st.text, suggestions: st.suggestions, check_source: st.check_source };
      if (!outcome.accepted) return base;
      // Accepting re-runs the code checks for the changed section(s); no AI.
      return { ...base, ...recheck(st, (row.check_issues ?? []) as SectionIssue[], !!row.needs_review) };
    });

    const { data: status, error } = await supabase.rpc("save_suggestion_outcome", {
      p_case_id: section.case_id,
      p_sections: payload,
      p_feedback: {
        kind: outcome.suggestion.kind,
        heard_text: outcome.suggestion.current_text,
        suggested_text: outcome.suggestion.suggested_text,
        final_text: outcome.finalText,
        accepted: outcome.accepted,
      },
    });
    if (error) throw error;

    const glossaryAdded = outcome.accepted && outcome.suggestion.kind === "term" && outcome.finalText
      ? await learnTerm(supabase, theCase.lab_id, theCase.report_type ?? "histopathology", outcome.finalText)
      : null;

    return NextResponse.json({ status, accepted: outcome.accepted, glossary_added: glossaryAdded });
  } catch (err) {
    return errorResponse(err);
  }
}

/**
 * If this term correction has now been accepted GLOSSARY_AFTER times in
 * the lab, add it to the glossary. SERVICE ROLE for the update: it's an
 * automatic change, and the database only lets doctors and admins edit
 * the glossary (staff may accept suggestions too).
 */
async function learnTerm(
  supabase: Awaited<ReturnType<typeof requireUser>>["supabase"],
  labId: string,
  reportType: string,
  term: string
): Promise<string | null> {
  const value = term.trim();
  if (!value || value.length > 100) return null;
  const { count } = await supabase
    .from("suggestion_feedback")
    .select("id", { count: "exact", head: true })
    .eq("lab_id", labId)
    .eq("report_type", reportType)
    .eq("kind", "term")
    .eq("accepted", true)
    .eq("final_text", value);
  if ((count ?? 0) < GLOSSARY_AFTER) return null;

  const admin = createAdminClient();
  const { data: lab } = await admin.from("labs").select("glossary").eq("id", labId).single();
  const glossary = (lab?.glossary as string[] | null) ?? [];
  if (glossary.some((g) => g.toLowerCase() === value.toLowerCase())) return null;
  const { error } = await admin.from("labs").update({ glossary: [...glossary, value] }).eq("id", labId);
  if (error) {
    console.error("glossary learning failed", { code: error.code });
    return null;
  }
  return value;
}
