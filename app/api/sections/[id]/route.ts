// PATCH /api/sections/[id]
// JSON: { text?: string, reviewed?: boolean }
//   text      a typed edit (history 'manual_edit')
//   reviewed  true = "I've checked this": clears needs_review and records
//             who checked it. Doctors and admins only. needs_review is
//             never cleared any other way.

import { NextResponse } from "next/server";
import * as z from "zod/v4";
import { errorResponse, HttpError, requireUser, syncSpecimenLabel } from "@/lib/pipeline/server";
import { runReportChecks } from "@/reportChecks";

export const runtime = "nodejs";

const Body = z.object({
  text: z.string().optional(),
  reviewed: z.boolean().optional(),
  // A tap-to-correct change: the word/phrase replaced and what it became.
  // Recorded as a correction the lab can learn from (like an accepted
  // suggestion), on top of the edit itself.
  correction: z.object({ from: z.string().min(1).max(200), to: z.string().max(200) }).optional(),
});

export async function PATCH(request: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    const { id } = await params;
    const { supabase } = await requireUser();
    const parsed = Body.safeParse(await request.json().catch(() => null));
    if (!parsed.success || (parsed.data.text === undefined && !parsed.data.reviewed)) {
      throw new HttpError(400, "Send text and/or reviewed: true.");
    }

    // Before the edit: needed to keep the specimen label in step, and to
    // see which pending suggestions the typed text resolves.
    const { data: before } = await supabase
      .from("case_sections")
      .select("section_key, text, case_id, suggestions, check_source, cases ( specimen_label )")
      .eq("id", id)
      .maybeSingle();

    const { error } = await supabase.rpc("edit_section", {
      p_section_id: id,
      p_text: parsed.data.text ?? null,
      p_reviewed: parsed.data.reviewed === true,
    });
    if (error) throw error;

    if (before?.section_key === "nature_of_specimen" && parsed.data.text !== undefined) {
      const label = (before.cases as unknown as { specimen_label: string | null } | null)?.specimen_label ?? null;
      await syncSpecimenLabel(supabase, before.case_id, label, before.text ?? "", parsed.data.text);
    }

    // The doctor typed over a suggestion: mark it handled and learn from the
    // typing. A suggestion whose words are still in the text is left pending.
    const newText = parsed.data.text;
    const pending = (before?.suggestions ?? []) as { kind: string; current_text: string; suggested_text: string }[];
    if (newText !== undefined && pending.length) {
      const kept = pending.filter((s) => s.current_text && newText.includes(s.current_text));
      const resolved = pending.filter((s) => !kept.includes(s));
      if (resolved.length) {
        await supabase.rpc("save_suggestion_outcome", {
          p_case_id: before!.case_id,
          p_sections: [{ section_key: before!.section_key, expected_text: newText, text: newText, suggestions: kept, check_source: newText }],
          // Accepted when the doctor typed exactly what OpenDesk suggested.
          p_feedback: resolved.map((s) => ({
            kind: s.kind,
            heard_text: s.current_text,
            suggested_text: s.suggested_text,
            final_text: newText.slice(0, 500),
            accepted: !!s.suggested_text && newText.includes(s.suggested_text),
          })),
          p_source: "reject",
        });
      }
    }

    // A tapped correction is learning too, even when it didn't resolve a
    // pending suggestion: record it so the lab's repeated fixes can become a
    // suggested rule (see learned preferences).
    const correction = parsed.data.correction;
    if (newText !== undefined && correction && correction.from.trim() && correction.from.trim() !== correction.to.trim()) {
      await supabase.rpc("save_suggestion_outcome", {
        p_case_id: before!.case_id,
        p_sections: [],
        p_feedback: [
          {
            kind: "term",
            heard_text: correction.from.trim().slice(0, 500),
            suggested_text: correction.to.trim().slice(0, 500),
            final_text: correction.to.trim().slice(0, 500),
            accepted: true,
          },
        ],
        p_source: "reject",
      });
    }

    // Re-run the code checks on the corrected text. These are self-contained
    // (a manual edit becomes its own check source), so they catch a
    // correction that introduces a problem — e.g. non-English script — and
    // flag it for review. They only ever add a flag, never clear one (only
    // "I've checked this" clears review).
    if (newText !== undefined) {
      const { data: now } = await supabase
        .from("case_sections")
        .select("check_source, check_issues, needs_review")
        .eq("id", id)
        .maybeSingle();
      if (now) {
        const fresh = runReportChecks(now.check_source ?? newText, newText).issues;
        const existing = (now.check_issues ?? []) as { source?: string; type: string; message: string; detail?: string[] }[];
        const added = fresh.filter((f) => !existing.some((e) => e.type === f.type && e.message === f.message));
        if (added.length) {
          await supabase
            .from("case_sections")
            .update({
              check_issues: [...existing, ...added.map((f) => ({ source: "code", type: f.type, message: f.message, detail: f.detail }))],
              needs_review: true,
            })
            .eq("id", id);
        }
      }
    }

    const { data: section } = await supabase
      .from("case_sections")
      .select("id, case_id, section_key, text, ai_flags, check_issues, needs_review, reviewed_by, last_edited_at")
      .eq("id", id)
      .single();
    return NextResponse.json({ section });
  } catch (err) {
    return errorResponse(err);
  }
}
