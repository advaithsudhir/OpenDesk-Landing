// POST /api/lab/invite   { email, role }      invite someone to your lab
// POST /api/lab/invite   { user_id }          resend a pending invite
// Lab admins only. See lib/app/invites.ts.

import { NextResponse } from "next/server";
import { getAppContext } from "@/lib/app/context";
import { inviteToLab, resendInviteMailer, type InviteRole } from "@/lib/app/invites";
import { errorResponse, HttpError, requireUser } from "@/lib/pipeline/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { currentSiteUrl } from "@/lib/supabase/siteUrl";

export const runtime = "nodejs";

export async function POST(request: Request) {
  try {
    await requireUser();
    const { user, lab, role, fullName } = await getAppContext();
    if (!lab || role !== "admin") throw new HttpError(403, "Only a lab admin can invite people.");
    const body = (await request.json().catch(() => ({}))) as { email?: unknown; role?: unknown; user_id?: unknown };
    const admin = createAdminClient();

    let email = typeof body.email === "string" ? body.email : "";
    let inviteRole = (typeof body.role === "string" ? body.role : "doctor") as InviteRole;
    if (typeof body.user_id === "string") {
      // Resend: the member must be in this lab and not have accepted yet.
      const { data: m } = await admin.from("lab_members").select("role, accepted_at").eq("lab_id", lab.id).eq("user_id", body.user_id).maybeSingle();
      if (!m) throw new HttpError(404, "That person isn't in your lab.");
      if (m.accepted_at) throw new HttpError(409, "They've already joined.");
      const { data: u } = await admin.auth.admin.getUserById(body.user_id);
      if (!u.user?.email) throw new HttpError(404, "That person's email wasn't found.");
      email = u.user.email;
      inviteRole = m.role as InviteRole;
    }

    const result = await inviteToLab({
      admin,
      mailer: await resendInviteMailer(),
      site: await currentSiteUrl(),
      labId: lab.id,
      labName: lab.name,
      email,
      role: inviteRole,
      invitedBy: user.id,
      invitedByName: fullName,
    });
    if (!result.ok) throw new HttpError(400, result.error);
    return NextResponse.json({ ok: true, email: result.email, existing_account: result.existingAccount });
  } catch (err) {
    return errorResponse(err);
  }
}
