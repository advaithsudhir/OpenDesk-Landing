// POST /api/welcome/complete — the first-time welcome is done (or skipped).

import { NextResponse } from "next/server";
import { errorResponse, requireUser } from "@/lib/pipeline/server";

export const runtime = "nodejs";

export async function POST() {
  try {
    const { supabase } = await requireUser();
    const { error } = await supabase.rpc("complete_welcome");
    if (error) throw error;
    return NextResponse.json({ ok: true });
  } catch (err) {
    return errorResponse(err);
  }
}
