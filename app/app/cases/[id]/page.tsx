import { notFound } from "next/navigation";
import { loadCaseRows } from "@/lib/app/cases";
import { canEditContent, getAppContext } from "@/lib/app/context";
import { getReportType, sectionKeys } from "@/config/report-types";
import type { Suggestion } from "@/lib/pipeline/suggestions";
import CaseView, { type CaseSection, type UnplacedItem } from "../../components/CaseView";
import NoLab from "../../components/NoLab";
import { BACKUP_MARK } from "@/lib/pipeline/stt";

export const metadata = { title: "Case — OpenDesk" };

export default async function CasePage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const { supabase, user, lab, role } = await getAppContext();
  if (!lab) return <NoLab />;

  const [caseRes, sectionsRes, unplacedRes, membersRes, queue, blanksRes, backupRes, sendRes] = await Promise.all([
    supabase
      .from("cases")
      .select("*") // "*": works before and after the report_type migration
      .eq("id", id)
      .maybeSingle(),
    supabase
      .from("case_sections")
      .select("*")
      .eq("case_id", id),
    supabase
      .from("unplaced_text")
      .select("*") // "*" so it works before and after the likely_section migration
      .eq("case_id", id)
      .is("resolution", null)
      .order("created_at"),
    supabase.from("lab_members").select("user_id, full_name").eq("lab_id", lab.id),
    loadCaseRows(supabase, lab.id),
    // Values this lab typed before for template blanks (quick options).
    supabase
      .from("suggestion_feedback")
      .select("heard_text, final_text")
      .eq("lab_id", lab.id)
      .eq("kind", "template_blank")
      .eq("accepted", true)
      .order("created_at", { ascending: false })
      .limit(300),
    // Recordings on this case that the backup speech-to-text transcribed.
    supabase
      .from("ai_usage")
      .select("id", { count: "exact", head: true })
      .eq("case_id", id)
      .eq("step", "transcription")
      .like("model", `%${BACKUP_MARK}`),
    // The latest email of this report ("*": works before and after the sending migration).
    supabase.from("email_log").select("*").eq("case_id", id).order("sent_at", { ascending: false }).limit(1),
  ]);
  const last = sendRes.data?.[0];
  const lastSend = last
    ? { sent_at: last.sent_at as string, sent_by: (last.sent_by as string | null) ?? null, sent_to: last.sent_to as string, corrected: !!last.corrected }
    : null;
  if (!caseRes.data) notFound();

  const reportType = getReportType(caseRes.data.report_type);
  const sections = sectionKeys(reportType).map((key) => sectionsRes.data?.find((s) => s.section_key === key))
    .filter(Boolean)
    .map((s) => ({
      id: s!.id,
      section_key: s!.section_key as string,
      text: s!.text ?? "",
      flags: (s!.ai_flags ?? []) as CaseSection["flags"],
      suggestions: (s!.suggestions ?? []) as Suggestion[],
      issues: (s!.check_issues ?? []) as CaseSection["issues"],
      needs_review: !!s!.needs_review,
      last_edited_by: s!.last_edited_by,
      last_edited_at: s!.last_edited_at,
    }));

  const memberNames = Object.fromEntries(
    (membersRes.data ?? []).map((m) => [m.user_id, m.full_name || (m.user_id === user.id ? "You" : "A lab member")])
  );

  const counts = new Map<string, Map<string, number>>();
  for (const r of blanksRes.error ? [] : blanksRes.data ?? []) {
    if (!r.final_text) continue;
    const m = counts.get(r.heard_text) ?? new Map<string, number>();
    m.set(r.final_text, (m.get(r.final_text) ?? 0) + 1);
    counts.set(r.heard_text, m);
  }
  const blankOptions = Object.fromEntries(
    [...counts].map(([blank, m]) => [blank, [...m].sort((a, b) => b[1] - a[1]).slice(0, 4).map(([v]) => v)])
  );

  return (
    <CaseView
      caseInfo={caseRes.data}
      backupRecordings={backupRes.error ? 0 : backupRes.count ?? 0}
      lastSend={lastSend}
      sections={sections}
      unplaced={(unplacedRes.data ?? []) as UnplacedItem[]}
      memberNames={memberNames}
      canReview={canEditContent(role)}
      currentUserId={user.id}
      queue={queue.cases}
      labName={lab.name}
      blankOptions={blankOptions}
    />
  );
}
