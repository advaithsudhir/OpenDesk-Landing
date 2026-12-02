// Real-database check of suggestions, feedback and undo, logged in as a
// real user (database rules apply exactly as in the app).
//
// It CHANGES DATA on the case you choose: it accepts one suggestion, keeps
// one as said, moves text if there is a placement suggestion, then undoes
// the move and the accept. Feedback rows and history entries it writes are
// permanent (both tables are append-only). Use a test case.
//
//   PowerShell:
//     $env:E2E_EMAIL="you@example.com"; $env:E2E_PASSWORD="..."; npm run test:real-db -- <case id>
//   bash:
//     E2E_EMAIL=you@example.com E2E_PASSWORD=... npm run test:real-db -- <case id>
//
// Without a case id it lists your lab's cases that have 2+ suggestions and
// stops. Needs the 20261206 and 20261207 migrations.

import { createClient } from "@supabase/supabase-js";
import { respondToSuggestion, undoSection } from "../lib/pipeline/suggestionService.ts";

const email = process.env.E2E_EMAIL;
const password = process.env.E2E_PASSWORD;
const caseId = process.argv[2];
if (!email || !password) {
  console.error("Set E2E_EMAIL and E2E_PASSWORD (your app login) for this run only. Nothing is saved.");
  process.exit(1);
}

const supabase = createClient(process.env.NEXT_PUBLIC_SUPABASE_URL, process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY, {
  auth: { autoRefreshToken: false, persistSession: false },
});
const { data: auth, error: authError } = await supabase.auth.signInWithPassword({ email, password });
if (authError) {
  console.error(`Login failed: ${authError.message}`);
  process.exit(1);
}
console.log(`Logged in as ${auth.user.email}\n`);

let passed = 0;
let failed = 0;
const check = (label, ok, detail = "") => {
  ok ? passed++ : failed++;
  console.log(`  ${ok ? "✓" : "✗"} ${label}${!ok && detail ? `\n      ${detail}` : ""}`);
};

const sectionsOf = async (id) => {
  const { data, error } = await supabase.from("case_sections").select("*").eq("case_id", id);
  if (error) throw new Error(`reading sections: ${error.message}`);
  return data;
};
const historyCount = async (sectionIds) => {
  const { count } = await supabase.from("section_history").select("id", { count: "exact", head: true }).in("section_id", sectionIds);
  return count ?? 0;
};
const lastHistory = async (sectionId) => {
  const { data } = await supabase.from("section_history").select("*").eq("section_id", sectionId).order("seq", { ascending: false }).limit(1);
  return data?.[0] ?? null;
};

if (!caseId) {
  const { data: cases } = await supabase.from("cases").select("id, biopsy_no, case_sections ( suggestions )").order("created_at", { ascending: false }).limit(100);
  const withSome = (cases ?? [])
    .map((c) => ({ ...c, n: (c.case_sections ?? []).reduce((n, s) => n + (s.suggestions?.length ?? 0), 0) }))
    .filter((c) => c.n >= 2);
  console.log(withSome.length ? "Cases with 2+ suggestions (pass one id):" : "No case has 2+ suggestions yet: dictate one first.");
  for (const c of withSome) console.log(`  ${c.id}  ${c.biopsy_no}  (${c.n} suggestions)`);
  process.exit(0);
}

const { data: theCase } = await supabase.from("cases").select("*").eq("id", caseId).maybeSingle();
if (!theCase) {
  console.error("Case not found (or not in your lab).");
  process.exit(1);
}
const feedbackCount = async () => {
  const { count } = await supabase.from("suggestion_feedback").select("id", { count: "exact", head: true }).eq("lab_id", theCase.lab_id);
  return count ?? 0;
};

console.log(`Case ${theCase.biopsy_no}\n`);
let rows = await sectionsOf(caseId);
const ids = rows.map((r) => r.id);
const all = () => rows.flatMap((r) => (r.suggestions ?? []).map((s) => ({ row: r, s })));
const historyStart = await historyCount(ids);
let feedback = await feedbackCount();

