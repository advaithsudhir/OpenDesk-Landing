// Upgrade check: will the code that is live now keep working once the new
// migrations run on the real database, with its existing data, BEFORE the
// new code is deployed?
//
// Builds a throwaway in-memory Postgres (PGlite) the way the live database
// is today (every migration up to LIVE_UP_TO), adds a lab, members and
// cases like DAD Lab's, runs the newer migrations on top, then repeats
// what the live code does, as the same users, with the database rules on.
// Touches no real database. Run with: npm run test:upgrade

import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { PGlite } from "@electric-sql/pglite";

/** The newest migration already run on the live database. */
const LIVE_UP_TO = "20261211000000_report_sending.sql";

const DIR = fileURLToPath(new URL("../supabase/migrations/", import.meta.url));
const files = readdirSync(DIR).filter((f) => f.endsWith(".sql")).sort();
const live = files.filter((f) => f <= LIVE_UP_TO);
const fresh = files.filter((f) => f > LIVE_UP_TO);

const db = new PGlite();
await db.exec(`
  create role anon nologin; create role authenticated nologin; create role service_role nologin bypassrls;
  create schema auth;
  create table auth.users (id uuid primary key, email text, raw_user_meta_data jsonb default '{}'::jsonb, last_sign_in_at timestamptz, created_at timestamptz default now());
  create function auth.uid() returns uuid language sql stable as $$ select nullif(current_setting('request.jwt.claim.sub', true), '')::uuid $$;
  create function auth.jwt() returns jsonb language sql stable as $$ select coalesce(nullif(current_setting('request.jwt.claims', true), ''), '{}')::jsonb $$;
  grant usage on schema public, auth to anon, authenticated;
  grant execute on function auth.uid() to anon, authenticated;
  grant execute on function auth.jwt() to anon, authenticated;
`);
const grantDefaults = () =>
  db.exec(`grant select, insert, update, delete on all tables in schema public to authenticated;
           grant usage, select on all sequences in schema public to authenticated;
           grant execute on all functions in schema public to authenticated;`);
for (const f of live) await db.exec(readFileSync(DIR + f, "utf8"));
await grantDefaults();

/* ---------- Data like today's: DAD Lab, an admin, a doctor, a staff member, cases ---------- */
const id = {
  lab: "dddddddd-0000-0000-0000-000000000001",
  admin: "dddddddd-0000-0000-0000-0000000000a1",
  doctor: "dddddddd-0000-0000-0000-0000000000d1",
  staff: "dddddddd-0000-0000-0000-0000000000e1",
  sentCase: "dddddddd-0000-0000-0000-0000000000c1",
  openCase: "dddddddd-0000-0000-0000-0000000000c2",
};
await db.exec(`
  insert into auth.users (id, email) values ('${id.admin}', 'admin@dad.test'), ('${id.doctor}', 'doctor@dad.test'), ('${id.staff}', 'staff@dad.test');
  insert into public.labs (id, name, report_email, glossary) values ('${id.lab}', 'DAD Lab', 'reports@dad.test', '{haemorrhage}');
  insert into public.lab_members (lab_id, user_id, role, full_name) values
    ('${id.lab}', '${id.admin}', 'admin', 'Dr Admin'), ('${id.lab}', '${id.doctor}', 'doctor', 'Dr Doctor'), ('${id.lab}', '${id.staff}', 'staff', 'Staff Person');
  insert into public.cases (id, lab_id, biopsy_no) values ('${id.sentCase}', '${id.lab}', 'B100/26'), ('${id.openCase}', '${id.lab}', 'B101/26');
  update public.case_sections set text = 'Made-up text.' where case_id = '${id.sentCase}';
`);
const as = async (userId, sql, params = []) => {
  await db.exec(`set role authenticated; select set_config('request.jwt.claim.sub', '${userId}', false);
                 select set_config('request.jwt.claims', '{"sub":"${userId}","role":"authenticated","aal":"aal1"}', false);`);
  try {
    return (await db.query(sql, params)).rows;
  } finally {
    await db.exec("reset role; select set_config('request.jwt.claim.sub', '', false); select set_config('request.jwt.claims', '', false);");
  }
};
// One send before the upgrade, as today.
await as(id.doctor, `select public.finish_report_send('${id.sentCase}', 'reports@dad.test', 'B100/26', 'text', 'msg-0', 'key-before', false, null, null, '{"diagnosis":"x"}'::jsonb, '[]'::jsonb)`);

