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

// --- Report types: visibility, labels, per-type settings, standard phrases ---

/** Which report types are hidden from the sample picker. Admin only. */
export async function setHiddenReportTypes(hidden: string[]): Promise<ActionResult> {
  const { supabase, lab, role } = await getAppContext();
  if (!lab) return { error: "You're not part of a lab." };
  if (role !== "admin") return { error: "Only a lab admin can hide report types." };
  const value = [...new Set(hidden.filter((h) => typeof h === "string" && h))].slice(0, 20);
  const { error } = await supabase.from("labs").update({ hidden_report_types: value }).eq("id", lab.id);
  if (error && (error.code === "PGRST204" || error.code === "42703")) {
    return { error: "Report types aren't set up yet: run migration 20261221000000_peripheral_smear.sql." };
  }
  return error ? { error: "That couldn't be saved." } : ok();
}

/** Sets or clears one per-lab section-label override ("<report_type>.<section_key>"). Doctor/admin. */
export async function setSectionLabel(reportType: string, sectionKey: string, label: string): Promise<ActionResult> {
  const { supabase, lab, role } = await getAppContext();
  if (!lab) return { error: "You're not part of a lab." };
  if (!canEditContent(role)) return { error: "Only doctors and admins can change labels." };
  const { data, error: readError } = await supabase.from("labs").select("section_labels").eq("id", lab.id).single();
  if (readError) return { error: "The labels couldn't be read." };
  const labels = { ...((data.section_labels as Record<string, string> | null) ?? {}) };
  const key = `${reportType}.${sectionKey}`;
  const value = label.trim().slice(0, 60);
  if (value) labels[key] = value;
  else delete labels[key];
  const { error } = await supabase.from("labs").update({ section_labels: labels }).eq("id", lab.id);
  return error ? { error: "The label couldn't be saved." } : ok();
}

/** Merges one key into a report type's settings (labs.type_settings). Admin only. */
async function mergeTypeSetting(reportType: string, patch: Record<string, unknown>): Promise<ActionResult> {
  const { supabase, lab, role } = await getAppContext();
  if (!lab) return { error: "You're not part of a lab." };
  if (role !== "admin") return { error: "Only a lab admin can change these settings." };
  const { data, error: readError } = await supabase.from("labs").select("type_settings").eq("id", lab.id).single();
  if (readError) return { error: "The settings couldn't be read." };
  const all = { ...((data.type_settings as Record<string, Record<string, unknown>> | null) ?? {}) };
  all[reportType] = { ...(all[reportType] ?? {}), ...patch };
  const { error } = await supabase.from("labs").update({ type_settings: all }).eq("id", lab.id);
  return error ? { error: "That couldn't be saved." } : ok();
}

/** The smear sample-number year format: 2 digits ("26") or 4 ("2026"). Admin only. */
export async function setSmearYearDigits(digits: 2 | 4): Promise<ActionResult> {
  return mergeTypeSetting("peripheral_smear", { year_digits: digits === 4 ? 4 : 2 });
}

/** The smear sample-number letter prefix (e.g. "PBF"); a close mishearing is normalised to it. Admin only. */
export async function setSmearPrefix(prefix: string): Promise<ActionResult> {
  const value = prefix.trim().toUpperCase().replace(/[^A-Z]/g, "").slice(0, 6);
  return mergeTypeSetting("peripheral_smear", { prefix: value });
}

/** Whether the Note ("Clinical correlation is advised.") is offered by default on abnormal smears. Admin only. */
export async function setNoteOnAbnormal(on: boolean): Promise<ActionResult> {
  return mergeTypeSetting("peripheral_smear", { note_default_on_abnormal: !!on });
}

/** Adds one lab standard phrase (canonical wording). Doctor/admin; the RPC re-checks. */
export async function addStandardPhrase(reportType: string, sectionKey: string | null, text: string): Promise<ActionResult> {
  const { supabase, lab, role } = await getAppContext();
  if (!lab) return { error: "You're not part of a lab." };
  if (!canEditContent(role)) return { error: "Only doctors and admins can change standard phrases." };
  const value = text.trim();
  if (!value) return { error: "Type the standard wording first." };
  if (value.length > 500) return { error: "That phrase is too long." };
  const { error } = await supabase.rpc("set_standard_phrase", {
    p_lab_id: lab.id,
    p_report_type: reportType,
    p_section_key: sectionKey,
    p_text: value,
  });
  if (error && (error.code === "PGRST202" || error.code === "42883")) {
    return { error: "Standard phrases aren't set up yet: run migration 20261221000000_peripheral_smear.sql." };
  }
  return error ? { error: "That couldn't be saved." } : ok();
}

export async function removeStandardPhrase(id: string): Promise<ActionResult> {
  const { supabase, lab, role } = await getAppContext();
  if (!lab) return { error: "You're not part of a lab." };
  if (!canEditContent(role)) return { error: "Only doctors and admins can change standard phrases." };
  const { error } = await supabase.rpc("delete_standard_phrase", { p_id: id });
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
