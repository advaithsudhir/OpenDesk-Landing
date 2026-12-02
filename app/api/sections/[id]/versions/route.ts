// GET  /api/sections/[id]/versions          the section's versions, newest first
// POST /api/sections/[id]/versions          { history_id }: restore the text
//                                            after that change (a new entry)

import { NextResponse } from "next/server";
import * as z from "zod/v4";
import { errorResponse, HttpError, requireUser } from "@/lib/pipeline/server";
import { listVersions, restoreVersion } from "@/lib/pipeline/suggestionService";

export const runtime = "nodejs";

export async function GET(_request: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    const { id } = await params;
    const { supabase } = await requireUser();
    return NextResponse.json({ versions: await listVersions(supabase, id) });
  } catch (err) {
    return errorResponse(err);
  }
}

export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    const { id } = await params;
    const { supabase } = await requireUser();
    const parsed = z.object({ history_id: z.uuid() }).safeParse(await request.json().catch(() => null));
    if (!parsed.success) throw new HttpError(400, "Send the history_id of the version to restore.");
    return NextResponse.json({ status: await restoreVersion(supabase, id, parsed.data.history_id) });
  } catch (err) {
    return errorResponse(err);
  }
}
