import { canEditContent, getAppContext } from "@/lib/app/context";
import { createAdminClient } from "@/lib/supabase/admin";
import NoLab from "../components/NoLab";
import SettingsScreen from "../components/SettingsScreen";
import TabBar from "../components/TabBar";

export const metadata = { title: "Settings — OpenDesk" };

export default async function SettingsPage() {
  const { supabase, user, lab, role } = await getAppContext();
  if (!lab) return <NoLab />;

  // Words added automatically (and not removed since), with the date.
  const { data: learnedRows } = await supabase.from("glossary_learning").select("*").eq("lab_id", lab.id).is("removed_at", null);
  const learned = Object.fromEntries((learnedRows ?? []).map((r) => [r.term_key as string, r.added_at as string]));

  // "*": works before and after the onboarding migration (invites, deactivation).
  const { data: memberRows } = await supabase.from("lab_members").select("*").eq("lab_id", lab.id).order("full_name");
  const members = (memberRows ?? []).filter((m) => !m.deactivated_at);

  // Admins see who hasn't accepted their invite yet, by email (service role: auth emails).
  const pendingEmails: Record<string, string> = {};
  if (role === "admin") {
    const pending = members.filter((m) => m.invited_at && !m.accepted_at);
    if (pending.length) {
      const admin = createAdminClient();
      await Promise.all(
        pending.map(async (m) => {
          const { data } = await admin.auth.admin.getUserById(m.user_id);
          if (data.user?.email) pendingEmails[m.user_id] = data.user.email;
        })
      );
    }
  }

  // Support access (admins): the current grant and recent views (after migration 20261213).
  let supportUntil: string | null = null;
  let supportViews: { viewed_at: string; action: string }[] = [];
  if (role === "admin") {
    const [grants, views] = await Promise.all([
      supabase
        .from("support_access_grants")
        .select("expires_at")
        .eq("lab_id", lab.id)
        .is("revoked_at", null)
        .gt("expires_at", new Date().toISOString())
        .order("expires_at", { ascending: false })
        .limit(1),
      supabase.from("support_access_log").select("viewed_at, action").eq("lab_id", lab.id).order("viewed_at", { ascending: false }).limit(10),
    ]);
    supportUntil = (grants.data?.[0]?.expires_at as string | undefined) ?? null;
    supportViews = (views.data ?? []) as typeof supportViews;
  }

  return (
    <>
      <SettingsScreen
        support={role === "admin" ? { until: supportUntil, views: supportViews } : null}
        lab={{
          name: lab.name,
          report_email: lab.report_email,
          match_decimals: lab.match_decimals,
          glossary: [...lab.glossary].sort((a, b) => a.localeCompare(b)),
          heading_words: lab.heading_words,
          test_biopsy_numbers: lab.test_biopsy_numbers,
        }}
        members={members.map((m) => {
          const pending = !!m.invited_at && !m.accepted_at;
          return {
            id: m.user_id,
            name: m.full_name || pendingEmails[m.user_id] || (m.user_id === user.id ? user.email ?? "You" : "Unnamed member"),
            role: m.role,
            isYou: m.user_id === user.id,
            pending,
            invitedAt: (m.invited_at as string | null) ?? null,
          };
        })}
        isAdmin={role === "admin"}
        canEditGlossary={canEditContent(role)}
        email={user.email ?? null}
        learned={learned}
      />
      <TabBar active="settings" />
    </>
  );
}
