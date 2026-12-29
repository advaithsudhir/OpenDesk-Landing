// Approve and email (server only).
//
//   1. Checks: doctor/admin, report ready (report_blockers), not already
//      sent unless it was edited since (then it's a corrected report, which
//      the doctor must confirm), lab has a report email.
//   2. Builds the email (lib/report/email.ts).
//   3. Sends it through Resend with an idempotency key made from the case
//      and the exact email, so a double tap or a retry never sends twice.
//   4. finish_report_send: approves (style example unless a test case),
//      logs the send in email_log (append-only), marks the case sent.
// If Resend fails nothing is recorded or marked as sent.

import { createHash } from "node:crypto";
import type { SupabaseClient } from "@supabase/supabase-js";
import { Resend } from "resend";
import { detectSpecimen } from "../../config/knowledge/histopathology";
import { getReportType } from "../../config/report-types";
import { deidentify, diffEdits } from "../pipeline/labLearning";
import { HttpError, roleIn } from "../pipeline/server";
import { PAUSED_MESSAGE } from "../app/pausedMessage";
import { buildReportEmail, reportSections, type ReportEmail } from "./email";

export type OutgoingEmail = ReportEmail & { from: string; to: string };
export type MailResult = { id: string } | { error: { message: string; name?: string; statusCode?: number | null } };
/** Sends one email; `idempotencyKey`: the same key never sends twice. */
export type Mailer = (email: OutgoingEmail, idempotencyKey: string) => Promise<MailResult>;

export function resendMailer(apiKey: string): Mailer {
  const resend = new Resend(apiKey);
  return async (email, idempotencyKey) => {
    try {
      const { data, error } = await resend.emails.send(
        { from: email.from, to: email.to, subject: email.subject, html: email.html, text: email.text },
        { idempotencyKey }
      );
      if (error || !data) return { error: { message: error?.message ?? "no reply", name: error?.name, statusCode: (error as { statusCode?: number } | null)?.statusCode ?? null } };
      return { id: data.id };
    } catch (err) {
      return { error: { message: err instanceof Error ? err.message : "request failed" } };
    }
  };
}

/** Same case and same email → same key (Resend keys last 24 h; email_log keeps them forever). */
export function sendIdempotencyKey(caseId: string, email: ReportEmail): string {
  const hash = createHash("sha256").update(`${email.subject}\n${email.text}\n${email.html}`).digest("hex").slice(0, 40);
  return `report-${caseId}-${hash}`;
}

export type SendResult = {
  sent_at: string;
  sent_to: string;
  subject: string;
  corrected: boolean;
  is_test: boolean;
  /** This exact report had already been sent (a double tap): nothing new was sent. */
  already_sent: boolean;
};

type HistoryRow = { section_id: string; text_after: string | null; seq: number | null; created_at: string };
const missingFunction = (code?: string) => code === "PGRST202" || code === "42883";

export async function sendReport(opts: {
  supabase: SupabaseClient;
  caseId: string;
  userId: string;
  mailer: Mailer;
  from: string;
  /** The doctor confirmed sending a corrected report. */
  confirmCorrected?: boolean;
}): Promise<SendResult> {
  const { supabase, caseId } = opts;

  // "*": works whichever migrations have run.
  const { data: theCase } = await supabase.from("cases").select("*").eq("id", caseId).maybeSingle();
  if (!theCase) throw new HttpError(404, "Case not found.");
  const role = await roleIn(supabase, theCase.lab_id, opts.userId);
  if (role !== "doctor" && role !== "admin") throw new HttpError(403, "Only a doctor can approve and send.");

  const corrected = theCase.status === "sent";
  if (corrected && !theCase.edited_after_sending) {
    throw new HttpError(409, "This report has already been sent. Edit it to send a corrected report.");
  }
  if (corrected && !opts.confirmCorrected) throw new HttpError(409, "Confirm that you want to send a corrected report.");

  const { data: blocker, error: blockErr } = await supabase.rpc("report_blockers", { p_case_id: caseId });
  if (blockErr) {
    if (missingFunction(blockErr.code)) throw new HttpError(503, "Sending isn't set up yet: run migration 20261211000000_report_sending.sql.");
    throw blockErr;
  }
  if (blocker) throw new HttpError(409, blocker as string);

  // "*": works before and after the internal-console migration (status, report_header).
  const { data: lab } = await supabase.from("labs").select("*").eq("id", theCase.lab_id).single();
  if (lab?.status === "paused") throw new HttpError(403, PAUSED_MESSAGE);
  const to = String(lab?.report_email ?? "").trim();
  if (!to) throw new HttpError(400, "The lab's report email isn't set. An admin can add it in Settings.");

  const { data: rows, error: secErr } = await supabase.from("case_sections").select("id, section_key, text").eq("case_id", caseId);
  if (secErr) throw new HttpError(500, "Couldn't read the case's sections.");
  const sectionRows = rows ?? [];
  const rt = getReportType(theCase.report_type);
  const texts = Object.fromEntries(sectionRows.map((s) => [s.section_key, s.text ?? ""]));
  const email = buildReportEmail({
    labName: String(lab?.report_header || lab?.name || ""),
    biopsyNo: theCase.biopsy_no,
    sections: reportSections(rt, texts, (lab?.section_labels as Record<string, string> | null) ?? undefined),
    rt,
    isTest: !!theCase.is_test,
    corrected,
  });
  const key = sendIdempotencyKey(caseId, email);

  const already = async (): Promise<SendResult | null> => {
    const { data } = await supabase.from("email_log").select("*").eq("idempotency_key", key).maybeSingle();
    return data
      ? { sent_at: data.sent_at, sent_to: data.sent_to, subject: data.subject ?? email.subject, corrected: !!data.corrected, is_test: !!data.is_test, already_sent: true }
      : null;
  };
  const before = await already();
  if (before) return before;

  const mail = await opts.mailer({ ...email, from: opts.from, to }, key);
  if ("error" in mail) {
    if (mail.error.statusCode === 409 || /concurrent/i.test(mail.error.name ?? "")) {
      throw new HttpError(409, "This report is already being sent. Wait a moment, then refresh.");
    }
    throw new HttpError(502, `The email wasn't sent (${mail.error.message}). Nothing was marked as sent.`);
  }

  const learning = await learningPayload(supabase, theCase.biopsy_no, sectionRows);
  const { data: sentAt, error } = await supabase.rpc("finish_report_send", {
    p_case_id: caseId,
    p_sent_to: to,
    p_subject: email.subject,
    p_body_snapshot: email.text,
    p_resend_id: mail.id,
    p_idempotency_key: key,
    p_corrected: corrected,
    p_specimen_type: learning.specimen.specimen_type,
    p_site: learning.specimen.site,
    p_sections: learning.sections,
    p_edits: learning.edits,
  });
  if (error) {
    if (error.code === "23505") {
      const done = await already(); // a double tap finished first
      if (done) return done;
    }
    throw new HttpError(
      500,
      "The email was sent, but saving that it was sent failed. Tap Retry: it won't send a second email."
    );
  }
  return { sent_at: sentAt as string, sent_to: to, subject: email.subject, corrected, is_test: !!theCase.is_test, already_sent: false };
}

