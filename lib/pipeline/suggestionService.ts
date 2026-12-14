// Accepting and rejecting suggestions, "keep all as said", undo and
// earlier versions. Used by the API routes and by scripts/test-real-db.mjs,
// so both run exactly the same code. Everything uses the caller's Supabase
// session (database rules apply), except glossary learning (service role,
// see learnTerm).

import type { SupabaseClient } from "@supabase/supabase-js";
import { createAdminClient } from "../supabase/admin";
import { isCriticalSuggestion } from "./criticalTerms";
import {
  applySuggestion,
  rebase,
  recheck,
  StaleSuggestionError,
  type SectionState,
  type Suggestion,
} from "./suggestions";
import type { SectionIssue } from "./types";

/** Accepted this many times, a term correction joins the lab's glossary. */
export const GLOSSARY_AFTER = 3;

export class ServiceError extends Error {
  constructor(public status: number, message: string) {
    super(message);
  }
}

type Row = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any

async function loadCase(supabase: SupabaseClient, caseId: string) {
  const { data: theCase } = await supabase.from("cases").select("*").eq("id", caseId).maybeSingle();
  if (!theCase) throw new ServiceError(404, "Case not found.");
  const { data: rows, error } = await supabase.from("case_sections").select("*").eq("case_id", caseId);
  if (error || !rows) throw new ServiceError(500, "Couldn't read the case's sections.");
  return { theCase, rows: rows as Row[] };
}

const toState = (r: Row): SectionState => ({
  section_key: r.section_key,
  text: r.text ?? "",
  suggestions: (r.suggestions ?? []) as Suggestion[],
  check_source: r.check_source ?? r.text ?? "",
});

export type RespondResult = { status: string | null; accepted: boolean; glossaryAdded: string | null };

/** Accept or reject one suggestion. Accepting re-runs the code checks (no AI). */
export async function respondToSuggestion(
  supabase: SupabaseClient,
  sectionId: string,
  suggestionId: string,
  action: "accept" | "reject",
  text?: string | null
): Promise<RespondResult> {
  const { data: section } = await supabase.from("case_sections").select("case_id, suggestions").eq("id", sectionId).maybeSingle();
  if (!section) throw new ServiceError(404, "Section not found.");
  if (!((section.suggestions ?? []) as Suggestion[]).some((s) => s.id === suggestionId)) {
    throw new ServiceError(404, "That suggestion is no longer there.");
  }
  const { theCase, rows } = await loadCase(supabase, section.case_id);
  const byKey = new Map(rows.map((r) => [r.section_key as string, r]));

  let outcome;
  try {
    outcome = applySuggestion(rows.map(toState), suggestionId, action, text ?? null);
  } catch (err) {
    if (err instanceof StaleSuggestionError) throw new ServiceError(409, err.message);
    throw new ServiceError(400, err instanceof Error ? err.message : "That suggestion can't be applied.");
  }

  const payload = outcome.changed.map((st) => {
    const row = byKey.get(st.section_key)!;
    const base = {
      section_key: st.section_key,
      expected_text: row.text ?? "",
      text: st.text,
      suggestions: st.suggestions,
      check_source: st.check_source,
    };
    if (!outcome.accepted) return base;
    return { ...base, ...recheck(st, (row.check_issues ?? []) as SectionIssue[], !!row.needs_review) };
  });

  const source = !outcome.accepted ? "reject" : outcome.suggestion.kind === "placement" ? "move" : "suggestion";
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
    p_source: source,
  });
  if (error) throw error;

  const glossaryAdded =
    outcome.accepted && outcome.suggestion.kind === "term" && outcome.finalText
      ? await learnTerm(supabase, theCase.lab_id, theCase.report_type ?? "histopathology", outcome.finalText)
      : null;
  return { status: (status as string) ?? null, accepted: outcome.accepted, glossaryAdded };
}

/** "Keep all as said": rejects every pending suggestion on the case, with feedback for each. */
/**
 * "Keep all as said": clears the ordinary pending suggestions (the text
 * stays as dictated) and records that each was kept. Critical-word
 * suggestions are LEFT pending — they must be reviewed one at a time — so
 * the count of those is returned as `critical`.
 */