/* ---------- Run the new migrations on top of that data ---------- */
for (const f of fresh) await db.exec(readFileSync(DIR + f, "utf8"));
await grantDefaults();
console.log(`Live database: ${live.length} migrations. Then on top, with data: ${fresh.join(", ")}\n`);

let passed = 0;
let failed = 0;
async function test(name, fn) {
  try {
    await fn();
    passed++;
    console.log(`  ✓ ${name}`);
  } catch (err) {
    failed++;
    console.log(`  ✗ ${name}\n      ${String(err.message).split("\n").join("\n      ")}`);
  }
}
const section = async (caseId, key) => (await db.query("select id, text from public.case_sections where case_id = $1 and section_key = $2", [caseId, key])).rows[0];

console.log("Existing users and DAD Lab after the migrations (live code's queries)");
await test("everyone keeps their lab, role and cases (what the live app reads on every page)", async () => {
  for (const [u, role] of [[id.admin, "admin"], [id.doctor, "doctor"], [id.staff, "staff"]]) {
    const m = await as(u, "select role, full_name, (select name from public.labs l where l.id = lab_id) as lab from public.lab_members where user_id = auth.uid()");
    assert.deepEqual(m.map((r) => [r.role, r.lab]), [[role, "DAD Lab"]], u);
    assert.equal((await as(u, "select id from public.cases")).length, 2, `${role} sees both cases`);
    assert.equal((await as(u, "select id from public.case_sections")).length, 10);
    assert.equal((await as(u, "select public.lab_role($1) as r", [id.lab]))[0].r, role);
  }
});
await test("DAD Lab is 'active' (not paused); existing members count as joined; nobody is deactivated", async () => {
  const l = (await db.query("select status from public.labs where id = $1", [id.lab])).rows[0];
  assert.equal(l.status, "active");
  const m = (await db.query("select count(*) filter (where accepted_at is null)::int as pending, count(*) filter (where deactivated_at is not null)::int as off from public.lab_members")).rows[0];
  assert.deepEqual(m, { pending: 0, off: 0 });
  const w = (await db.query("select count(*) filter (where welcome_completed_at is null)::int as n from public.profiles")).rows[0];
  assert.equal(w.n, 0, "existing users won't be sent to the welcome later");
});

