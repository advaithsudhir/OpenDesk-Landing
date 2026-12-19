"use server";

// Settings changes, made with the logged-in user's session. The database
// enforces who may change what (see 20261204000000_settings_guards.sql);
// the role checks here only give a clearer message first.

import { revalidatePath } from "next/cache";
import { canEditContent, getAppContext } from "@/lib/app/context";
import { isSafePreference, type PrefKind } from "@/lib/pipeline/preferences";

export type ActionResult = { error: string | null };

const ok = (): ActionResult => {
  revalidatePath("/app/settings");
  return { error: null };
};

export async function updateReportEmail(email: string): Promise<ActionResult> {
  const { supabase, lab, role } = await getAppContext();
  if (!lab) return { error: "You're not part of a lab." };
  if (role !== "admin") return { error: "Only a lab admin can change the report email." };
  const value = email.trim();
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value)) return { error: "That doesn't look like an email address." };
  const { error } = await supabase.from("labs").update({ report_email: value }).eq("id", lab.id);
  return error ? { error: "The report email couldn't be saved." } : ok();
}

export async function setMatchDecimals(on: boolean): Promise<ActionResult> {
  const { supabase, lab, role } = await getAppContext();
  if (!lab) return { error: "You're not part of a lab." };
  if (role !== "admin") return { error: "Only a lab admin can change the number style." };
  const { error } = await supabase.from("labs").update({ match_decimals: on }).eq("id", lab.id);
  return error ? { error: "The number style couldn't be saved." } : ok();
}

/** Saves the lab's test biopsy numbers (comma- or line-separated). Doctors and admins. */
export async function setTestBiopsyNumbers(text: string): Promise<ActionResult> {
  const { supabase, lab, role } = await getAppContext();
  if (!lab) return { error: "You're not part of a lab." };
  if (!canEditContent(role)) return { error: "Only doctors and admins can change the test biopsy numbers." };
  const list = [
    ...new Set(
      text
        .split(/[,\n]/)
        .map((n) => n.trim().toUpperCase().replace(/\s+/g, ""))
        .filter((n) => n && n.length <= 40)
    ),
  ].slice(0, 200);
  const { error } = await supabase.from("labs").update({ test_biopsy_numbers: list }).eq("id", lab.id);
  if (error && (error.code === "PGRST204" || error.code === "42703")) {
    return { error: "Test cases aren't set up yet: run migration 20261210000000_test_cases.sql." };
  }
  return error ? { error: "The test biopsy numbers couldn't be saved." } : ok();
}

const SECTION_KEYS = ["clinical_details", "nature_of_specimen", "macroscopy", "microscopy", "diagnosis"] as const;

/** Saves the lab's own heading words. `words`: comma-separated text per section. Admin only. */
export async function setHeadingWords(words: Record<string, string>): Promise<ActionResult> {
  const { supabase, lab, role } = await getAppContext();
  if (!lab) return { error: "You're not part of a lab." };
  if (role !== "admin") return { error: "Only a lab admin can change the heading words." };
  const value: Record<string, string[]> = {};
  for (const key of SECTION_KEYS) {
    const list = [
      ...new Set(
        (words[key] ?? "")
          .split(",")
          .map((w) => w.trim().toLowerCase().replace(/\s+/g, " "))
          .filter((w) => w && w.length <= 40)
      ),
    ].slice(0, 20);
    if (list.length) value[key] = list;
  }
  const { error } = await supabase.from("labs").update({ heading_words: value }).eq("id", lab.id);
  return error ? { error: "The heading words couldn't be saved." } : ok();
}

async function changeGlossary(change: (terms: string[]) => string[]): Promise<ActionResult> {
  const { supabase, lab, role } = await getAppContext();
  if (!lab) return { error: "You're not part of a lab." };
  if (!canEditContent(role)) return { error: "Only doctors and admins can change the glossary." };
  // Read the current list fresh, so a change made meanwhile isn't lost.
  const { data, error: readError } = await supabase.from("labs").select("glossary").eq("id", lab.id).single();
  if (readError) return { error: "The glossary couldn't be read." };
  const { error } = await supabase
    .from("labs")
    .update({ glossary: change((data.glossary as string[] | null) ?? []) })
    .eq("id", lab.id);
  return error ? { error: "The glossary couldn't be saved." } : ok();
}

