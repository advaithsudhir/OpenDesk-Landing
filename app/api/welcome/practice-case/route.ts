// POST /api/welcome/practice-case
// The first-time welcome's practice dictation needs a case: one test case
// per person ("PRACTICE-xxxxxx"), made once and reused. A test case never
// teaches the AI and is marked "Test" in the case list.

import { NextResponse } from "next/server";
import { errorResponse, HttpError, requireUser } from "@/lib/pipeline/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { getAppContext } from "@/lib/app/context";

export const runtime = "nodejs";

export async function POST() {
  try {
    await requireUser();
    const { user, lab } = await getAppContext();
    if (!lab) throw new HttpError(403, "You're not part of a lab.");
    const biopsyNo = `PRACTICE-${user.id.replace(/-/g, "").slice(0, 6).toUpperCase()}`;

    // Service role: staff can't mark a case as a test case themselves.
    const admin = createAdminClient();
    const { data: found } = await admin.from("cases").select("id").eq("lab_id", lab.id).eq("biopsy_no", biopsyNo).maybeSingle();
    if (found) return NextResponse.json({ case_id: found.id, biopsy_no: biopsyNo });

    const { data, error } = await admin
      .from("cases")
      .insert({ lab_id: lab.id, biopsy_no: biopsyNo, specimen_label: "Practice dictation", is_test: true, created_by: user.id })
      .select("id")
      .single();
    if (error || !data) {
      if (error?.code === "42501") throw new HttpError(403, error.message); // a paused lab
      throw new HttpError(500, "The practice case couldn't be created.");
    }
    return NextResponse.json({ case_id: data.id, biopsy_no: biopsyNo });
  } catch (err) {
    return errorResponse(err);
  }
}
