import { cache } from "react";
import { redirect } from "next/navigation";
import { createClient } from "@/lib/supabase/server";

export type Role = "doctor" | "staff" | "admin";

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
};

/**
 * The logged-in user, their lab and role, for the /app screens. Uses the
 * user's own session, so every database rule applies. Redirects to /login
 * if logged out. `lab` is null if they aren't in a lab. A user in several
 * labs gets the first by name, as everywhere else in the app.
 */
export const getAppContext = cache(async () => {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) redirect("/login");

  // labs(*) so this keeps working whichever migrations have been run.
  const { data, error } = await supabase
    .from("lab_members")
    .select("role, full_name, labs ( * )")
    .eq("user_id", user.id);
  if (error) console.error("getAppContext: reading lab_members failed", { code: error.code });

  const memberships = (data ?? [])
    .map((m) => ({ role: m.role as Role, fullName: m.full_name as string | null, lab: m.labs as unknown as Lab | null }))
    .filter((m): m is { role: Role; fullName: string | null; lab: Lab } => m.lab !== null)
    .sort((a, b) => a.lab.name.localeCompare(b.lab.name));
  const first = memberships[0] ?? null;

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
        }
      : null,
    role: first?.role ?? null,
  };
});

export const canEditContent = (role: Role | null) => role === "doctor" || role === "admin";