export async function addGlossaryTerm(term: string): Promise<ActionResult> {
  const value = term.trim().replace(/\s+/g, " ");
  if (!value) return { error: "Type a word or phrase first." };
  if (value.length > 100) return { error: "That's too long for a glossary term." };
  return changeGlossary((terms) =>
    terms.some((t) => t.toLowerCase() === value.toLowerCase()) ? terms : [...terms, value]
  );
}

export async function removeGlossaryTerm(term: string): Promise<ActionResult> {
  const result = await changeGlossary((terms) => terms.filter((t) => t !== term));
  if (result.error) return result;
  // If it was added automatically, remember the removal so it's never re-added.
  const { supabase, lab } = await getAppContext();
  if (lab) {
    const { error } = await supabase
      .from("glossary_learning")
      .update({ removed_at: new Date().toISOString() })
      .eq("lab_id", lab.id)
      .eq("term_key", term.trim().toLowerCase())
      .is("removed_at", null);
    if (error) console.error("glossary learning: marking removal failed", { code: error.code });
  }
  return result;
}

// --- Learned preferences (approvable lab rules) ---------------------------

/**
 * Approves, turns off or declines a learned preference. `auto` is clamped
 * to what's safe here as well as in the pipeline: a rule that touches a
 * number, negation, side, critical word or diagnosis is only ever a
 * suggestion, never automatic. Doctors and admins only (the RPC re-checks).
 */
export async function setLearnedPref(input: {
  from: string;
  to: string;
  kind: PrefKind;
  status: "approved" | "off" | "declined";
}): Promise<ActionResult> {
  const { supabase, lab, role } = await getAppContext();
  if (!lab) return { error: "You're not part of a lab." };
  if (!canEditContent(role)) return { error: "Only doctors and admins can change learned preferences." };
  const from = input.from.trim();
  const to = input.to.trim();
  if (!from || !to) return { error: "A preference needs both the old and the new wording." };
  // Approved rules may be automatic only when safe; off/declined are never automatic.
  const auto = input.status === "approved" && isSafePreference(from, to);
  const { error } = await supabase.rpc("set_learned_pref", {
    p_lab_id: lab.id,
    p_report_type: "histopathology",
    p_from: from,
    p_to: to,
    p_kind: input.kind,
    p_auto: auto,
    p_status: input.status,
  });
  if (error && (error.code === "PGRST202" || error.code === "42883")) {
    return { error: "Learned preferences aren't set up yet: run migration 20261216000000_learned_preferences.sql." };
  }
  return error ? { error: "That couldn't be saved." } : ok();
}

/** Removes a learned preference entirely. Doctors and admins only. */
export async function deleteLearnedPref(id: string): Promise<ActionResult> {
  const { supabase, lab, role } = await getAppContext();
  if (!lab) return { error: "You're not part of a lab." };
  if (!canEditContent(role)) return { error: "Only doctors and admins can change learned preferences." };
  const { error } = await supabase.rpc("delete_learned_pref", { p_id: id });
  return error ? { error: "That couldn't be removed." } : ok();
}

/** Lets OpenDesk support see this lab's cases for 24 hours (lab admins only; the database checks). */
export async function grantSupportAccess(): Promise<ActionResult> {
  const { supabase, lab, role } = await getAppContext();
  if (!lab) return { error: "You're not part of a lab." };
  if (role !== "admin") return { error: "Only a lab admin can allow support access." };
  const { error } = await supabase.rpc("grant_support_access", { p_lab_id: lab.id });
  return error ? { error: "Support access couldn't be turned on." } : ok();
}

export async function revokeSupportAccess(): Promise<ActionResult> {
  const { supabase, lab, role } = await getAppContext();
  if (!lab) return { error: "You're not part of a lab." };
  if (role !== "admin") return { error: "Only a lab admin can end support access." };
  const { error } = await supabase.rpc("revoke_support_access", { p_lab_id: lab.id });
  return error ? { error: "Support access couldn't be ended." } : ok();
}
