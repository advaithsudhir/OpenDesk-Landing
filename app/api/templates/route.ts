// /api/templates — the lab's section templates.
//   GET                                   list (any lab member)
//   POST   { name, trigger_phrases, section_key, body }
//   PATCH  { id, ...any of those fields }
//   DELETE { id }
// Creating, changing and deleting are for doctors and admins only; the
// database rules enforce it.

import { NextResponse } from "next/server";
import * as z from "zod/v4";
import { errorResponse, HttpError, requireLab, requireUser } from "@/lib/pipeline/server";
import { getReportType, sectionKeys } from "@/config/report-types";

export const runtime = "nodejs";

const COLUMNS = "*";

const Fields = z.object({
  name: z.string().trim().min(1).max(100),
  trigger_phrases: z.array(z.string().trim().min(1).max(100)).max(20),
  section_key: z.string(),
  report_type: z.string().default("histopathology"),
  body: z.string().trim().min(1).max(5000),
});

const NOT_ALLOWED = "Template not found, or only doctors and admins can change templates.";

export async function GET() {
  try {
    const { supabase, user } = await requireUser();
    const { labId } = await requireLab(supabase, user.id);
    const { data, error } = await supabase.from("section_templates").select(COLUMNS).eq("lab_id", labId).order("name");
    if (error) throw error;
    return NextResponse.json({ templates: data });
  } catch (err) {
    return errorResponse(err);
  }
}

export async function POST(request: Request) {
  try {
    const { supabase, user } = await requireUser();
    const { labId } = await requireLab(supabase, user.id);
    const parsed = Fields.safeParse(await request.json().catch(() => null));
    if (!parsed.success) throw new HttpError(400, "Send name, trigger_phrases, section_key and body.");
    if (!sectionKeys(getReportType(parsed.data.report_type)).includes(parsed.data.section_key)) {
      throw new HttpError(400, "That section isn't part of this report type.");
    }
    const { data, error } = await supabase
      .from("section_templates")
      .insert({ ...parsed.data, lab_id: labId, created_by: user.id })
      .select(COLUMNS)
      .single();
    if (error) throw error;
    return NextResponse.json({ template: data }, { status: 201 });
  } catch (err) {
    return errorResponse(err);
  }
}

export async function PATCH(request: Request) {
  try {
    const { supabase } = await requireUser();
    const parsed = Fields.partial()
      .extend({ id: z.uuid() })
      .safeParse(await request.json().catch(() => null));
    if (!parsed.success) throw new HttpError(400, "Send id and the fields to change.");
    const { id, ...changes } = parsed.data;
    if (!Object.keys(changes).length) throw new HttpError(400, "Nothing to change.");
    const { data, error } = await supabase.from("section_templates").update(changes).eq("id", id).select(COLUMNS);
    if (error) throw error;
    if (!data?.length) throw new HttpError(403, NOT_ALLOWED);
    return NextResponse.json({ template: data[0] });
  } catch (err) {
    return errorResponse(err);
  }
}

export async function DELETE(request: Request) {
  try {
    const { supabase } = await requireUser();
    const parsed = z.object({ id: z.uuid() }).safeParse(await request.json().catch(() => null));
    if (!parsed.success) throw new HttpError(400, "Send the template's id.");
    const { data, error } = await supabase.from("section_templates").delete().eq("id", parsed.data.id).select("id");
    if (error) throw error;
    if (!data?.length) throw new HttpError(403, NOT_ALLOWED);
    return NextResponse.json({ deleted: parsed.data.id });
  } catch (err) {
    return errorResponse(err);
  }
}
