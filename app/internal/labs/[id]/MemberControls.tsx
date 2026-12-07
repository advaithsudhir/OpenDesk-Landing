"use client";

import { useState } from "react";
import type { InviteRole } from "@/lib/app/inviteRules";
import site from "../../../site/site.module.css";
import { inviteMember, resendInvite, setMemberActive } from "../../actions";
import styles from "../../internal.module.css";
import { when } from "../../ui";

type Member = {
  user_id: string;
  full_name: string | null;
  role: string;
  email: string | null;
  invited_at: string | null;
  accepted_at: string | null;
  first_login_at: string | null;
  last_sign_in_at: string | null;
  deactivated_at: string | null;
};

export default function MemberControls({ labId, labName, members }: { labId: string; labName: string; members: Member[] }) {
  const [busy, setBusy] = useState<string | null>(null);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [email, setEmail] = useState("");
  const [role, setRole] = useState<InviteRole>("doctor");

  const run = async (key: string, fn: () => Promise<{ ok: boolean; error?: string }>, ok: string) => {
    setBusy(key);
    setMsg(null);
    const r = await fn();
    setBusy(null);
    setMsg(r.ok ? { ok: true, text: ok } : { ok: false, text: ("error" in r && r.error) || "That didn't work." });
  };

  return (
    <>
      <div className={styles.tableWrap}>
        <table className={styles.table}>
          <thead>
            <tr>
              <th>Name</th>
              <th>Email</th>
              <th>Role</th>
              <th>Invited</th>
              <th>Joined</th>
              <th>Last sign-in</th>
              <th />
            </tr>
          </thead>
          <tbody>
            {members.map((m) => {
              const pending = !!m.invited_at && !m.accepted_at;
              return (
                <tr key={m.user_id}>
                  <td>
                    {m.full_name ?? "—"}
                    {m.deactivated_at && <span className={`${styles.badge} ${styles.badgeOff}`} style={{ marginLeft: 6 }}>deactivated</span>}
                  </td>
                  <td>{m.email ?? "—"}</td>
                  <td>{m.role}</td>
                  <td>{when(m.invited_at)}</td>
                  <td>{pending ? <span className={styles.badgeWarn + " " + styles.badge}>not yet</span> : when(m.accepted_at)}</td>
                  <td>{when(m.last_sign_in_at)}</td>
                  <td>
                    <div className={styles.row}>
                      {pending && !m.deactivated_at && (
                        <button type="button" className={site.linkButton} disabled={!!busy} onClick={() => run(`resend-${m.user_id}`, () => resendInvite(labId, labName, m.user_id), `Invite sent again to ${m.email}.`)}>
                          {busy === `resend-${m.user_id}` ? "Sending…" : "Resend invite"}
                        </button>
                      )}
                      {m.deactivated_at ? (
                        <button type="button" className={site.linkButton} disabled={!!busy} onClick={() => run(`on-${m.user_id}`, () => setMemberActive(labId, m.user_id, true), "Reactivated.")}>
                          Reactivate
                        </button>
                      ) : (
                        <button
                          type="button"
                          className={site.linkButton}
                          disabled={!!busy}
                          onClick={() => {
                            if (window.confirm(`Deactivate ${m.full_name ?? m.email}? They will no longer see anything in ${labName}.`)) {
                              void run(`off-${m.user_id}`, () => setMemberActive(labId, m.user_id, false), "Deactivated.");
                            }
                          }}
                        >
                          Deactivate
                        </button>
                      )}
                    </div>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      <form
        className={styles.row}
        style={{ marginTop: 12 }}
        onSubmit={(e) => {
          e.preventDefault();
          void run("invite", () => inviteMember(labId, labName, email, role), `Invite sent to ${email}.`).then(() => setEmail(""));
        }}
      >
        <input aria-label="Email to invite" className={site.input} type="email" required placeholder="name@lab.com" style={{ flex: 1, minWidth: 220 }} value={email} onChange={(e) => setEmail(e.target.value)} />
        <select aria-label="Role" className={site.input} style={{ width: 130 }} value={role} onChange={(e) => setRole(e.target.value as InviteRole)}>
          <option value="admin">Admin</option>
          <option value="doctor">Doctor</option>
          <option value="staff">Staff</option>
        </select>
        <button type="submit" className={site.btnOutline} disabled={!!busy}>
          {busy === "invite" ? "Sending…" : "Invite"}
        </button>
      </form>
      {msg && (
        <p className={msg.ok ? styles.ok : styles.bad} role={msg.ok ? "status" : "alert"}>
          {msg.text}
        </p>
      )}
    </>
  );
}
