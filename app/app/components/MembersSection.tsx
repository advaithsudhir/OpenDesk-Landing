"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { ApiError, sendJson } from "@/lib/app/api";
import { formatWhen } from "@/lib/app/format";
import styles from "../ui.module.css";

const ROLE_LABELS: Record<string, string> = { admin: "Admin", doctor: "Doctor", staff: "Staff" };

export type MemberRow = { id: string; name: string; role: string; isYou: boolean; pending: boolean; invitedAt: string | null };

/** The lab's members; admins can invite people and resend pending invites. */
export default function MembersSection({ members, isAdmin }: { members: MemberRow[]; isAdmin: boolean }) {
  const router = useRouter();
  const [email, setEmail] = useState("");
  const [role, setRole] = useState("doctor");
  const [busy, setBusy] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const call = async (key: string, body: Record<string, string>, done: (r: { email: string; existing_account: boolean }) => string) => {
    setBusy(key);
    setError(null);
    setNotice(null);
    try {
      const r = await sendJson<{ email: string; existing_account: boolean }>("/api/lab/invite", "POST", body);
      setNotice(done(r));
      router.refresh();
      return true;
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Couldn't reach the server. Check your connection.");
      return false;
    } finally {
      setBusy(null);
    }
  };

  return (
    <>
      <h2 className={styles.groupLabel}>Members</h2>
      <div className={styles.group}>
        {members.map((m) => (
          <div key={m.id} className={styles.row}>
            <span className={styles.rowMain}>
              {m.name}
              {m.isYou && <span className={styles.muted}> (you)</span>}
              {m.pending && (
                <span className={styles.rowSub} style={{ display: "block" }}>
                  Invited{m.invitedAt ? ` ${formatWhen(m.invitedAt)}` : ""}, not joined yet
                </span>
              )}
            </span>
            {isAdmin && m.pending && (
              <button
                type="button"
                className={styles.textButton}
                style={{ fontSize: 15 }}
                disabled={busy === m.id}
                onClick={() => call(m.id, { user_id: m.id }, (r) => `Invite sent again to ${r.email}.`)}
              >
                {busy === m.id ? "Sending…" : "Resend"}
              </button>
            )}
            <span className={styles.rowTime}>{ROLE_LABELS[m.role] ?? m.role}</span>
          </div>
        ))}
      </div>

      {isAdmin && (
        <form
          onSubmit={async (e) => {
            e.preventDefault();
            const ok = await call("invite", { email, role }, (r) =>
              r.existing_account ? `${r.email} already has an OpenDesk account: they've been added and sent a sign-in link.` : `Invite sent to ${r.email}.`
            );
            if (ok) setEmail("");
          }}
        >
          <div className={styles.group} style={{ marginTop: 12 }}>
            <div className={styles.fieldBlock}>
              <label htmlFor="invite-email" className={styles.fieldBlockLabel}>
                Invite someone
              </label>
              <input
                id="invite-email"
                className={styles.fieldBlockInput}
                type="email"
                placeholder="name@lab.com"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                required
                autoCapitalize="off"
              />
            </div>
            <div className={styles.fieldBlock}>
              <label htmlFor="invite-role" className={styles.fieldBlockLabel}>
                Role
              </label>
              <select id="invite-role" className={styles.select} value={role} onChange={(e) => setRole(e.target.value)}>
                <option value="doctor">Doctor: dictates, reviews, approves and sends</option>
                <option value="staff">Staff: dictates and edits, can&apos;t approve</option>
                <option value="admin">Admin: everything, plus settings and members</option>
              </select>
            </div>
          </div>
          <button type="submit" className={`${styles.button} ${styles.buttonBlock}`} style={{ marginTop: 12 }} disabled={busy === "invite"}>
            {busy === "invite" ? "Sending invite…" : "Send invite"}
          </button>
        </form>
      )}
      <div aria-live="polite">
        {notice && <p className={styles.notice}>{notice}</p>}
        {error && (
          <p className={styles.error} role="alert">
            {error}
          </p>
        )}
      </div>
      {isAdmin && <p className={styles.groupFooter}>The invite link works once. If it expires, tap Resend.</p>}
    </>
  );
}