// 1. Accept a word suggestion (or any non-placement one with a value).
const toAccept = all().find(({ s }) => s.kind === "possible_mishearing" || s.kind === "term") ?? all().find(({ s }) => s.kind === "template_blank");
let acceptedRow = null;
let acceptedBefore = null;
if (toAccept) {
  console.log(`Accept: "${toAccept.s.current_text}" → "${toAccept.s.suggested_text || "test value"}" (${toAccept.s.kind})`);
  acceptedRow = toAccept.row;
  acceptedBefore = toAccept.row.text;
  await respondToSuggestion(supabase, toAccept.row.id, toAccept.s.id, "accept", toAccept.s.kind === "template_blank" ? "test value" : null);
  rows = await sectionsOf(caseId);
  const after = rows.find((r) => r.id === toAccept.row.id);
  check("text changed to the suggestion", after.text !== acceptedBefore && after.text.includes(toAccept.s.suggested_text || "test value"));
  check("suggestion removed from the section", !(after.suggestions ?? []).some((x) => x.id === toAccept.s.id));
  check("a suggestion_feedback row was written (accepted)", (await feedbackCount()) === feedback + 1);
  feedback = await feedbackCount();
  check("history entry 'suggestion' added", (await lastHistory(toAccept.row.id))?.source === "suggestion");
} else console.log("No word or blank suggestion to accept on this case (skipped).");

// 2. Keep one as said (reject).
const toReject = all().find(({ s }) => s.kind !== "placement");
if (toReject) {
  console.log(`\nKeep as said: "${toReject.s.current_text}" (${toReject.s.kind})`);
  const before = toReject.row.text;
  const hBefore = await historyCount(ids);
  await respondToSuggestion(supabase, toReject.row.id, toReject.s.id, "reject");
  rows = await sectionsOf(caseId);
  const after = rows.find((r) => r.id === toReject.row.id);
  check("text unchanged", after.text === before);
  check("suggestion removed", !(after.suggestions ?? []).some((x) => x.id === toReject.s.id));
  check("a suggestion_feedback row was written (not accepted)", (await feedbackCount()) === feedback + 1);
  feedback = await feedbackCount();
  check("no history entry for keeping as said", (await historyCount(ids)) === hBefore);
} else console.log("\nNo second suggestion to keep as said (skipped).");

// 3. Move text (placement), then undo the move.
const toMove = all().find(({ s }) => s.kind === "placement");
if (toMove) {
  const target = rows.find((r) => r.section_key === toMove.s.target_section);
  console.log(`\nMove: "${toMove.s.current_text}" from ${toMove.row.section_key} to ${toMove.s.target_section}`);
  const srcBefore = toMove.row.text;
  const tgtBefore = target.text;
  await respondToSuggestion(supabase, toMove.row.id, toMove.s.id, "accept");
  rows = await sectionsOf(caseId);
  const src = rows.find((r) => r.id === toMove.row.id);
  const tgt = rows.find((r) => r.id === target.id);
  check("text left the source section", !src.text.includes(toMove.s.current_text));
  check("text arrived at the end of the target section", tgt.text.endsWith(toMove.s.current_text));
  const [hs, ht] = [await lastHistory(src.id), await lastHistory(tgt.id)];
  check("both sections got a 'move' entry with the same change group", hs?.source === "move" && ht?.source === "move" && hs.change_group && hs.change_group === ht.change_group);
  check("a suggestion_feedback row was written", (await feedbackCount()) === feedback + 1);
  feedback = await feedbackCount();

  console.log("Undo the move");
  await undoSection(supabase, tgt.id);
  rows = await sectionsOf(caseId);
  check("source section restored", rows.find((r) => r.id === src.id).text === srcBefore);
  check("target section restored", rows.find((r) => r.id === tgt.id).text === tgtBefore);
  check("the placement suggestion is back", (rows.find((r) => r.id === src.id).suggestions ?? []).some((x) => x.id === toMove.s.id));
} else console.log("\nNo placement suggestion on this case (move skipped).");

// 4. Undo the accepted suggestion.
if (acceptedRow) {
  console.log("\nUndo the accepted suggestion");
  await undoSection(supabase, acceptedRow.id);
  rows = await sectionsOf(caseId);
  const after = rows.find((r) => r.id === acceptedRow.id);
  check("text back to before the accept", after.text === acceptedBefore, `now: ${after.text}`);
  check("the suggestion is back", (after.suggestions ?? []).some((x) => x.id === toAccept.s.id));
  check("history entry 'undo' added", (await lastHistory(acceptedRow.id))?.source === "undo");
}

check("\nhistory only grew (nothing deleted)", (await historyCount(ids)) > historyStart);
console.log(`\n${passed} passed, ${failed} failed`);
await supabase.auth.signOut();
if (failed) process.exitCode = 1;
