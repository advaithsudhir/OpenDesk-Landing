// POST /api/cases/[id]/number   { biopsy_no }
// Adds or corrects a case's biopsy number. Back-to-back cases can be created
// without one (missing, or a duplicate kept out); the doctor sets it here
// before the case can be approved or sent. RLS lets a lab member edit a case
// that isn't sent; a duplicate fails on the unique constraint (23505 -> 409).

import { NextResponse } from "next/server";
import * as z from "zod/v4";
import { errorResponse, HttpError, requireUser } from "@/lib/pipeline/server";

export const runtime = "nodejs";

const Body = z.object({ biopsy_no: z.string() });

export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    const { id } = await params;
    const { supabase } = await requireUser();
    const parsed = Body.safeParse(await request.json().catch(() => null));
    if (!parsed.success) throw new HttpError(400, "Send the biopsy number.");
    const number = parsed.data.biopsy_no.trim();
    if (!number) throw new HttpError(400, "A biopsy number is required.");

    // Setting or correcting the number also confirms it (clears the auto-number
    // "check" mark). auto_numbered exists after migration 20270104; on a
    // pre-migration database the update drops it and retries without it.
    let { data, error } = await supabase
      .from("cases")
      .update({ biopsy_no: number, heard_biopsy_no: null, auto_numbered: false })
      .eq("id", id)
      .select("id")
      .maybeSingle();
    if (error && /auto_numbered/.test(error.message ?? "")) {
      ({ data, error } = await supabase
        .from("cases")
        .update({ biopsy_no: number, heard_biopsy_no: null })
        .eq("id", id)
        .select("id")
        .maybeSingle());
    }
    if (error) throw error; // 23505 (duplicate) -> errorResponse maps to 409
    if (!data) throw new HttpError(404, "Case not found, or it can no longer be edited.");
    return NextResponse.json({ ok: true, biopsy_no: number });
  } catch (err) {
    return errorResponse(err);
  }
}
