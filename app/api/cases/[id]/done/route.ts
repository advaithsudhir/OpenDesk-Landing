// POST /api/cases/[id]/done
// "Done — copied to lab software": approve and run the learning step without
// sending an email (see lib/report/send.ts markCaseDone). Doctors and admins
// only; the same readiness blockers as Approve apply.

import { NextResponse } from "next/server";
import { errorResponse, requireUser } from "@/lib/pipeline/server";
import { markCaseDone } from "@/lib/report/send";

export const runtime = "nodejs";

export async function POST(_request: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    const { id } = await params;
    const { supabase, user } = await requireUser();
    const result = await markCaseDone({ supabase, caseId: id, userId: user.id });
    return NextResponse.json(result);
  } catch (err) {
    return errorResponse(err);
  }
}
