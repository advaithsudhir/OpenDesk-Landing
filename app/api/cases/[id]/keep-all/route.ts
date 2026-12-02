// POST /api/cases/[id]/keep-all
// "Keep all as said": rejects every pending suggestion on the case (the
// text stays as dictated) and records feedback for each one.

import { NextResponse } from "next/server";
import { errorResponse, requireUser } from "@/lib/pipeline/server";
import { keepAllAsSaid } from "@/lib/pipeline/suggestionService";

export const runtime = "nodejs";

export async function POST(_request: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    const { id } = await params;
    const { supabase } = await requireUser();
    const r = await keepAllAsSaid(supabase, id);
    return NextResponse.json(r);
  } catch (err) {
    return errorResponse(err);
  }
}
