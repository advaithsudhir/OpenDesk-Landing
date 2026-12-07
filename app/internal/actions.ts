"use server";

// Internal console actions. Each one checks staff access (requireStaff);
// the database checks again and writes internal_audit_log. Inviting uses
// Supabase Auth with the service role, so those are logged here.

import { revalidatePath } from "next/cache";
import { Resend } from "resend";
import { inviteToLab, resendInviteMailer, type InviteRole } from "@/lib/app/invites";
import { requireStaff } from "@/lib/internal/staff";
import { checkWizard, type WizardInput } from "@/lib/internal/wizard";
import { createAdminClient } from "@/lib/supabase/admin";
import { currentSiteUrl } from "@/lib/supabase/siteUrl";

type Result<T = object> = ({ ok: true } & T) | { ok: false; error: string; errors?: Record<string, string> };

const fail = (err: { message?: string } | null | undefined, fallback: string) => ({ ok: false as const, error: err?.message && err.message !== "Not found" ? err.message : fallback });

async function invitePeople(labId: string, labName: string, people: { email: string; role: InviteRole }[]) {
  const { supabase, user } = await requireStaff();
  const admin = createAdminClient();
  const mailer = await resendInviteMailer();
  const site = await currentSiteUrl();
  const results: { email: string; ok: boolean; error?: string }[] = [];
  for (const p of people) {
    const r = await inviteToLab({ admin, mailer, site, labId, labName, email: p.email, role: p.role, invitedBy: user.id, invitedByName: "OpenDesk" });
    results.push(r.ok ? { email: r.email, ok: true } : { email: r.email, ok: false, error: r.error });
    await supabase.rpc("log_internal_action", { p_action: "invite", p_lab_id: labId, p_details: { email: r.email, role: p.role, sent: r.ok } });
  }
  return results;
}

/** The new lab wizard: everything in one go, then the invites. */
export async function createLab(input: WizardInput): Promise<Result<{ labId: string; invites: { email: string; ok: boolean; error?: string }[] }>> {
  const { supabase } = await requireStaff();
  const checked = checkWizard(input);
  if (!checked.ok) return { ok: false, error: "Please fix the highlighted fields.", errors: checked.errors };
  const { data: labId, error } = await supabase.rpc("internal_create_lab", { p: checked.payload });
  if (error || !labId) return fail(error, "The lab couldn't be created.");
  const invites = await invitePeople(labId as string, checked.payload.name, checked.invites);
  revalidatePath("/internal");
  return { ok: true, labId: labId as string, invites };
}

/** "Send test email" in the wizard: a short message to the report address. */
export async function sendTestEmail(to: string, labName: string): Promise<Result> {
  const { supabase } = await requireStaff();
  const address = to.trim();
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(address)) return { ok: false, error: "Enter the report email first." };
  const apiKey = process.env.RESEND_API_KEY?.trim();
  const from = process.env.REPORT_FROM_EMAIL?.trim();
  if (!apiKey || !from) return { ok: false, error: "Email isn't set up on the server." };
  const name = labName.trim() || "your lab";
  const { error } = await new Resend(apiKey).emails.send({
    from,
    to: address,
    subject: `OpenDesk test email for ${name}`,
    text: `This is a test from OpenDesk. Approved histopathology reports for ${name} will arrive at this address.\n\nNo action is needed.`,
  });
  await supabase.rpc("log_internal_action", { p_action: "test_email", p_lab_id: null, p_details: { to: address, sent: !error } });
  return error ? { ok: false, error: `Not sent: ${error.message}` } : { ok: true };
}

export async function inviteMember(labId: string, labName: string, email: string, role: InviteRole): Promise<Result> {
  const [r] = await invitePeople(labId, labName, [{ email, role }]);
  revalidatePath(`/internal/labs/${labId}`);
  return r.ok ? { ok: true } : { ok: false, error: r.error ?? "The invite couldn't be sent." };
}

/** Resend an invite to someone who hasn't joined yet. */
export async function resendInvite(labId: string, labName: string, userId: string): Promise<Result> {
  await requireStaff();
  const admin = createAdminClient();
  const { data: m } = await admin.from("lab_members").select("role, accepted_at").eq("lab_id", labId).eq("user_id", userId).maybeSingle();
  if (!m) return { ok: false, error: "That person isn't in this lab." };
  if (m.accepted_at) return { ok: false, error: "They've already joined." };
  const { data: u } = await admin.auth.admin.getUserById(userId);
  if (!u.user?.email) return { ok: false, error: "Their email wasn't found." };
  return inviteMember(labId, labName, u.user.email, m.role as InviteRole);
}

export async function updateLab(labId: string, patch: { status?: string; plan?: string; case_limit?: string; trial_ends_at?: string }): Promise<Result> {
  const { supabase } = await requireStaff();
  if (patch.case_limit !== undefined && patch.case_limit !== "" && !/^\d+$/.test(patch.case_limit)) return { ok: false, error: "The case limit must be a whole number." };
  const { error } = await supabase.rpc("internal_update_lab", { p_lab_id: labId, p: patch });
  if (error) return fail(error, "The lab couldn't be updated.");
  revalidatePath(`/internal/labs/${labId}`);
  revalidatePath("/internal");
  return { ok: true };
}

export async function setMemberActive(labId: string, userId: string, active: boolean): Promise<Result> {
  const { supabase } = await requireStaff();
  const { error } = await supabase.rpc("internal_set_member_active", { p_lab_id: labId, p_user_id: userId, p_active: active });
  if (error) return fail(error, "The member couldn't be changed.");
  revalidatePath(`/internal/labs/${labId}`);
  return { ok: true };
}

export async function setDemoStatus(id: string, status: string): Promise<Result> {
  const { supabase } = await requireStaff();
  const { error } = await supabase.rpc("internal_set_demo_status", { p_id: id, p_status: status });
  if (error) return fail(error, "The status couldn't be changed.");
  revalidatePath("/internal/demo-requests");
  return { ok: true };
}