export type DoneResult = { approved_at: string; is_test: boolean; already_done: boolean };

/**
 * "Done — copied to lab software": the same as approval (approve_case — sets
 * approved_at, runs the learning step, and applies the same readiness blockers
 * and the same doctor/admin-only rule), but WITHOUT sending any email. For labs
 * that copy the report into their own software instead of emailing it from here.
 * Idempotent: a case that's already approved or sent is left as it is (so the
 * learning step never runs twice for it).
 */
export async function markCaseDone(opts: { supabase: SupabaseClient; caseId: string; userId: string }): Promise<DoneResult> {
  const { supabase, caseId } = opts;
  const { data: theCase } = await supabase.from("cases").select("*").eq("id", caseId).maybeSingle();
  if (!theCase) throw new HttpError(404, "Case not found.");
  const role = await roleIn(supabase, theCase.lab_id, opts.userId);
  if (role !== "doctor" && role !== "admin") throw new HttpError(403, "Only a doctor can mark a report as done.");

  if (theCase.approved_at || theCase.status === "sent") {
    return { approved_at: (theCase.approved_at as string | null) ?? new Date().toISOString(), is_test: !!theCase.is_test, already_done: true };
  }

  const { data: rows, error: secErr } = await supabase.from("case_sections").select("id, section_key, text").eq("case_id", caseId);
  if (secErr) throw new HttpError(500, "Couldn't read the case's sections.");
  const learning = await learningPayload(supabase, theCase.biopsy_no, rows ?? []);
  const { data: approvedAt, error } = await supabase.rpc("approve_case", {
    p_case_id: caseId,
    p_specimen_type: learning.specimen.specimen_type,
    p_site: learning.specimen.site,
    p_sections: learning.sections,
    p_edits: learning.edits,
  });
  if (error) {
    if (missingFunction(error.code)) throw new HttpError(503, "Approving isn't set up yet: run migration 20261211000000_report_sending.sql.");
    throw error; // OD409 blockers / 42501 role / 22023 are mapped by errorResponse
  }
  return { approved_at: approvedAt as string, is_test: !!theCase.is_test, already_done: false };
}

/**
 * For the lab to learn from (approve_case): the de-identified approved
 * sections, the specimen type and site, and per section the changes from
 * the AI's latest dictated draft.
 */
async function learningPayload(supabase: SupabaseClient, biopsyNo: string | null, sections: { id: string; section_key: string; text: string | null }[]) {
  const { data: history } = await supabase
    .from("section_history")
    .select("section_id, text_after, seq, created_at")
    .in("section_id", sections.map((s) => s.id))
    .eq("source", "dictation");
  const latestDraft = new Map<string, string>();
  for (const h of ((history ?? []) as HistoryRow[]).sort(
    (a, b) => (a.seq ?? 0) - (b.seq ?? 0) || (a.created_at < b.created_at ? -1 : 1)
  )) {
    latestDraft.set(h.section_id, h.text_after ?? "");
  }
  const clean = (t: string) => deidentify(t, biopsyNo);
  const finalSections: Record<string, string> = {};
  const edits: { section_key: string; ai_text: string; final_text: string; changes: unknown }[] = [];
  for (const s of sections) {
    const finalText = clean(s.text ?? "");
    finalSections[s.section_key] = finalText;
    const draft = latestDraft.get(s.id);
    if (draft === undefined) continue; // typed by hand: no AI draft
    const aiText = clean(draft);
    edits.push({ section_key: s.section_key, ai_text: aiText, final_text: finalText, changes: diffEdits(aiText, finalText) });
  }
  const specimen = detectSpecimen(`${finalSections.nature_of_specimen ?? ""}\n${finalSections.macroscopy ?? ""}`);
  return { sections: finalSections, edits, specimen };
}
