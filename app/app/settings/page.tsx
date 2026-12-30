import { canEditContent, getAppContext } from "@/lib/app/context";
import { createAdminClient } from "@/lib/supabase/admin";
import { aggregateEditRules } from "@/lib/pipeline/labLearning";
import { candidatePreferences, starterCandidates, type PrefKind } from "@/lib/pipeline/preferences";
import { REPORT_TYPES } from "@/config/report-types";
import { enabledReportTypes } from "@/lib/app/reportTypes";
import type { WeekStat } from "../components/AccuracyOverTime";
import type { RTInfo, StandardPhraseRow } from "../components/ReportTypesSection";
import NoLab from "../components/NoLab";
import SettingsScreen from "../components/SettingsScreen";

/** How many times an edit must repeat in a lab before it's offered as a rule. */
const PREF_MIN_COUNT = 3;

type StoredPref = { id: string; from_text: string; to_text: string; kind: PrefKind; auto: boolean; status: string; occurrences: number };

export const metadata = { title: "Settings — OpenDesk" };

export default async function SettingsPage() {
  const { supabase, user, lab, role } = await getAppContext();
  if (!lab) return <NoLab />;

  // Words added automatically (and not removed since), with the date.
  const { data: learnedRows } = await supabase.from("glossary_learning").select("*").eq("lab_id", lab.id).is("removed_at", null);
  const learned = Object.fromEntries((learnedRows ?? []).map((r) => [r.term_key as string, r.added_at as string]));

  // Learned preferences: stored rows, plus candidates worked out from edits
  // the lab has made at least PREF_MIN_COUNT times. Both tables may not exist
  // before their migrations — tolerate the error (nothing to show yet).
  const [storedRes, editRes] = await Promise.all([
    supabase
      .from("learned_preferences")
      .select("id, from_text, to_text, kind, auto, status, occurrences")
      .eq("lab_id", lab.id)
      .eq("report_type", "histopathology"),
    supabase.from("lab_edits").select("changes").eq("lab_id", lab.id).eq("report_type", "histopathology").limit(500),
  ]);
  const stored = (storedRes.data ?? []) as StoredPref[];
  const seeded = stored.filter((p) => p.status === "suggested");
  const decided = stored.filter((p) => p.status !== "suggested");
  const rules = aggregateEditRules((editRes.data ?? []).flatMap((r) => (r.changes ?? []) as { from: string; to: string }[]), PREF_MIN_COUNT);
  // Candidates: the lab's seeded "suggested" rows first, then edits we noticed
  // that haven't been stored or decided yet, then common histopathology
  // conventions (built-in, suggestion-only) the lab hasn't decided on.
  const learnedCandidates = candidatePreferences(rules, stored);
  const candidates: { id: string | null; from_text: string; to_text: string; kind: PrefKind; auto: boolean; occurrences: number; starter?: boolean }[] = [
    ...seeded.map((p) => ({ id: p.id, from_text: p.from_text, to_text: p.to_text, kind: p.kind, auto: p.auto, occurrences: p.occurrences })),
    ...learnedCandidates.map((c) => ({
      id: null,
      from_text: c.from_text,
      to_text: c.to_text,
      kind: c.kind,
      auto: c.auto,
      occurrences: c.occurrences ?? 0,
    })),
    ...starterCandidates(stored, learnedCandidates).map((c) => ({
      id: null,
      from_text: c.from_text,
      to_text: c.to_text,
      kind: c.kind,
      auto: c.auto,
      occurrences: 0,
      starter: true,
    })),
  ];
  const approved = stored.filter((p) => p.status === "approved");
  const off = stored.filter((p) => p.status === "off");

  // Accuracy over time (counts only; the function allows members and staff).
  const { data: weekly } = await supabase.rpc("lab_weekly_stats", { p_lab_id: lab.id, p_weeks: 12 });

  // Report types (for visibility, labels and per-type settings) and the lab's
  // standard phrases. The table may not exist before its migration — tolerate it.
  const { data: phraseRows } = await supabase
    .from("lab_standard_phrases")
    .select("id, report_type, section_key, text")
    .eq("lab_id", lab.id)
    .order("created_at");
  const phrases = (phraseRows ?? []) as StandardPhraseRow[];
  // Offer a label override for each type's review sections (the ones shown on
  // the case page), e.g. Diagnosis → Impression.
  // Opt-in types (e.g. cytology in preview) only appear in settings once the
  // lab has switched them on; every other lab never sees them here.
  const enabledTypes = enabledReportTypes(lab.type_settings);
  const rtTypes: RTInfo[] = Object.values(REPORT_TYPES)
    .filter((rt) => !rt.optIn || enabledTypes.has(rt.id))
    .map((rt) => {
    const optional = new Set(rt.optionalSections ?? []);
    return {
      id: rt.id,
      name: rt.name,
      // Only peripheral smear exposes the per-lab sample-number prefix / year
      // form (one shared setting). The cytology types also use the smear number
      // format, but their prefixes stay config-driven for now.
      isSmear: rt.id === "peripheral_smear",
      sections: [...rt.sections]
        .sort((a, b) => a.order - b.order)
        .filter((s) => !optional.has(s.key))
        .map((s) => ({ key: s.key, label: s.label })),
    };
  });
  const smearSettings = (lab.type_settings?.peripheral_smear ?? {}) as Record<string, unknown>;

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
          hidden_report_types: lab.hidden_report_types ?? [],
          section_labels: lab.section_labels ?? {},
          smear_year_digits: smearSettings.year_digits === 4 ? 4 : 2,
          smear_prefix:
            typeof smearSettings.prefix === "string" && smearSettings.prefix
              ? (smearSettings.prefix as string)
              : REPORT_TYPES.peripheral_smear?.numberPrefix ?? "PBF",
          note_on_abnormal: smearSettings.note_default_on_abnormal !== false,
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
        preferences={{
          candidates: candidates.map((c) => ({
            id: c.id,
            from: c.from_text,
            to: c.to_text,
            kind: c.kind,
            auto: c.auto,
            occurrences: c.occurrences ?? 0,
            starter: c.starter ?? false,
          })),
          rules: [...approved, ...off].map((p) => ({
            id: p.id,
            from: p.from_text,
            to: p.to_text,
            kind: p.kind,
            auto: p.auto,
            status: p.status as "approved" | "off",
          })),
        }}
        weeklyStats={(weekly ?? []) as WeekStat[]}
        reportTypes={{ types: rtTypes, phrases }}
      />
    </>
  );
}
