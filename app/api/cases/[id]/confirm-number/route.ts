// POST /api/cases/[id]/confirm-number
// Confirms an auto-assigned number the doctor checked against the slide, without
// changing it: clears the "Auto-numbered – check" mark (cases.auto_numbered).
// The number itself is left exactly as it is. RLS lets a lab member update a
// case that isn't sent. No-op (and fine) if the column isn't there yet.

import { NextResponse } from "next/server";
import { errorResponse, HttpError, requireUser } from "@/lib/pipeline/server";

export const runtime = "nodejs";

export async function POST(_request: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    const { id } = await params;
    const { supabase } = await requireUser();
    const { data, error } = await supabase
      .from("cases")
      .update({ auto_numbered: false })
      .eq("id", id)
      .select("id")
      .maybeSingle();
    // Pre-migration database (no auto_numbered column): nothing to clear.
    if (error && /auto_numbered/.test(error.message ?? "")) return NextResponse.json({ ok: true });
    if (error) throw error;
    if (!data) throw new HttpError(404, "Case not found, or it can no longer be edited.");
    return NextResponse.json({ ok: true });
  } catch (err) {
    return errorResponse(err);
  }
}
