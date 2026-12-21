import { cache } from "react";
import { redirect } from "next/navigation";
import { createClient } from "@/lib/supabase/server";

export type Role = "doctor" | "staff" | "admin";

export type LabStatus = "trial" | "active" | "paused";

export type Lab = {
  id: string;
  name: string;
  report_email: string;
  biopsy_pattern: string | null;
  match_decimals: boolean;
  glossary: string[];
  /** The lab's own section heading words, e.g. { macroscopy: ["grossing notes"] }. */
  heading_words: Record<string, string[]>;
  /** Biopsy numbers marked as test: their cases are test cases (after migration 20261210). */
  test_biopsy_numbers: string[];
  /** Set by OpenDesk (after migration 20261213). A paused lab can view but not dictate or send. */
  status: LabStatus;
  /** Shown at the top of emailed reports instead of the lab name, when set. */
  report_header: string | null;
  /** Report types hidden from the sample picker (after migration 20261221). */
  hidden_report_types?: string[];
  /** Per-lab section-label overrides, keyed "<report_type>.<section_key>". */
  section_labels?: Record<string, string>;
  /** Per-type lab settings, keyed by report type (e.g. smear year digits). */
  type_settings?: Record<string, Record<string, unknown>>;
};

/**
 * The logged-in user, their lab and role, for the /app screens. Uses the
 * user's own session, so every database rule applies (a deactivated
 * member sees no lab). Redirects to /login if logged out. `lab` is null if
 * they aren't in a lab. A user in several labs gets the first by name, as
 * everywhere else in the app.
 */
export const getAppContext = cache(async () => {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) redirect("/login");

  // "*" so this keeps working whichever migrations have been run.
  const { data, error } = await supabase.from("lab_members").select("*, labs ( * )").eq("user_id", user.id);
  if (error) console.error("getAppContext: reading lab_members failed", { code: error.code });

  const memberships = (data ?? [])
    .filter((m) => !m.deactivated_at)
    .map((m) => ({
      role: m.role as Role,
      fullName: m.full_name as string | null,
      firstLoginAt: (m.first_login_at as string | null | undefined) ?? null,
      lab: m.labs as unknown as Lab | null,
    }))
    .filter((m): m is { role: Role; fullName: string | null; firstLoginAt: string | null; lab: Lab } => m.lab !== null)
    .sort((a, b) => a.lab.name.localeCompare(b.lab.name));
  const first = memberships[0] ?? null;

  // The onboarding checklist's "first login" (once; the column exists after migration 20261212).
  if (first && data?.[0] && "first_login_at" in data[0] && !first.firstLoginAt) {
    await supabase.rpc("mark_first_login");
  }

  return {
    supabase,
    user,
    lab: first
      ? {
          ...first.lab,
          match_decimals: first.lab.match_decimals ?? true,
          glossary: first.lab.glossary ?? [],
          heading_words: first.lab.heading_words ?? {},
          test_biopsy_numbers: first.lab.test_biopsy_numbers ?? [],
          status: (first.lab.status ?? "active") as LabStatus,
          report_header: first.lab.report_header ?? null,
          hidden_report_types: first.lab.hidden_report_types ?? [],
          section_labels: first.lab.section_labels ?? {},
          type_settings: first.lab.type_settings ?? {},
        }
      : null,
    role: first?.role ?? null,
    fullName: first?.fullName ?? null,
  };
});

export const canEditContent = (role: Role | null) => role === "doctor" || role === "admin";

export { PAUSED_MESSAGE } from "./pausedMessage";

/** Whether the signed-in user still has the first-time welcome to see (false before migration 20261212). */
export async function needsWelcome(): Promise<boolean> {
  const { supabase, user } = await getAppContext();
  const { data, error } = await supabase.from("profiles").select("*").eq("id", user.id).maybeSingle();
  if (error || !data || !("welcome_completed_at" in data)) return false;
  return !data.welcome_completed_at;
}
