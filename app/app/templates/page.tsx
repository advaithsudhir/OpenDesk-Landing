import { canEditContent, getAppContext } from "@/lib/app/context";
import NoLab from "../components/NoLab";
import TabBar from "../components/TabBar";
import TemplatesScreen, { type TemplateRow } from "../components/TemplatesScreen";

export const metadata = { title: "Templates — OpenDesk" };

export default async function TemplatesPage() {
  const { supabase, lab, role } = await getAppContext();
  if (!lab) return <NoLab />;

  const { data, error } = await supabase
    .from("section_templates")
    .select("id, name, trigger_phrases, section_key, body")
    .eq("lab_id", lab.id)
    .order("name");
  if (error) console.error("Templates: reading templates failed", { code: error.code });

  return (
    <>
      <TemplatesScreen
        templates={(data ?? []) as TemplateRow[]}
        labName={lab.name}
        canEdit={canEditContent(role)}
        loadFailed={!!error}
      />
      <TabBar active="templates" />
    </>
  );
}
