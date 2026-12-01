// PATCH /api/sections/[id]
// JSON: { text?: string, reviewed?: boolean }
//   text      a typed edit (history 'manual_edit')
//   reviewed  true = "I've checked this": clears needs_review and records
//             who checked it. Doctors and admins only. needs_review is
//             never cleared any other way.

import { NextResponse } from "next/server";
import * as z from "zod/v4";
import { errorResponse, HttpError, requireUser } from "@/lib/pipeline/server";

export const runtime = "nodejs";

const Body = z.object({ text: z.string().optional(), reviewed: z.boolean().optional() });

export async function PATCH(request: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    const { id } = await params;
    const { supabase } = await requireUser();
    const parsed = Body.safeParse(await request.json().catch(() => null));
    if (!parsed.success || (parsed.data.text === undefined && !parsed.data.reviewed)) {
      throw new HttpError(400, "Send text and/or reviewed: true.");
    }

    const { error } = await supabase.rpc("edit_section", {
      p_section_id: id,
      p_text: parsed.data.text ?? null,
      p_reviewed: parsed.data.reviewed === true,
    });
    if (error) throw error;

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
