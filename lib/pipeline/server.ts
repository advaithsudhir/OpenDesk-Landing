// Helpers shared by the API routes. Everything here uses the logged-in
// user's Supabase session (so the database rules apply), except
// recordUsage and attachDraftUsage, which use the service role: ai_usage
// has no insert or update rule for users, so that people can't write or
// change their own cost records.

import { NextResponse } from "next/server";
import type { SupabaseClient, User } from "@supabase/supabase-js";
import { createAdminClient } from "../supabase/admin";
import { createClient } from "../supabase/server";
export { matchesPattern } from "./biopsy";
import { labelIsAutomatic, specimenLabelFrom } from "./specimen";
import { aggregateEditRules, correctedTerms, onlyThisLabsRealCases, textKeyterms, type LearningRow, type EditPair, type LabExample } from "./labLearning";
import { buildSttTerms } from "./sttTerms";
import type { LabPreference } from "./preferences";
import { ServiceError } from "./suggestionService";
import { getReportType, sectionKeys, type ReportType } from "../../config/report-types";
import { PipelineError, type LabContext, type PastCorrection, type SectionKey, type UsageRecord } from "./types";

export type Role = "doctor" | "staff" | "admin";

export class HttpError extends Error {
  constructor(public status: number, message: string) {
    super(message);
  }
}

export async function requireUser(): Promise<{ supabase: SupabaseClient; user: User }> {
  const supabase = await createClient();
  const { data, error } = await supabase.auth.getUser();
  if (error || !data.user) throw new HttpError(401, "Please log in.");
  return { supabase, user: data.user };
}

/** The user's lab: their first lab by name, as in the app shell. */
export async function requireLab(supabase: SupabaseClient, userId: string): Promise<{ labId: string; role: Role }> {
  const { data, error } = await supabase
    .from("lab_members")
    .select("role, labs ( id, name )")
    .eq("user_id", userId);
  if (error) throw new HttpError(500, "Couldn't read your lab.");
  const labs = (data ?? [])
    .map((m) => ({ role: m.role as Role, lab: m.labs as unknown as { id: string; name: string } | null }))
    .filter((m): m is { role: Role; lab: { id: string; name: string } } => m.lab !== null)
    .sort((a, b) => a.lab.name.localeCompare(b.lab.name));
  if (!labs.length) throw new HttpError(403, "You're not part of a lab yet.");
  return { labId: labs[0].lab.id, role: labs[0].role };
}

export async function roleIn(supabase: SupabaseClient, labId: string, userId: string): Promise<Role | null> {
  const { data } = await supabase
    .from("lab_members")
    .select("role")
    .eq("lab_id", labId)
    .eq("user_id", userId)
    .maybeSingle();
  return (data?.role as Role | undefined) ?? null;
}

/**
 * This lab's approved examples or edits, without test cases. The database
 * rules already show a lab only its own rows; the lab and test checks are
 * repeated here so another lab's or a test case's report can never reach
 * this lab's AI. Before the lab-learning migration the tables don't exist
 * (no examples yet); before the test-case migration there is no is_test.
 */
async function loadLearningRows(
  supabase: SupabaseClient,
  table: "lab_examples" | "lab_edits",
  columns: string,
  labId: string,
  reportType: string,
  limit: number
): Promise<Record<string, unknown>[]> {
  const query = (cols: string, realOnly: boolean) => {
    let q = supabase.from(table).select(cols).eq("lab_id", labId).eq("report_type", reportType);
    if (realOnly) q = q.eq("cases.is_test", false).eq("cases.archived", false);
    return q.order("created_at", { ascending: false }).limit(limit);
  };
  let res = await query(`lab_id, ${columns}, cases!inner(is_test, archived)`, true);
  if (res.error) res = await query(`lab_id, ${columns}`, false);
  if (res.error) return [];
  return onlyThisLabsRealCases((res.data ?? []) as unknown as LearningRow[], labId);
}

/** How many recent accepted corrections the Cleaner gets as examples. */
const PAST_CORRECTIONS = 20;

/**
 * The lab's context for one report type: glossary, settings, that type's
 * templates, and recently accepted corrections. Reads with "*" so it keeps
 * working whichever migrations have been run.
 */
