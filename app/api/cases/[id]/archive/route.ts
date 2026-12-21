// POST /api/cases/[id]/archive   { archived: boolean }
// Archives a case (or unarchives it). Doctors and admins only; the database
// enforces this too (set_case_archived). Archived cases are hidden from the
// Cases list, left out of stats/accuracy/learning, and can't be sent.

import { NextResponse } from "next/server";
import { errorResponse, HttpError, requireUser } from "@/lib/pipeline/server";

export const runtime = "nodejs";

export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    const { id } = await params;
    const { supabase } = await requireUser();
    const body = (await request.json().catch(() => null)) as { archived?: unknown } | null;
    if (typeof body?.archived !== "boolean") throw new HttpError(400, "archived must be true or false.");

    const { error } = await supabase.rpc("set_case_archived", { p_case_id: id, p_archived: body.archived });
    if (error) {
      if (error.code === "PGRST202" || error.code === "42883") {
        throw new HttpError(503, "Archiving isn't set up yet: run migration 20261222000000_archive_cases.sql.");
      }
      if (error.code === "42501") throw new HttpError(403, "Only a doctor or admin can archive a case.");
      throw error;
    }
    return NextResponse.json({ archived: body.archived });
  } catch (err) {
    return errorResponse(err);
  }
}
