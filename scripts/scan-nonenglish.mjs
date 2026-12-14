// Read-only: find case sections with non-English script (speech-to-text
// slipping into another language). Reports lab, biopsy number and section
// only — never the text. Changes nothing.
//
//   npm run scan:non-english              all labs
//   npm run scan:non-english -- "DAD Lab" one lab
import { createClient } from "@supabase/supabase-js";
import { findNonLatin } from "../reportChecks.ts";

const want = (process.argv.slice(2).join(" ")).trim().toLowerCase();
const admin = createClient(process.env.NEXT_PUBLIC_SUPABASE_URL, process.env.SUPABASE_SERVICE_ROLE_KEY, { auth: { persistSession: false } });

const { data: labs } = await admin.from("labs").select("id, name");
const labName = Object.fromEntries(labs.map((l) => [l.id, l.name]));
const { data: cases } = await admin.from("cases").select("id, biopsy_no, lab_id, is_test");
const byId = Object.fromEntries(cases.map((c) => [c.id, c]));
const { data: secs } = await admin.from("case_sections").select("case_id, section_key, text");

const byCase = {};
for (const s of secs ?? []) {
  const c = byId[s.case_id];
  if (!c || c.is_test || !s.text) continue;
  if (want && !labName[c.lab_id]?.toLowerCase().includes(want)) continue;
  if (findNonLatin(s.text).length) (byCase[`${labName[c.lab_id]} · ${c.biopsy_no}`] ??= []).push(s.section_key);
}
const keys = Object.keys(byCase);
console.log(`Cases with non-English script: ${keys.length}`);
for (const k of keys) console.log(`  ${k}: ${byCase[k].join(", ")}`);
if (!keys.length) console.log("  none");
