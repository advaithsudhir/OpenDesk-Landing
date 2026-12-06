import { canEditContent, getAppContext } from "@/lib/app/context";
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

  const { data: members } = await supabase
    .from("lab_members")
    .select("user_id, full_name, role")
    .eq("lab_id", lab.id)
    .order("full_name");

  return (
    <>
      <SettingsScreen
        lab={{
          name: lab.name,
          report_email: lab.report_email,
          match_decimals: lab.match_decimals,
          glossary: [...lab.glossary].sort((a, b) => a.localeCompare(b)),
          heading_words: lab.heading_words,
          test_biopsy_numbers: lab.test_biopsy_numbers,
        }}
        members={(members ?? []).map((m) => ({
          id: m.user_id,
          name: m.full_name || (m.user_id === user.id ? user.email ?? "You" : "Unnamed member"),
          role: m.role,
          isYou: m.user_id === user.id,
        }))}
        isAdmin={role === "admin"}
        canEditGlossary={canEditContent(role)}
        email={user.email ?? null}
        learned={learned}
      />
      <TabBar active="settings" />
    </>
  );
}
