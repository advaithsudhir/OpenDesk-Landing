import { notFound } from "next/navigation";
import { canEditContent, getAppContext } from "@/lib/app/context";
import { SECTION_ORDER, type SectionKey } from "@/lib/app/format";
import CaseView, { type CaseSection, type UnplacedItem } from "../../components/CaseView";
import NoLab from "../../components/NoLab";

export const metadata = { title: "Case — OpenDesk" };

export default async function CasePage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const { supabase, user, lab, role } = await getAppContext();
  if (!lab) return <NoLab />;

  const [caseRes, sectionsRes, unplacedRes, membersRes] = await Promise.all([
    supabase
      .from("cases")
      .select("id, lab_id, biopsy_no, specimen_label, status, edited_after_sending")
      .eq("id", id)
      .maybeSingle(),
    supabase
      .from("case_sections")
      .select("id, section_key, text, ai_flags, check_issues, needs_review, last_edited_by, last_edited_at")
      .eq("case_id", id),
    supabase
      .from("unplaced_text")
      .select("*") // "*" so it works before and after the likely_section migration
      .eq("case_id", id)
      .is("resolution", null)
      .order("created_at"),
    supabase.from("lab_members").select("user_id, full_name").eq("lab_id", lab.id),
  ]);
  if (!caseRes.data) notFound();

  const sections = SECTION_ORDER.map((key) => sectionsRes.data?.find((s) => s.section_key === key))
    .filter(Boolean)
    .map((s) => ({
      id: s!.id,
      section_key: s!.section_key as SectionKey,
      text: s!.text ?? "",
      flags: (s!.ai_flags ?? []) as CaseSection["flags"],
      issues: (s!.check_issues ?? []) as CaseSection["issues"],
      needs_review: !!s!.needs_review,
      last_edited_by: s!.last_edited_by,
      last_edited_at: s!.last_edited_at,
    }));

  const memberNames = Object.fromEntries(
    (membersRes.data ?? []).map((m) => [m.user_id, m.full_name || (m.user_id === user.id ? "You" : "A lab member")])
  );

  return (
    <CaseView
      caseInfo={caseRes.data}
      sections={sections}
      unplaced={(unplacedRes.data ?? []) as UnplacedItem[]}
      memberNames={memberNames}
      canReview={canEditContent(role)}
      currentUserId={user.id}
    />
  );
}
