// POST /api/sections/[id]/undo
// Undoes the last change to the section (typed edit, accepted suggestion,
// moved text or dictation). A moved text is undone in both sections. The
// undo is a new history entry; history is never deleted.

import { NextResponse } from "next/server";
import { errorResponse, requireUser } from "@/lib/pipeline/server";
import { undoSection } from "@/lib/pipeline/suggestionService";

export const runtime = "nodejs";

export async function POST(_request: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    const { id } = await params;
    const { supabase } = await requireUser();
    return NextResponse.json({ status: await undoSection(supabase, id) });
  } catch (err) {
    return errorResponse(err);
  }
}