export async function loadLabContext(
  supabase: SupabaseClient,
  labId: string,
  reportType: string = "histopathology"
): Promise<LabContext> {
  const [lab, templates, feedback, examples, edits, prefs, phrases] = await Promise.all([
    supabase.from("labs").select("*").eq("id", labId).single(),
    supabase.from("section_templates").select("*").eq("lab_id", labId).order("name"),
    supabase
      .from("suggestion_feedback")
      .select("heard_text, final_text, kind")
      .eq("lab_id", labId)
      .eq("report_type", reportType)
      .eq("accepted", true)
      .in("kind", ["term", "possible_mishearing"])
      .order("created_at", { ascending: false })
      .limit(100),
    loadLearningRows(supabase, "lab_examples", "case_id, specimen_type, site, sections, created_at", labId, reportType, 200),
    loadLearningRows(supabase, "lab_edits", "case_id, changes", labId, reportType, 500),
    // Approved rules: the safe ones (auto) are applied automatically, the
    // rest are offered as suggestions. Before the learned-preferences
    // migration the table doesn't exist: no rules yet.
    supabase
      .from("learned_preferences")
      .select("from_text, to_text, kind, auto, status")
      .eq("lab_id", labId)
      .eq("report_type", reportType)
      .eq("status", "approved")
      .limit(200),
    // The lab's canonical wordings for this type. Before its migration the
    // table doesn't exist: no standard phrases yet.
    supabase
      .from("lab_standard_phrases")
      .select("section_key, text")
      .eq("lab_id", labId)
      .eq("report_type", reportType)
      .limit(200),
  ]);
  if (lab.error || templates.error) throw new HttpError(500, "Couldn't read the lab's glossary and templates.");

  const seen = new Set<string>();
  const pastCorrections: PastCorrection[] = [];
  for (const r of feedback.error ? [] : feedback.data ?? []) {
    const heard = String(r.heard_text ?? "").trim();
    const final = String(r.final_text ?? "").trim();
    const k = `${heard.toLowerCase()}→${final.toLowerCase()}`;
    if (!heard || !final || heard === final || seen.has(k)) continue;
    seen.add(k);
    pastCorrections.push({ heard, final });
    if (pastCorrections.length >= PAST_CORRECTIONS) break;
  }

  const keys = new Set(sectionKeys(getReportType(reportType)));
  return {
    labId,
    glossary: (lab.data.glossary as string[] | null) ?? [],
    templates: (templates.data ?? []).filter(
      (t) => (t.report_type ?? "histopathology") === reportType && keys.has(t.section_key)
    ),
    biopsyPattern: (lab.data.biopsy_pattern as string | null) ?? null,
    paused: lab.data.status === "paused",
    matchDecimals: (lab.data.match_decimals as boolean | null) ?? true,
    headingWords: (lab.data.heading_words as LabContext["headingWords"] | null) ?? {},
    pastCorrections,
    examples: examples as unknown as LabExample[],
    editRules: aggregateEditRules(edits.flatMap((r) => (r.changes ?? []) as EditPair[])),
    preferences: (prefs.error ? [] : (prefs.data ?? [])) as unknown as LabPreference[],
    standardPhrases: (phrases.error ? [] : (phrases.data ?? [])).map((p) => ({ text: String(p.text ?? ""), section: (p.section_key as string | null) ?? null })),
    sectionLabels: (lab.data.section_labels as Record<string, string> | null) ?? {},
    typeSettings: (lab.data.type_settings as Record<string, Record<string, unknown>> | null) ?? {},
  };
}

/**
 * Words for speech-to-text to listen out for: "biopsy number", the lab's
 * glossary, terms its doctors have typed in when correcting drafts, its
 * template phrases, then built-in anatomy words, within the provider's limits
 * (see sttTerms.ts).
 */
export function sttTerms(lab: LabContext, priorWords: string[] = [], rt?: ReportType): string[] {
  return buildSttTerms({ ...lab, learnedTerms: correctedTerms(lab.editRules ?? []) }, priorWords, rt?.sttKeyterms);
}

/** Distinctive words from the case's already-filled sections, for this recording's keyterms. */
export function caseKeyterms(existing: Record<string, string> | undefined): string[] {
  return existing ? textKeyterms(Object.values(existing)) : [];
}

