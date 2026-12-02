// POST /api/sections/[id]/suggestions
// JSON: { suggestion_id, action: "accept" | "reject", text? }
//   accept  applies the suggestion (text = the doctor's edited version, or
//           the value for a template blank), re-runs the code checks (no AI),
//           and records the feedback. A placement suggestion moves the text.
//   reject  ("Keep as said") removes the suggestion and records the feedback.
// A term correction accepted 3+ times is added to the lab's glossary
// (unless a doctor removed it before).

import { NextResponse } from "next/server";
import * as z from "zod/v4";
import { errorResponse, HttpError, requireUser } from "@/lib/pipeline/server";
import { respondToSuggestion } from "@/lib/pipeline/suggestionService";

export const runtime = "nodejs";

const Body = z.object({
  suggestion_id: z.string().min(1),
  action: z.enum(["accept", "reject"]),
  text: z.string().max(500).nullish(),
});

export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    const { id } = await params;
    const { supabase } = await requireUser();
    const parsed = Body.safeParse(await request.json().catch(() => null));
    if (!parsed.success) throw new HttpError(400, 'Send suggestion_id and action ("accept" or "reject").');
    const { suggestion_id, action, text } = parsed.data;
    const r = await respondToSuggestion(supabase, id, suggestion_id, action, text);
    return NextResponse.json({ status: r.status, accepted: r.accepted, glossary_added: r.glossaryAdded });
  } catch (err) {
    return errorResponse(err);
  }
}
