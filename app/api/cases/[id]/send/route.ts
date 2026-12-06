// POST /api/cases/[id]/send   { confirm_corrected?: boolean }
// Approve and email: see lib/report/send.ts. Doctors and admins only.

import { NextResponse } from "next/server";
import { errorResponse, HttpError, requireUser } from "@/lib/pipeline/server";
import { resendMailer, sendReport } from "@/lib/report/send";

export const runtime = "nodejs";

export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    const { id } = await params;
    const { supabase, user } = await requireUser();
    const body = (await request.json().catch(() => ({}))) as { confirm_corrected?: unknown };
    const apiKey = process.env.RESEND_API_KEY?.trim();
    const from = process.env.REPORT_FROM_EMAIL?.trim();
    if (!apiKey || !from) throw new HttpError(500, "Email isn't set up on the server (RESEND_API_KEY / REPORT_FROM_EMAIL).");
    const result = await sendReport({
      supabase,
      caseId: id,
      userId: user.id,
      mailer: resendMailer(apiKey),
      from,
      confirmCorrected: body.confirm_corrected === true,
    });
    return NextResponse.json(result);
  } catch (err) {
    return errorResponse(err);
  }
}