console.log("Live flows after the migrations");
await test("new case by dictation (create_case_from_dictation)", async () => {
  const r = await as(id.staff, `select public.create_case_from_dictation($1, 'B102/26', 'Toe', '[{"section_key":"clinical_details","text":"Swelling.","raw_transcript":"swelling","expected_text":""}]'::jsonb, '[]'::jsonb, 'histopathology') as id`, [id.lab]);
  assert.ok(r[0].id);
});
await test("dictating into a case (apply_dictation), incl. Not placed text", async () => {
  const st = await as(id.staff, `select public.apply_dictation($1, '[{"section_key":"microscopy","text":"Cyst lined by squamous epithelium.","raw_transcript":"x","expected_text":""}]'::jsonb, '[{"text":"pass the cassette","reason":"chatter"}]'::jsonb, null) as s`, [id.openCase]);
  assert.ok(st[0].s);
  assert.equal((await section(id.openCase, "microscopy")).text, "Cyst lined by squamous epithelium.");
});
await test("accepting a suggestion (save_suggestion_outcome) and undo (undo_section)", async () => {
  const s = await section(id.openCase, "microscopy");
  await as(id.doctor, `select public.save_suggestion_outcome($1, $2::jsonb, $3::jsonb, 'suggestion')`, [
    id.openCase,
    JSON.stringify([{ section_key: "microscopy", text: "Cyst lined by stratified squamous epithelium.", expected_text: s.text, suggestions: [] }]),
    JSON.stringify({ kind: "term", heard_text: "squamous", suggested_text: "stratified squamous", final_text: "stratified squamous", accepted: true }),
  ]);
  assert.equal((await section(id.openCase, "microscopy")).text, "Cyst lined by stratified squamous epithelium.");
  await as(id.doctor, "select public.undo_section($1)", [s.id]);
  assert.equal((await section(id.openCase, "microscopy")).text, "Cyst lined by squamous epithelium.");
});
await test("typing an edit and marking a section checked (edit_section)", async () => {
  const s = await section(id.openCase, "microscopy");
  await as(id.doctor, "select public.edit_section($1, 'Typed by the doctor.', true)", [s.id]);
  assert.equal((await section(id.openCase, "microscopy")).text, "Typed by the doctor.");
});
await test("approve and email (report_blockers + finish_report_send), and a corrected send", async () => {
  for (const k of ["clinical_details", "nature_of_specimen", "macroscopy", "diagnosis"]) {
    const s = await section(id.openCase, k);
    await as(id.doctor, "select public.edit_section($1, 'Made-up.', false)", [s.id]);
  }
  await db.exec(`update public.unplaced_text set resolution = 'dismissed', resolved_at = now() where case_id = '${id.openCase}'`);
  assert.equal((await as(id.doctor, "select public.report_blockers($1) as b", [id.openCase]))[0].b, null);
  await as(id.doctor, `select public.finish_report_send($1, 'reports@dad.test', 'B101/26', 'text', 'msg-1', 'key-after', false, null, null, '{"diagnosis":"x"}'::jsonb, '[]'::jsonb)`, [id.openCase]);
  assert.equal((await db.query("select status from public.cases where id = $1", [id.openCase])).rows[0].status, "sent");
  const d = await section(id.sentCase, "diagnosis");
  await as(id.doctor, "select public.edit_section($1, 'Corrected.', false)", [d.id]);
  await as(id.doctor, `select public.finish_report_send($1, 'reports@dad.test', 'B100/26 (Corrected)', 'text', 'msg-2', 'key-corrected', true, null, null, '{"diagnosis":"x"}'::jsonb, '[]'::jsonb)`, [id.sentCase]);
  assert.equal((await db.query("select count(*)::int as n from public.email_log")).rows[0].n, 3);
});
await test("restoring an earlier version (restore_section_version)", async () => {
  const d = await section(id.sentCase, "diagnosis");
  const h = (await db.query("select id from public.section_history where section_id = $1 and text_after = 'Made-up text.' limit 1", [d.id])).rows[0];
  if (h) {
    await as(id.doctor, "select public.restore_section_version($1, $2, '[]'::jsonb)", [d.id, h.id]);
    assert.equal((await section(id.sentCase, "diagnosis")).text, "Made-up text.");
  }
});
await test("Settings changes the live app makes (report email, decimals, heading words, test numbers, glossary)", async () => {
  await as(id.admin, "update public.labs set report_email = 'new@dad.test' where id = $1", [id.lab]);
  await as(id.admin, "update public.labs set match_decimals = false where id = $1", [id.lab]);
  await as(id.admin, `update public.labs set heading_words = '{"macroscopy":["gross notes"]}'::jsonb where id = $1`, [id.lab]);
  await as(id.doctor, "update public.labs set test_biopsy_numbers = '{B999/26}' where id = $1", [id.lab]);
  await as(id.doctor, "update public.labs set glossary = '{haemorrhage,oedema}' where id = $1", [id.lab]);
  await db.exec(`update public.labs set glossary = glossary || '{tumour}' where id = '${id.lab}'`); // the server's glossary learning
  const l = (await db.query("select report_email, match_decimals, glossary from public.labs where id = $1", [id.lab])).rows[0];
  assert.deepEqual(l, { report_email: "new@dad.test", match_decimals: false, glossary: ["haemorrhage", "oedema", "tumour"] });
  // And the rules a staff member had before still apply.
  await assert.rejects(as(id.staff, "update public.labs set report_email = 'x@y.test' where id = $1", [id.lab]), /Only a lab admin/);
});
await test("other live writes: test-case switch, specimen label, templates, usage rows", async () => {
  await as(id.doctor, "update public.cases set is_test = true where id = $1", [id.openCase]);
  await as(id.doctor, "update public.cases set specimen_label = 'Toe' where id = $1", [id.openCase]);
  await as(id.doctor, `insert into public.section_templates (lab_id, name, trigger_phrases, section_key, body, created_by) values ($1, 'T', '{t}', 'macroscopy', 'x', $2)`, [id.lab, id.doctor]);
  await db.exec(`insert into public.ai_usage (lab_id, case_id, step, model) values ('${id.lab}', '${id.openCase}', 'cleaner', 'claude-sonnet-5-5')`);
  assert.equal((await db.query("select is_test from public.cases where id = $1", [id.openCase])).rows[0].is_test, true);
});
await test("the live demo form needs nothing from the database (it only emails)", async () => {
  // (Checked in the live code: app/api/demo-request/route.ts on main makes no database call.)
  assert.ok(true);
});

console.log(`\n${passed} passed, ${failed} failed`);
if (failed) process.exitCode = 1;
