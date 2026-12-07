// Inviting people to a lab (server only).
//
// Uses Supabase invites (auth.admin.generateLink) but sends the email
// ourselves through Resend, so it is branded and the link opens
// /accept-invite with a "Continue" button. Opening the link alone (email
// scanners do) doesn't use up the one-time invite: only the button does.
//
//   new address      → an invite link (Supabase creates the user)
//   existing account → a sign-in link (they may belong to another lab)
//
// The membership row is written with the service role: invited_at and
// invited_by feed the onboarding checklist.

import type { SupabaseClient } from "@supabase/supabase-js";

export type InviteRole = "doctor" | "admin" | "staff";
export const INVITE_ROLES: InviteRole[] = ["doctor", "admin", "staff"];

export type InviteMail = { to: string; subject: string; html: string; text: string };
export type InviteMailer = (mail: InviteMail) => Promise<{ ok: true } | { ok: false; error: string }>;

export type InviteResult =
  | { ok: true; email: string; userId: string; existingAccount: boolean }
  | { ok: false; email: string; error: string };

export const normaliseEmail = (e: string) => e.trim().toLowerCase();
export const isEmail = (e: string) => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(e);

const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

/** The link in the email: /accept-invite with the one-time token, used only when "Continue" is pressed. */
export function inviteLink(site: string, tokenHash: string, type: "invite" | "magiclink", labName: string): string {
  const u = new URL("/accept-invite", site);
  u.searchParams.set("th", tokenHash);
  u.searchParams.set("t", type);
  u.searchParams.set("lab", labName);
  return u.toString();
}

export function inviteEmail(opts: { to: string; labName: string; link: string; role: InviteRole; invitedByName?: string | null }): InviteMail {
  const roleWord = opts.role === "admin" ? "an admin" : opts.role === "doctor" ? "a doctor" : "a staff member";
  const who = opts.invitedByName ? `${opts.invitedByName} has invited you` : "You've been invited";
  const subject = `Join ${opts.labName} on OpenDesk`;
  const text = [
    `${who} to join ${opts.labName} on OpenDesk as ${roleWord}.`,
    "",
    "OpenDesk is voice reporting for histopathology: dictate grossing and microscopy, review, approve and send.",
    "",
    `Accept the invitation: ${opts.link}`,
    "",
    "The link works once and expires. If it has expired, ask your lab admin to resend it.",
  ].join("\n");
  const html = `<!DOCTYPE html><html><body style="margin:0;padding:24px;background:#faf8f4;font-family:Arial,Helvetica,sans-serif;color:#1b2638;">
<div style="max-width:520px;margin:0 auto;background:#ffffff;border:1px solid #e4dfd5;border-radius:12px;padding:28px;">
<p style="margin:0 0 18px;font-size:18px;font-weight:bold;color:#0e1b33;">OpenDesk</p>
<p style="margin:0 0 12px;font-size:16px;">${esc(who)} to join <strong>${esc(opts.labName)}</strong> as ${roleWord}.</p>
<p style="margin:0 0 22px;font-size:15px;color:#535e6e;">OpenDesk is voice reporting for histopathology: dictate grossing and microscopy, review, approve and send.</p>
<p style="margin:0 0 22px;"><a href="${esc(opts.link)}" style="display:inline-block;background:#1f4e8c;color:#ffffff;text-decoration:none;font-weight:bold;padding:12px 20px;border-radius:8px;">Accept the invitation</a></p>
<p style="margin:0;font-size:13px;color:#535e6e;">The link works once and expires. If it has expired, ask your lab admin to resend it.</p>
</div></body></html>`;
  return { to: opts.to, subject, html, text };
}

/**
 * Invites (or re-invites) one person to a lab. `admin` must be the
 * service-role client; the caller has already checked that the requester
 * may invite to this lab.
 */
export async function inviteToLab(opts: {
  admin: SupabaseClient;
  mailer: InviteMailer;
  site: string;
  labId: string;
  labName: string;
  email: string;
  role: InviteRole;
  invitedBy: string;
  invitedByName?: string | null;
}): Promise<InviteResult> {
  const email = normaliseEmail(opts.email);
  if (!isEmail(email)) return { ok: false, email, error: "That doesn't look like an email address." };
  if (!INVITE_ROLES.includes(opts.role)) return { ok: false, email, error: "Choose doctor, admin or staff." };

  const redirectTo = new URL("/accept-invite", opts.site).toString();
  let type: "invite" | "magiclink" = "invite";
  let res = await opts.admin.auth.admin.generateLink({ type: "invite", email, options: { redirectTo } });
  if (res.error) {
    // Already has an account (another lab, or invited before): a sign-in link instead.
    const exists = res.error.status === 422 || /already|exists|registered/i.test(res.error.message);
    if (!exists) return { ok: false, email, error: "Supabase couldn't create the invite." };
    type = "magiclink";
    res = await opts.admin.auth.admin.generateLink({ type: "magiclink", email, options: { redirectTo } });
    if (res.error) return { ok: false, email, error: "Supabase couldn't create a sign-in link." };
  }
  const userId = res.data.user?.id;
  const tokenHash = res.data.properties?.hashed_token;
  if (!userId || !tokenHash) return { ok: false, email, error: "Supabase didn't return an invite link." };

  // The membership: new, or the invite date refreshed (an accepted member keeps their role).
  const { data: existing } = await opts.admin
    .from("lab_members")
    .select("user_id, accepted_at, deactivated_at")
    .eq("lab_id", opts.labId)
    .eq("user_id", userId)
    .maybeSingle();
  if (existing?.deactivated_at) return { ok: false, email, error: "This person was deactivated in this lab. Reactivate them first." };
  const now = new Date().toISOString();
  const write = existing
    ? opts.admin
        .from("lab_members")
        .update(existing.accepted_at ? { invited_at: now, invited_by: opts.invitedBy } : { invited_at: now, invited_by: opts.invitedBy, role: opts.role })
        .eq("lab_id", opts.labId)
        .eq("user_id", userId)
    : opts.admin.from("lab_members").insert({ lab_id: opts.labId, user_id: userId, role: opts.role, invited_at: now, invited_by: opts.invitedBy });
  const { error: memberError } = await write;
  if (memberError) return { ok: false, email, error: "The membership couldn't be saved." };

  const mail = inviteEmail({ to: email, labName: opts.labName, link: inviteLink(opts.site, tokenHash, type, opts.labName), role: opts.role, invitedByName: opts.invitedByName });
  const sent = await opts.mailer(mail);
  if (!sent.ok) return { ok: false, email, error: `The invite email couldn't be sent (${sent.error}).` };
  return { ok: true, email, userId, existingAccount: type === "magiclink" };
}

/** A mailer that sends through Resend from REPORT_FROM_EMAIL. */
export async function resendInviteMailer(): Promise<InviteMailer> {
  const apiKey = process.env.RESEND_API_KEY?.trim();
  const from = process.env.REPORT_FROM_EMAIL?.trim();
  const { Resend } = await import("resend");
  return async (mail) => {
    if (!apiKey || !from) return { ok: false, error: "email isn't set up on the server" };
    try {
      const { error } = await new Resend(apiKey).emails.send({ from, to: mail.to, subject: mail.subject, html: mail.html, text: mail.text });
      return error ? { ok: false, error: error.message } : { ok: true };
    } catch (err) {
      return { ok: false, error: err instanceof Error ? err.message : "request failed" };
    }
  };
}
