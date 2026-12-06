// POST /api/cases/[id]/test   { is_test: boolean }
// Marks a case as a test case (or a real one). Doctors and admins only;
// the database enforces this too (guard_case_test_flag). Approving a test
// case never saves a style example or edits.

import { NextResponse } from "next/server";
import { errorResponse, HttpError, requireUser, roleIn } from "@/lib/pipeline/server";

export const runtime = "nodejs";

export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    const { id } = await params;
    const { supabase, user } = await requireUser();
    const body = (await request.json().catch(() => null)) as { is_test?: unknown } | null;
    if (typeof body?.is_test !== "boolean") throw new HttpError(400, "is_test must be true or false.");

    const { data: theCase } = await supabase.from("cases").select("id, lab_id").eq("id", id).maybeSingle();
    if (!theCase) throw new HttpError(404, "Case not found.");
    const role = await roleIn(supabase, theCase.lab_id, user.id);
    if (role !== "doctor" && role !== "admin") throw new HttpError(403, "Only a doctor or admin can change whether a case is a test.");

    const { data, error } = await supabase.from("cases").update({ is_test: body.is_test }).eq("id", id).select("is_test").maybeSingle();
    if (error) {
      if (error.code === "PGRST204" || error.code === "42703") {
        throw new HttpError(503, "Test cases aren't set up yet: run migration 20261210000000_test_cases.sql.");
      }
      throw error;
    }
    if (!data) throw new HttpError(403, "You can't change this case.");
    return NextResponse.json({ is_test: data.is_test });
  } catch (err) {
    return errorResponse(err);
  }
}
