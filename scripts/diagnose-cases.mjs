// READ-ONLY diagnosis of specific cases. Service role, SELECT only; it
// changes nothing. Prints, per case: each section's heard text, the
// version history (one entry per dictation/edit), the Cleaner's automatic
// changes, suggestions, check results, and Not placed text.
//
//   node --env-file=.env.local scripts/diagnose-cases.mjs B998/26 B999/26
//
// (Segments, assignments and low-confidence words are not stored by the
// app; re-run the pipeline on the heard text to see them.)

import { createClient } from "@supabase/supabase-js";

const biopsyNos = process.argv.slice(2);
if (!biopsyNos.length) {
  console.error("Give the biopsy numbers to look at, e.g. B998/26 B999/26");
  process.exit(1);
}
const db = createClient(process.env.NEXT_PUBLIC_SUPABASE_URL, process.env.SUPABASE_SERVICE_ROLE_KEY, {
  auth: { autoRefreshToken: false, persistSession: false },
});
const show = (label, v) => console.log(`    ${label}: ${typeof v === "string" ? JSON.stringify(v) : JSON.stringify(v, null, 0)}`);

const { data: cases, error } = await db.from("cases").select("*").in("biopsy_no", biopsyNos).order("created_at");
if (error) throw new Error(error.message);
console.log(`Found ${cases.length} case(s).`);

for (const c of cases) {
  console.log(`\n${"═".repeat(78)}\nCASE ${c.biopsy_no}  status=${c.status}  report_type=${c.report_type ?? "(column missing)"}  created=${c.created_at}`);
  const { data: sections } = await db.from("case_sections").select("*").eq("case_id", c.id);
  const cols = sections?.[0] ? Object.keys(sections[0]) : [];
  console.log(`  v2 columns present: suggestions=${cols.includes("suggestions")} check_source=${cols.includes("check_source")} auto_changes=${cols.includes("auto_changes")}`);
  const order = ["clinical_details", "nature_of_specimen", "macroscopy", "microscopy", "diagnosis"];
  for (const s of [...(sections ?? [])].sort((a, b) => order.indexOf(a.section_key) - order.indexOf(b.section_key))) {
    console.log(`\n  SECTION ${s.section_key}  needs_review=${s.needs_review}`);
    show("heard (raw_transcript)", s.raw_transcript ?? "");
    show("text", s.text ?? "");
    show("check_source", s.check_source ?? "(none)");
    show("auto_changes", s.auto_changes ?? "(column missing)");
    show("suggestions", s.suggestions ?? "(column missing)");
    show("ai_flags (old)", s.ai_flags ?? []);
    show("check_issues", s.check_issues ?? []);
    const { data: hist } = await db.from("section_history").select("*").eq("section_id", s.id).order("created_at");
    for (const h of hist ?? []) {
      console.log(`    history ${h.created_at} ${h.source}${h.seq ? ` #${h.seq}` : ""}: heard=${JSON.stringify(h.raw_transcript ?? "")}`);
      console.log(`      before=${JSON.stringify(h.text_before ?? "")}`);
      console.log(`      after =${JSON.stringify(h.text_after ?? "")}`);
    }
  }
  const { data: unplaced } = await db.from("unplaced_text").select("*").eq("case_id", c.id);
  console.log(`\n  Not placed: ${JSON.stringify((unplaced ?? []).map((u) => ({ text: u.text, reason: u.reason, resolution: u.resolution })))}`);
  const { data: usage } = await db.from("ai_usage").select("step, model, created_at, audio_seconds").eq("case_id", c.id).order("created_at");
  console.log(`  AI usage rows: ${JSON.stringify((usage ?? []).map((u) => `${u.created_at.slice(0, 19)} ${u.step} ${u.model}${u.audio_seconds ? ` ${u.audio_seconds}s` : ""}`))}`);
}
