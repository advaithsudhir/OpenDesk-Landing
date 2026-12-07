// The new lab wizard's input: checked here (browser and server), then
// created by internal_create_lab in one transaction; people are invited
// afterwards (Supabase Auth). Pure.

import { normaliseBiopsyNo, testPattern } from "./patterns";
import { isEmail, normaliseEmail, INVITE_ROLES, type InviteRole } from "../app/inviteRules";

const SECTION_KEYS = ["clinical_details", "nature_of_specimen", "macroscopy", "microscopy", "diagnosis"];

export type WizardTemplate = { name: string; section_key: string; trigger_phrases: string[]; body: string };

export type WizardInput = {
  name: string;
  city: string;
  report_header: string;
  report_email: string;
  biopsy_pattern: string;
  /** Extra heading words per section, comma-separated. */
  heading_words: Record<string, string>;
  glossary: string[];
  templates: WizardTemplate[];
  /** Comma- or line-separated. */
  test_biopsy_numbers: string;
  status: "trial" | "active";
  plan: string;
  case_limit: string;
  trial_ends_at: string;
  invites: { email: string; role: string }[];
  demo_request_id?: string | null;
};

export type WizardPayload = {
  name: string;
  city: string;
  report_header: string;
  report_email: string;
  biopsy_pattern: string;
  heading_words: Record<string, string[]>;
  glossary: string[];
  templates: WizardTemplate[];
  test_biopsy_numbers: string[];
  status: "trial" | "active";
  plan: string;
  case_limit: number | null;
  trial_ends_at: string | null;
  demo_request_id: string | null;
};

export type WizardResult =
  | { ok: true; payload: WizardPayload; invites: { email: string; role: InviteRole }[] }
  | { ok: false; errors: Record<string, string> };

const words = (s: string) => [...new Set(s.split(",").map((w) => w.trim().toLowerCase().replace(/\s+/g, " ")).filter((w) => w && w.length <= 40))].slice(0, 20);

export function checkWizard(input: WizardInput): WizardResult {
  const errors: Record<string, string> = {};
  const name = input.name.trim();
  if (!name) errors.name = "Enter the lab's name.";
  else if (name.length > 120) errors.name = "That name is too long.";
  if (!input.city.trim()) errors.city = "Enter the city.";
  const reportEmail = normaliseEmail(input.report_email);
  if (!isEmail(reportEmail)) errors.report_email = "Enter the email address reports are sent to.";
  const pattern = input.biopsy_pattern.trim();
  if (pattern && !testPattern(pattern, []).valid) errors.biopsy_pattern = "This pattern isn't valid. Use the suggestion, or leave it empty.";

  const templates = input.templates
    .map((t) => ({ name: t.name.trim(), section_key: t.section_key, trigger_phrases: t.trigger_phrases.map((p) => p.trim()).filter(Boolean), body: t.body.trim() }))
    .filter((t) => t.name || t.body);
  if (templates.some((t) => !t.name || !t.body || !SECTION_KEYS.includes(t.section_key))) errors.templates = "Every template needs a name, a section and text.";
  if (new Set(templates.map((t) => t.name.toLowerCase())).size !== templates.length) errors.templates = "Two templates have the same name.";

  const status = input.status === "active" ? "active" : "trial";
  const limit = input.case_limit.trim();
  if (limit && !/^\d+$/.test(limit)) errors.case_limit = "The case limit must be a whole number.";
  const trial = input.trial_ends_at.trim();
  if (trial && !/^\d{4}-\d{2}-\d{2}$/.test(trial)) errors.trial_ends_at = "Use a date.";
  if (status === "trial" && !trial) errors.trial_ends_at = "A trial needs an end date.";

  const invites: { email: string; role: InviteRole }[] = [];
  const seen = new Set<string>();
  for (const [i, inv] of input.invites.entries()) {
    const email = normaliseEmail(inv.email);
    if (!email) continue;
    if (!isEmail(email)) errors[`invite_${i}`] = `“${inv.email}” isn't an email address.`;
    else if (!INVITE_ROLES.includes(inv.role as InviteRole)) errors[`invite_${i}`] = "Choose a role.";
    else if (seen.has(email)) errors[`invite_${i}`] = `${email} is listed twice.`;
    else invites.push({ email, role: inv.role as InviteRole });
    seen.add(email);
  }
  if (!invites.some((i) => i.role === "admin")) errors.invites = "Invite at least one admin, so the lab can manage its own settings and members.";

  if (Object.keys(errors).length) return { ok: false, errors };
  return {
    ok: true,
    invites,
    payload: {
      name,
      city: input.city.trim(),
      report_header: input.report_header.trim(),
      report_email: reportEmail,
      biopsy_pattern: pattern,
      heading_words: Object.fromEntries(Object.entries(input.heading_words).map(([k, v]) => [k, words(v)]).filter(([k, v]) => SECTION_KEYS.includes(k as string) && (v as string[]).length)),
      glossary: [...new Set(input.glossary.map((g) => g.trim()).filter(Boolean))],
      templates,
      test_biopsy_numbers: [...new Set(input.test_biopsy_numbers.split(/[,\n]/).map(normaliseBiopsyNo).filter(Boolean))],
      status,
      plan: input.plan.trim(),
      case_limit: limit ? Number(limit) : null,
      trial_ends_at: trial || null,
      demo_request_id: input.demo_request_id || null,
    },
  };
}