export async function keepAllAsSaid(supabase: SupabaseClient, caseId: string): Promise<{ status: string | null; kept: number; critical: number }> {
  const { rows } = await loadCase(supabase, caseId);
  let critical = 0;
  // Each section keeps its critical suggestions; the rest are cleared.
  const sections = rows
    .map((r) => {
      const all = (r.suggestions ?? []) as Suggestion[];
      const keepPending = all.filter(isCriticalSuggestion);
      critical += keepPending.length;
      return { r, all, cleared: all.filter((s) => !isCriticalSuggestion(s)), keepPending };
    })
    .filter((x) => x.cleared.length > 0);
  if (!sections.length) return { status: null, kept: 0, critical };

  const feedback = sections.flatMap((x) =>
    x.cleared.map((s) => ({ kind: s.kind, heard_text: s.current_text, suggested_text: s.suggested_text, final_text: null, accepted: false }))
  );
  const { data: status, error } = await supabase.rpc("save_suggestion_outcome", {
    p_case_id: caseId,
    p_sections: sections.map((x) => ({
      section_key: x.r.section_key,
      expected_text: x.r.text ?? "",
      text: x.r.text ?? "",
      suggestions: x.keepPending, // critical suggestions stay on screen
      check_source: x.r.check_source ?? x.r.text ?? "",
    })),
    p_feedback: feedback,
    p_source: "reject",
  });
  if (error) throw error;
  return { status: (status as string) ?? null, kept: feedback.length, critical };
}

/** Undo the last change to a section (a moved text undoes both sections). */
export async function undoSection(supabase: SupabaseClient, sectionId: string): Promise<string | null> {
  const { data, error } = await supabase.rpc("undo_section", { p_section_id: sectionId });
  if (error) throw error;
  return (data as string) ?? null;
}

export type Version = {
  id: string;
  source: string;
  text_before: string | null;
  text_after: string | null;
  edited_by: string | null;
  created_at: string;
  undone: boolean;
};

/** A section's versions, newest first. */
export async function listVersions(supabase: SupabaseClient, sectionId: string): Promise<Version[]> {
  const { data, error } = await supabase
    .from("section_history")
    .select("*")
    .eq("section_id", sectionId)
    .order("created_at", { ascending: false })
    .limit(100);
  if (error) throw error;
  const rows = (data ?? []) as Row[];
  const undone = new Set(rows.map((r) => r.undoes).filter(Boolean));
  return rows
    .sort((a, b) => (b.seq ?? 0) - (a.seq ?? 0) || (a.created_at < b.created_at ? 1 : -1))
    .map((r) => ({
      id: r.id,
      source: r.source,
      text_before: r.text_before,
      text_after: r.text_after,
      edited_by: r.edited_by,
      created_at: r.created_at,
      undone: undone.has(r.id),
    }));
}

/** Restore the text a section had after an earlier change (a new history entry). */
export async function restoreVersion(supabase: SupabaseClient, sectionId: string, historyId: string): Promise<string | null> {
  const { data: section } = await supabase.from("case_sections").select("suggestions").eq("id", sectionId).maybeSingle();
  if (!section) throw new ServiceError(404, "Section not found.");
  const { data: version } = await supabase
    .from("section_history")
    .select("text_after")
    .eq("id", historyId)
    .eq("section_id", sectionId)
    .maybeSingle();
  if (!version) throw new ServiceError(404, "That version wasn't found.");
  const suggestions = rebase(version.text_after ?? "", (section.suggestions ?? []) as Suggestion[]);
  const { data, error } = await supabase.rpc("restore_section_version", {
    p_section_id: sectionId,
    p_history_id: historyId,
    p_suggestions: suggestions,
  });
  if (error) throw error;
  return (data as string) ?? null;
}

/**
 * If this term correction has now been accepted GLOSSARY_AFTER times in the
 * lab, add it to the glossary, unless a doctor removed it before (then it
 * is never re-added). SERVICE ROLE for the change: it's automatic, and the
 * database lets only doctors and admins edit the glossary (staff may accept
 * suggestions too).
 */
export async function learnTerm(
  supabase: SupabaseClient,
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
  const key = value.toLowerCase();
  const { data: learned } = await admin.from("glossary_learning").select("removed_at").eq("lab_id", labId).eq("term_key", key).maybeSingle();
  if (learned) return null; // already learned, or a doctor removed it: never re-add
  const { data: lab } = await admin.from("labs").select("glossary").eq("id", labId).single();
  const glossary = (lab?.glossary as string[] | null) ?? [];
  if (glossary.some((g) => g.toLowerCase() === key)) return null;

  const { error: insertError } = await admin.from("glossary_learning").insert({ lab_id: labId, term_key: key, term: value });
  if (insertError) {
    console.error("glossary learning: record failed", { code: insertError.code });
    return null;
  }
  const { error } = await admin.from("labs").update({ glossary: [...glossary, value] }).eq("id", labId);
  if (error) {
    console.error("glossary learning failed", { code: error.code });
    return null;
  }
  return value;
}
