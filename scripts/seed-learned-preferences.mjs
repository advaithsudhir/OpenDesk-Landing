// Seed a lab's "Learned preferences" with a few candidates, from the style
// its review turned up. They are inserted as status 'suggested' only — the
// doctor still approves, declines or ignores each one in Settings. Re-running
// never overwrites a decision the doctor has already made (on conflict: skip).
//
// The rules use the lab's own wording style, not any patient data. Anything
// that touches a number (the Roman-numeral levels) is marked suggestion-only
// (auto = false): it can never be applied automatically, only offered.
//
//   node --import tsx scripts/seed-learned-preferences.mjs "DAD Lab"
//
// (or: npm run seed:preferences -- "DAD Lab")

import { createClient } from "@supabase/supabase-js";
import { isSafePreference, classifyPreference } from "../lib/pipeline/preferences.ts";

const want = process.argv.slice(2).join(" ").trim();
if (!want) {
  console.error('Give the lab name, e.g.  npm run seed:preferences -- "DAD Lab"');
  process.exit(1);
}

const admin = createClient(process.env.NEXT_PUBLIC_SUPABASE_URL, process.env.SUPABASE_SERVICE_ROLE_KEY, {
  auth: { persistSession: false },
});

const { data: labs, error: labErr } = await admin.from("labs").select("id, name");
if (labErr) {
  console.error("Couldn't read labs:", labErr.message);
  process.exit(1);
}
const lab = (labs ?? []).find((l) => l.name?.toLowerCase() === want.toLowerCase());
if (!lab) {
  console.error(`No lab named "${want}".`);
  process.exit(1);
}

// From the review: this lab abbreviates multinodular goitre, and writes neck
// lymph-node levels in Roman numerals. The abbreviation is safe to apply
// automatically; the level rules touch numbers, so they are suggestion-only.
const seeds = [
  { from: "multinodular goitre", to: "MNG" },
  { from: "level 1", to: "level I" },
  { from: "level 2", to: "level II" },
  { from: "level 3", to: "level III" },
  { from: "level 4", to: "level IV" },
  { from: "level 5", to: "level V" },
];

const rows = seeds.map((s) => ({
  lab_id: lab.id,
  report_type: "histopathology",
  from_text: s.from,
  to_text: s.to,
  kind: classifyPreference(s.from, s.to),
  auto: isSafePreference(s.from, s.to),
  status: "suggested",
  occurrences: 3,
}));

// Insert only the ones not already present (any status): never clobber a
// decision the doctor has made.
const { data: existing } = await admin
  .from("learned_preferences")
  .select("from_text, to_text")
  .eq("lab_id", lab.id)
  .eq("report_type", "histopathology");
const have = new Set((existing ?? []).map((e) => `${e.from_text.toLowerCase()}→${e.to_text.toLowerCase()}`));
const fresh = rows.filter((r) => !have.has(`${r.from_text.toLowerCase()}→${r.to_text.toLowerCase()}`));

if (!fresh.length) {
  console.log(`${lab.name}: all ${rows.length} seed preferences already present — nothing to add.`);
  process.exit(0);
}

const { error } = await admin.from("learned_preferences").insert(fresh);
if (error) {
  console.error("Insert failed:", error.message);
  process.exit(1);
}
console.log(`${lab.name}: added ${fresh.length} suggested preference(s):`);
for (const r of fresh) console.log(`  “${r.from_text}” → “${r.to_text}”  (${r.auto ? "can be automatic" : "suggestion only"})`);