/**
 * Keeps the case's specimen label in step with Nature of specimen, unless
 * the doctor typed their own label. Uses the user's session. A failure is
 * logged and otherwise ignored: the label is a convenience.
 */
export async function syncSpecimenLabel(
  supabase: SupabaseClient,
  caseId: string,
  currentLabel: string | null,
  oldNature: string,
  newNature: string
): Promise<void> {
  if (oldNature === newNature || !labelIsAutomatic(currentLabel, oldNature)) return;
  const label = specimenLabelFrom(newNature) || null;
  if (label === (currentLabel ?? null)) return;
  const { error } = await supabase.from("cases").update({ specimen_label: label }).eq("id", caseId);
  if (error) console.error("specimen label update failed", { code: error.code });
}

/** Reads the uploaded audio into memory. It is never written anywhere. */
export async function readAudio(form: FormData): Promise<{ bytes: Uint8Array; mimeType: string }> {
  const file = form.get("audio");
  if (!(file instanceof Blob) || file.size === 0) throw new HttpError(400, "Send the recording as the 'audio' field.");
  if (file.size > 25 * 1024 * 1024) throw new HttpError(413, "The recording is too large (25 MB at most).");
  return { bytes: new Uint8Array(await file.arrayBuffer()), mimeType: file.type.split(";")[0].trim() || "application/octet-stream" };
}

/** A section key of this report type, or null. */
export function parseSectionKey(v: unknown, rt: ReportType = getReportType(null)): SectionKey | null {
  return typeof v === "string" && sectionKeys(rt).includes(v) ? v : null;
}

/**
 * SERVICE ROLE: saves ai_usage rows. Numbers and model names only.
 * A failure here is logged (without any text) but doesn't fail the request.
 */
export async function recordUsage(
  rows: UsageRecord[],
  where: { labId: string; caseId?: string | null; draftId?: string | null }
): Promise<void> {
  if (!rows.length) return;
  const toRow = (r: UsageRecord, withCount: boolean) => {
    const { low_confidence_words, ...rest } = r;
    return {
      ...rest,
      ...(withCount ? { low_confidence_words: low_confidence_words ?? null } : {}),
      lab_id: where.labId,
      case_id: where.caseId ?? null,
      draft_id: where.draftId ?? null,
    };
  };
  let { error } = await createAdminClient().from("ai_usage").insert(rows.map((r) => toRow(r, true)));
  // Before the 20261208 migration the column doesn't exist: save without it.
  if (error && (error.code === "PGRST204" || error.code === "42703")) {
    ({ error } = await createAdminClient().from("ai_usage").insert(rows.map((r) => toRow(r, false))));
  }
  if (error) console.error("ai_usage insert failed", { code: error.code });
}

/** SERVICE ROLE: attaches a confirmed draft's ai_usage rows to its new case (the one change ai_usage allows). */
export async function attachDraftUsage(draftId: string, labId: string, caseId: string): Promise<void> {
  const { error } = await createAdminClient()
    .from("ai_usage")
    .update({ case_id: caseId })
    .eq("draft_id", draftId)
    .eq("lab_id", labId)
    .is("case_id", null);
  if (error) console.error("ai_usage attach failed", { code: error.code });
}

/** Turns any error into a JSON response. Never includes report text. */
export function errorResponse(err: unknown): NextResponse {
  if (err instanceof HttpError) return NextResponse.json({ error: err.message }, { status: err.status });
  if (err instanceof PipelineError) return NextResponse.json({ error: err.message }, { status: err.status });
  if (err instanceof ServiceError) return NextResponse.json({ error: err.message }, { status: err.status });
  const pg = err as { code?: string; message?: string } | null;
  if (pg?.code === "OD409") return NextResponse.json({ error: pg.message }, { status: 409 });
  if (pg?.code === "23505") return NextResponse.json({ error: "That already exists." }, { status: 409 });
  if (pg?.code === "42501") return NextResponse.json({ error: pg.message || "Not allowed." }, { status: 403 });
  if (pg?.code === "22023" || pg?.code === "23514") return NextResponse.json({ error: pg.message }, { status: 400 });
  console.error("API error", { name: err instanceof Error ? err.name : typeof err, code: pg?.code });
  return NextResponse.json({ error: "Something went wrong. Please try again." }, { status: 500 });
}
