// Database rules test: applies every migration to a throwaway Postgres that
// runs in memory (PGlite), then checks, logged in as each lab's users, that
//   - a lab only reads its own lab_examples, lab_edits and edit history;
//   - nobody can save an example or edits into another lab, or for a test case;
//   - approving a test case saves nothing for learning;
//   - only doctors/admins switch the test flag; listed test numbers mark cases.
// Touches no real database. Free; run with: npm run test:db-rules
//
// Supabase pieces the migrations rely on are stood in for: the roles
// anon/authenticated, auth.users, and auth.uid() (the logged-in user).

import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { PGlite } from "@electric-sql/pglite";

const MIGRATIONS = fileURLToPath(new URL("../supabase/migrations/", import.meta.url));
const db = new PGlite();

await db.exec(`
  create role anon nologin;
  create role authenticated nologin;
  create role service_role nologin bypassrls;
  create schema auth;
  create table auth.users (
    id uuid primary key,
    email text,
    raw_user_meta_data jsonb default '{}'::jsonb,
    last_sign_in_at timestamptz,
    created_at timestamptz default now()
  );
  create function auth.uid() returns uuid language sql stable as
    $$ select nullif(current_setting('request.jwt.claim.sub', true), '')::uuid $$;
  -- The signed-in user's token claims (aal: aal1, or aal2 after two-step login).
  create function auth.jwt() returns jsonb language sql stable as
    $$ select coalesce(nullif(current_setting('request.jwt.claims', true), ''), '{}')::jsonb $$;
  grant usage on schema public, auth to anon, authenticated;
  grant execute on function auth.uid() to anon, authenticated;
  grant execute on function auth.jwt() to anon, authenticated;
`);

const files = readdirSync(MIGRATIONS).filter((f) => f.endsWith(".sql")).sort();
for (const f of files) {
  try {
    await db.exec(readFileSync(MIGRATIONS + f, "utf8"));
  } catch (err) {
    console.error(`Migration ${f} failed: ${err.message}`);
    process.exit(1);
  }
}
// What Supabase grants logged-in users by default (the policies then decide).
await db.exec(`
  grant select, insert, update, delete on all tables in schema public to authenticated;
  grant usage, select on all sequences in schema public to authenticated;
  grant execute on all functions in schema public to authenticated;
`);
console.log(`Applied ${files.length} migrations to a throwaway in-memory database\n`);

/* ---------- Two labs ---------- */

const id = {
  labA: "aaaaaaaa-0000-0000-0000-000000000001",
  labB: "bbbbbbbb-0000-0000-0000-000000000001",
  docA: "aaaaaaaa-0000-0000-0000-0000000000d1",
  staffA: "aaaaaaaa-0000-0000-0000-0000000000s1".replace("s", "e"),
  docB: "bbbbbbbb-0000-0000-0000-0000000000d1",
  caseA: "aaaaaaaa-0000-0000-0000-0000000000c1",
  testA: "aaaaaaaa-0000-0000-0000-0000000000c2",
  caseB: "bbbbbbbb-0000-0000-0000-0000000000c1",
};

await db.exec(`
  insert into auth.users (id, email) values
    ('${id.docA}', 'doc-a@example.test'), ('${id.staffA}', 'staff-a@example.test'), ('${id.docB}', 'doc-b@example.test');
  insert into public.labs (id, name, report_email) values
    ('${id.labA}', 'Lab A', 'a@example.test'), ('${id.labB}', 'Lab B', 'b@example.test');
  insert into public.lab_members (lab_id, user_id, role) values
    ('${id.labA}', '${id.docA}', 'doctor'), ('${id.labA}', '${id.staffA}', 'staff'), ('${id.labB}', '${id.docB}', 'doctor');
  insert into public.cases (id, lab_id, biopsy_no) values
    ('${id.caseA}', '${id.labA}', 'A100/26'), ('${id.testA}', '${id.labA}', 'A999/26'), ('${id.caseB}', '${id.labB}', 'B100/26');
  update public.case_sections set text = 'Made-up text.';
  update public.cases set is_test = true where id = '${id.testA}';
`);
// Edit history, examples and edits for both labs (made-up text).
for (const [lab, kase] of [[id.labA, id.caseA], [id.labB, id.caseB]]) {
  await db.exec(`
    insert into public.section_history (section_id, source, text_before, text_after)
      select id, 'dictation', '', 'Made-up text.' from public.case_sections where case_id = '${kase}';
    insert into public.lab_examples (lab_id, case_id, specimen_type, site, sections)
      values ('${lab}', '${kase}', 'excision biopsy', 'digit', '{"diagnosis": "Made-up diagnosis ${lab}."}');
    insert into public.lab_edits (lab_id, case_id, section_key, ai_text, final_text, changes)
      values ('${lab}', '${kase}', 'macroscopy', 'but measuring', 'bit measuring', '[{"from":"but","to":"bit"}]');
  `);
}

/* ---------- Helpers ---------- */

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
  } finally {
    await db.exec("reset role; select set_config('request.jwt.claim.sub', '', false); select set_config('request.jwt.claims', '', false);");
  }
}
/** Runs SQL as a logged-in user (database rules apply). */
async function as(userId, sql, params = [], { aal = "aal1" } = {}) {
  const claims = JSON.stringify({ sub: userId, role: "authenticated", aal });
  await db.exec(`set role authenticated; select set_config('request.jwt.claim.sub', '${userId}', false); select set_config('request.jwt.claims', '${claims}', false);`);
  try {
    return (await db.query(sql, params)).rows;
  } finally {
    await db.exec("reset role; select set_config('request.jwt.claim.sub', '', false); select set_config('request.jwt.claims', '', false);");
  }
}
const refused = async (userId, sql, params = [], opts) => {
  try {
    await as(userId, sql, params, opts);
  } catch {
    return true;
  }
  return false;
};
const labsOf = (rows) => [...new Set(rows.map((r) => r.lab_id))].sort();

/* ---------- Reading ---------- */

console.log("Each lab reads only its own learning data and history");
await test("lab_examples: Lab A sees only Lab A's; Lab B only Lab B's", async () => {
  assert.deepEqual(labsOf(await as(id.docA, "select lab_id from public.lab_examples")), [id.labA]);
  assert.deepEqual(labsOf(await as(id.docB, "select lab_id from public.lab_examples")), [id.labB]);
  assert.equal((await as(id.staffA, "select lab_id from public.lab_examples")).length, 1, "staff see their lab's too");
});
await test("lab_edits: each lab sees only its own", async () => {
  assert.deepEqual(labsOf(await as(id.docA, "select lab_id from public.lab_edits")), [id.labA]);
  assert.deepEqual(labsOf(await as(id.docB, "select lab_id from public.lab_edits")), [id.labB]);
});
await test("section_history (edit history): each lab sees only its own cases'", async () => {
  const rows = await as(id.docA, "select c.lab_id from public.section_history h join public.case_sections s on s.id = h.section_id join public.cases c on c.id = s.case_id");
  assert.ok(rows.length > 0);
  assert.deepEqual(labsOf(rows), [id.labA]);
  const direct = await as(id.docB, "select count(*)::int as n from public.section_history h join public.case_sections s on s.id = h.section_id where s.case_id = $1", [id.caseA]);
  assert.equal(direct[0].n, 0, "Lab B can't read Lab A's history even by case id");
});
await test("asking for another lab's rows by lab id returns nothing", async () => {
  assert.equal((await as(id.docA, "select * from public.lab_examples where lab_id = $1", [id.labB])).length, 0);
  assert.equal((await as(id.docA, "select * from public.lab_edits where lab_id = $1", [id.labB])).length, 0);
});

/* ---------- Writing ---------- */

console.log("Nobody can write learning data into another lab, or change it");
await test("can't add an example or edit to another lab", async () => {
  assert.ok(await refused(id.docA, `insert into public.lab_examples (lab_id, case_id, sections, created_by) values ($1, $2, '{}', $3)`, [id.labB, id.caseB, id.docA]));
  assert.ok(await refused(id.docA, `insert into public.lab_edits (lab_id, case_id, section_key, ai_text, final_text, created_by) values ($1, $2, 'diagnosis', '', '', $3)`, [id.labB, id.caseB, id.docA]));
});
await test("staff can't add examples; nobody can edit or delete them", async () => {
  assert.ok(await refused(id.staffA, `insert into public.lab_examples (lab_id, case_id, sections, created_by) values ($1, $2, '{}', $3)`, [id.labA, id.caseA, id.staffA]));
  const changed = await as(id.docA, "update public.lab_examples set site = 'x' returning id");
  const deleted = await as(id.docA, "delete from public.lab_edits returning id");
  assert.equal(changed.length + deleted.length, 0);
});
await test("learned preferences: doctors set them, staff can't, and labs stay separate", async () => {
  // A doctor approves a rule for their own lab.
  await as(id.docA, "select public.set_learned_pref($1, 'histopathology', 'multinodular goitre', 'MNG', 'wording', true, 'approved')", [id.labA]);
  assert.equal((await as(id.docA, "select 1 from public.learned_preferences where lab_id = $1 and status = 'approved'", [id.labA])).length, 1);
  // Staff can't set or delete a rule.
  assert.ok(await refused(id.staffA, "select public.set_learned_pref($1, 'histopathology', 'a', 'b', 'wording', true, 'approved')", [id.labA]));
  // A doctor can't write a rule into another lab.
  assert.ok(await refused(id.docA, "select public.set_learned_pref($1, 'histopathology', 'a', 'b', 'wording', true, 'approved')", [id.labB]));
  // Lab B can't see Lab A's rules.
  assert.equal((await as(id.docB, "select * from public.learned_preferences where lab_id = $1", [id.labA])).length, 0);
  // Deleting another lab's rule (by id) does nothing it isn't allowed to.
  const prefId = (await as(id.docA, "select id from public.learned_preferences where lab_id = $1 limit 1", [id.labA]))[0].id;
  assert.ok(await refused(id.docB, "select public.delete_learned_pref($1)", [prefId]));
  assert.equal((await as(id.docA, "select 1 from public.learned_preferences where id = $1", [prefId])).length, 1, "still there");
  await as(id.docA, "select public.delete_learned_pref($1)", [prefId]);
  assert.equal((await as(id.docA, "select 1 from public.learned_preferences where id = $1", [prefId])).length, 0, "doctor can delete their own");
});
await test("weekly stats: a member and staff can read a lab's counts; an outsider can't", async () => {
  const rows = await as(id.docA, "select * from public.lab_weekly_stats($1, 12)", [id.labA]);
  assert.ok(Array.isArray(rows) && rows.length >= 1, "returns a weekly series");
  assert.ok(rows.every((r) => Number(r.cases) >= 0 && Number(r.sections_unchanged) >= 0), "counts are non-negative");
  // A doctor from another lab can't.
  assert.ok(await refused(id.docB, "select * from public.lab_weekly_stats($1, 12)", [id.labA]));
});
await test("can't approve another lab's case", async () => {
  assert.ok(await refused(id.docA, "select public.approve_case($1, null, null, '{}'::jsonb, '[]'::jsonb)", [id.caseB]));
});

/* ---------- Test cases ---------- */

console.log("Test cases never teach the AI");
await test("approving a test case saves no example and no edits", async () => {
  const before = await db.query("select (select count(*) from public.lab_examples)::int as e, (select count(*) from public.lab_edits)::int as d");
  const r = await as(id.docA, `select public.approve_case($1, 'excision biopsy', 'digit', '{"diagnosis":"x"}'::jsonb, '[{"section_key":"diagnosis","ai_text":"a","final_text":"b","changes":[{"from":"a","to":"b"}]}]'::jsonb) as at`, [id.testA]);
  assert.ok(r[0].at, "still approved");
  const after = await db.query("select (select count(*) from public.lab_examples)::int as e, (select count(*) from public.lab_edits)::int as d");
  assert.deepEqual(after.rows[0], before.rows[0]);
});
await test("approving a real case saves an example; its edits are counted once per case (already there: not added again)", async () => {
  await as(id.docA, `select public.approve_case($1, 'excision biopsy', 'digit', '{"diagnosis":"x"}'::jsonb, '[{"section_key":"diagnosis","ai_text":"a","final_text":"b","changes":[]}]'::jsonb)`, [id.caseA]);
  const n = await db.query("select (select count(*) from public.lab_examples where case_id = $1)::int as e, (select count(*) from public.lab_edits where case_id = $1)::int as d", [id.caseA]);
  assert.deepEqual(n.rows[0], { e: 2, d: 1 });
});
await test("even directly, an example or edit for a test case is refused", async () => {
  assert.ok(await refused(id.docA, `insert into public.lab_examples (lab_id, case_id, sections, created_by) values ($1, $2, '{}', $3)`, [id.labA, id.testA, id.docA]));
  assert.ok(await refused(id.docA, `insert into public.lab_edits (lab_id, case_id, section_key, ai_text, final_text, created_by) values ($1, $2, 'diagnosis', '', '', $3)`, [id.labA, id.testA, id.docA]));
});
await test("only doctors and admins switch the test flag", async () => {
  assert.ok(await refused(id.staffA, "update public.cases set is_test = false where id = $1", [id.testA]));
  await as(id.docA, "update public.cases set is_test = false where id = $1", [id.testA]);
  await as(id.docA, "update public.cases set is_test = true where id = $1", [id.testA]);
  const r = await db.query("select is_test from public.cases where id = $1", [id.testA]);
  assert.equal(r.rows[0].is_test, true);
});
await test("biopsy numbers on the lab's test list: new and existing cases become test cases", async () => {
  await db.exec(`insert into public.cases (lab_id, biopsy_no) values ('${id.labA}', 'A 555/26')`);
  await as(id.docA, "update public.labs set test_biopsy_numbers = array['a555/26', 'A777/26'] where id = $1", [id.labA]);
  await db.exec(`insert into public.cases (lab_id, biopsy_no) values ('${id.labA}', 'A777/26'), ('${id.labB}', 'A777/26')`);
  const r = await db.query("select lab_id, biopsy_no, is_test from public.cases where biopsy_no in ('A 555/26', 'A777/26') order by lab_id");
  assert.deepEqual(r.rows.map((x) => [x.lab_id === id.labA ? "A" : "B", x.biopsy_no, x.is_test]), [
    ["A", "A 555/26", true],
    ["A", "A777/26", true],
    ["B", "A777/26", false], // another lab's list doesn't apply
  ]);
  assert.ok(await refused(id.staffA, "update public.labs set test_biopsy_numbers = '{}' where id = $1", [id.labA]), "staff can't change the list");
});

console.log("Approve and email");
const finish = (key, kase = id.caseA, corrected = false) =>
  `select public.finish_report_send('${kase}', 'reports@lab-a.test', 'A100/26', 'report text', 'msg-1', '${key}', ${corrected}, 'excision biopsy', 'digit', '{"diagnosis":"x"}'::jsonb, '[]'::jsonb) as at`;
await test("staff can't record a send; nobody can record one for another lab's case", async () => {
  assert.ok(await refused(id.staffA, finish("k-staff")));
  assert.ok(await refused(id.docB, finish("k-other-lab")));
  assert.ok(await refused(id.staffA, `insert into public.email_log (case_id, sent_to, sent_by, body_snapshot) values ($1, 'x@y.test', $2, 'x')`, [id.caseA, id.staffA]));
});
await test("a case that isn't ready can't be sent", async () => {
  await db.exec(`update public.case_sections set needs_review = true where case_id = '${id.caseA}' and section_key = 'diagnosis'`);
  try {
    await assert.rejects(as(id.docA, finish("k-not-ready")), /need review/);
  } finally {
    await db.exec(`update public.case_sections set needs_review = false where case_id = '${id.caseA}'`);
  }
});
await test("a doctor's send is logged (with details) and the case becomes 'sent'", async () => {
  await as(id.docA, finish("k-1"));
  const log = (await db.query("select sent_by, sent_to, subject, resend_id, is_test, corrected from public.email_log where idempotency_key = 'k-1'")).rows;
  assert.deepEqual(log, [{ sent_by: id.docA, sent_to: "reports@lab-a.test", subject: "A100/26", resend_id: "msg-1", is_test: false, corrected: false }]);
  const c = (await db.query("select status, edited_after_sending, approved_by from public.cases where id = $1", [id.caseA])).rows[0];
  assert.deepEqual(c, { status: "sent", edited_after_sending: false, approved_by: id.docA });
});
await test("the same send recorded twice (double tap) is refused by the database", async () => {
  await assert.rejects(as(id.docA, finish("k-1")), /duplicate key|unique/);
  assert.equal((await db.query("select count(*)::int as n from public.email_log where idempotency_key = 'k-1'")).rows[0].n, 1);
});
await test("the email log can't be changed or deleted, even by a doctor", async () => {
  // Logged-in users: no update/delete policy, so nothing is touched.
  assert.equal((await as(id.docA, "update public.email_log set sent_to = 'x@y.test' returning id")).length, 0);
  assert.equal((await as(id.docA, "delete from public.email_log returning id")).length, 0);
  assert.equal((await db.query("select count(*)::int as n from public.email_log where sent_to = 'x@y.test'")).rows[0].n, 0);
  // Even the database owner (who skips those rules) is stopped by the append-only trigger.
  await assert.rejects(db.query("update public.email_log set sent_to = 'x@y.test'"), /audit trail/);
  await assert.rejects(db.query("delete from public.email_log"), /audit trail/);
});
await test("editing a sent case marks it 'edited after sending' (a doctor can; staff can't); a corrected send clears it", async () => {
  assert.ok(await refused(id.staffA, "update public.case_sections set text = 'Changed by staff.' where case_id = $1 and section_key = 'diagnosis' returning id", [id.caseA]) ||
    (await as(id.staffA, "update public.case_sections set text = 'Changed by staff.' where case_id = $1 and section_key = 'diagnosis' returning id", [id.caseA])).length === 0);
  await as(id.docA, "update public.case_sections set text = 'Corrected text.' where case_id = $1 and section_key = 'diagnosis'", [id.caseA]);
  assert.equal((await db.query("select edited_after_sending from public.cases where id = $1", [id.caseA])).rows[0].edited_after_sending, true);
  await as(id.docA, finish("k-2", id.caseA, true));
  const c = (await db.query("select status, edited_after_sending from public.cases where id = $1", [id.caseA])).rows[0];
  assert.deepEqual(c, { status: "sent", edited_after_sending: false });
  assert.equal((await db.query("select corrected from public.email_log where idempotency_key = 'k-2'")).rows[0].corrected, true);
});
await test("sending a test case logs it as a test and saves nothing for learning", async () => {
  const before = (await db.query("select count(*)::int as n from public.lab_examples")).rows[0].n;
  await as(id.docA, finish("k-test", id.testA));
  assert.equal((await db.query("select is_test from public.email_log where idempotency_key = 'k-test'")).rows[0].is_test, true);
  assert.equal((await db.query("select count(*)::int as n from public.lab_examples")).rows[0].n, before);
});

console.log("Archiving a case");
await test("only a doctor or admin archives; an archived case can't be sent; unarchive clears it", async () => {
  // Staff (platform, not a clinical role) can't archive; another lab's doctor can't either.
  assert.ok(await refused(id.staffA, "select public.set_case_archived($1, true)", [id.caseA]));
  assert.ok(await refused(id.docB, "select public.set_case_archived($1, true)", [id.caseA]));
  // A doctor archives it; archived_by/at are stamped.
  await as(id.docA, "select public.set_case_archived($1, true)", [id.caseA]);
  const r = (await db.query("select archived, archived_by, archived_at is not null as stamped from public.cases where id = $1", [id.caseA])).rows[0];
  assert.deepEqual(r, { archived: true, archived_by: id.docA, stamped: true });
  // report_blockers now blocks it, so the send path is refused.
  assert.match((await as(id.docA, "select public.report_blockers($1) as b", [id.caseA]))[0].b, /archived/i);
  await assert.rejects(as(id.docA, finish("k-archived")), /archived/i);
  // Unarchive clears the flag and its stamps.
  await as(id.docA, "select public.set_case_archived($1, false)", [id.caseA]);
  const r2 = (await db.query("select archived, archived_at, archived_by from public.cases where id = $1", [id.caseA])).rows[0];
  assert.deepEqual(r2, { archived: false, archived_at: null, archived_by: null });
});
await test("archived cases are left out of the lab's weekly accuracy counts", async () => {
  // caseA is approved; it counts until archived, then drops out.
  const weeks = async () => (await as(id.docA, "select coalesce(sum(cases),0)::int as n from public.lab_weekly_stats($1, 12)", [id.labA]))[0].n;
  const withCase = await weeks();
  await as(id.docA, "select public.set_case_archived($1, true)", [id.caseA]);
  const without = await weeks();
  assert.ok(without < withCase, `archived case should drop from accuracy (${without} < ${withCase})`);
  await as(id.docA, "select public.set_case_archived($1, false)", [id.caseA]);
});

console.log("Cases without a number (both flows use create_rapid_case_from_dictation)");
await test("a case may have no number; many coexist; each keeps its own text; blocked until a number is added; duplicate still caught", async () => {
  const sec = (key, text) => ({
    section_key: key, expected_text: "", text, raw_transcript: text, check_source: text,
    suggestions: [], auto_changes: [], ai_flags: [], check_issues: [], needs_review: false,
  });
  // Both the normal (confirm-new) and rapid flows create an un-numbered case
  // through this same function, so testing it covers both.
  const mk = (heard, clinical) =>
    as(id.docA, "select public.create_rapid_case_from_dictation($1, $2, $3, $4, $5::jsonb, '[]'::jsonb, 'histopathology') as id", [
      id.labA, null, heard, null, JSON.stringify([sec("clinical_details", clinical), sec("diagnosis", "Benign.")]),
    ]);
  // Two un-numbered cases recorded back to back, with DIFFERENT text.
  const a = (await mk(null, "Case A swelling right arm."))[0].id;
  const b = (await mk("B3050/26", "Case B lump left breast."))[0].id; // a duplicate the server kept out
  const rows = (await db.query("select id, biopsy_no, heard_biopsy_no from public.cases where id in ($1, $2)", [a, b])).rows;
  assert.ok(rows.every((r) => r.biopsy_no === null), "both stored with no number");
  assert.equal(rows.find((r) => r.id === b).heard_biopsy_no, "B3050/26", "the heard number is kept for the duplicate");
  // Each case keeps ONLY its own text — nothing merges between them.
  const textOf = async (kase) =>
    (await db.query("select text from public.case_sections where case_id = $1 and section_key = 'clinical_details'", [kase])).rows[0].text;
  assert.ok(/Case A/.test(await textOf(a)) && !/Case B/.test(await textOf(a)), "A keeps only A's text");
  assert.ok(/Case B/.test(await textOf(b)) && !/Case A/.test(await textOf(b)), "B keeps only B's text");
  // report_blockers stops it going out until a number is added.
  assert.match((await as(id.docA, "select public.report_blockers($1) as b", [a]))[0].b, /biopsy number/i);
  // The doctor adds a free number: the block clears.
  await as(id.docA, "update public.cases set biopsy_no = 'B9001/26', heard_biopsy_no = null where id = $1", [a]);
  const after = (await as(id.docA, "select public.report_blockers($1) as b", [a]))[0].b;
  assert.ok(after === null || !/biopsy number/i.test(after), "number blocker clears once a number is added");
  // A duplicate number is still caught: case B can't take the number A now has.
  assert.ok(await refused(id.docA, "update public.cases set biopsy_no = 'B9001/26' where id = $1", [b]), "a duplicate number is rejected");
});

console.log("Auto-numbering (back-to-back runs)");
await test("an auto number is stored and flagged to check; a clash is refused; confirming and approving clear the flag", async () => {
  const sec = (key, text) => ({
    section_key: key, expected_text: "", text, raw_transcript: text, check_source: text,
    suggestions: [], auto_changes: [], ai_flags: [], check_issues: [], needs_review: false,
  });
  const mkAuto = (no, auto) =>
    as(id.docA, "select public.create_rapid_case_from_dictation($1, $2, $3, $4, $5::jsonb, '[]'::jsonb, 'histopathology', $6) as id", [
      id.labA, no, null, null, JSON.stringify([sec("clinical_details", "Auto case."), sec("diagnosis", "Benign.")]), auto,
    ]);
  // 1. A stored auto number is kept AND marked for the doctor to check.
  const c1 = (await mkAuto("B7001/26", true))[0].id;
  assert.deepEqual((await db.query("select biopsy_no, auto_numbered from public.cases where id = $1", [c1])).rows[0],
    { biopsy_no: "B7001/26", auto_numbered: true });
  // 2. The "check" flag only sticks when a number was actually stored.
  const c2 = (await mkAuto(null, true))[0].id;
  assert.equal((await db.query("select auto_numbered from public.cases where id = $1", [c2])).rows[0].auto_numbered, false,
    "no number stored -> nothing to check");
  // 3. A clashing auto number hits the unique constraint (the server then re-creates
  //    the case un-numbered — it never overwrites the existing one).
  assert.ok(await refused(id.docA, "select public.create_rapid_case_from_dictation($1, $2, $3, $4, $5::jsonb, '[]'::jsonb, 'histopathology', $6)", [
    id.labA, "B7001/26", null, null, JSON.stringify([sec("clinical_details", "Clash."), sec("diagnosis", "x.")]), true,
  ]), "a duplicate auto number is rejected, never merged");
  // 4. Confirming (the case page) clears the flag without changing the number.
  await as(id.docA, "update public.cases set auto_numbered = false where id = $1", [c1]);
  assert.deepEqual((await db.query("select biopsy_no, auto_numbered from public.cases where id = $1", [c1])).rows[0],
    { biopsy_no: "B7001/26", auto_numbered: false }, "confirm clears the mark, keeps the number");
  // 5. Approving (or marking done) also confirms the number. Fill the seeded
  //    empty sections first so the case is ready to approve.
  await as(id.docA, "update public.cases set auto_numbered = true where id = $1", [c1]);
  await as(id.docA, "update public.case_sections set text = 'Normal.' where case_id = $1 and btrim(text) = ''", [c1]);
  await as(id.docA, "select public.approve_case($1, 'excision biopsy', 'digit', '{\"diagnosis\":\"Benign.\"}'::jsonb, '[]'::jsonb)", [c1]);
  assert.equal((await db.query("select auto_numbered from public.cases where id = $1", [c1])).rows[0].auto_numbered, false,
    "approve confirms the number");
});

console.log("Invites, welcome and deactivated members");
const invitee = "aaaaaaaa-0000-0000-0000-0000000000f1";
await db.exec(`
  insert into auth.users (id, email) values ('${invitee}', 'new-doc@example.test');
  insert into public.lab_members (lab_id, user_id, role, invited_at, invited_by) values ('${id.labA}', '${invitee}', 'doctor', now(), '${id.docA}');
`);
await test("an invited person finishes joining: name saved, accepted and first login recorded", async () => {
  await as(invitee, "select public.accept_invite('Dr New Person')");
  const m = (await db.query("select full_name, accepted_at is not null as accepted, first_login_at is not null as logged_in from public.lab_members where user_id = $1", [invitee])).rows[0];
  assert.deepEqual(m, { full_name: "Dr New Person", accepted: true, logged_in: true });
  assert.equal((await db.query("select full_name from public.profiles where id = $1", [invitee])).rows[0].full_name, "Dr New Person");
});
await test("invite and login dates can't be set directly from the app, even by the lab's admin", async () => {
  // A doctor or the member themselves: no update policy, nothing changes.
  await as(id.docA, "update public.lab_members set accepted_at = null where user_id = $1", [invitee]);
  await as(invitee, "update public.lab_members set first_login_at = null where user_id = $1", [invitee]);
  const m = (await db.query("select accepted_at is not null as a, first_login_at is not null as f from public.lab_members where user_id = $1", [invitee])).rows[0];
  assert.deepEqual(m, { a: true, f: true });
  // A lab admin may change members (role, name) but not these dates: the guard refuses.
  await db.exec(`update public.lab_members set role = 'admin' where user_id = '${id.staffA}'`);
  try {
    assert.ok(await refused(id.staffA, "update public.lab_members set accepted_at = null where user_id = $1", [invitee]));
    assert.ok(await refused(id.staffA, "update public.lab_members set deactivated_at = now() where user_id = $1", [invitee]));
  } finally {
    await db.exec(`update public.lab_members set role = 'staff' where user_id = '${id.staffA}'`);
  }
});
await test("the welcome is marked done only for the person themselves", async () => {
  await as(invitee, "select public.complete_welcome()");
  const rows = (await db.query("select id, welcome_completed_at is not null as done from public.profiles where id in ($1, $2) order by id", [invitee, id.staffA])).rows;
  assert.deepEqual(Object.fromEntries(rows.map((r) => [r.id, r.done])), { [invitee]: true, [id.staffA]: false });
});
await test("a deactivated member sees nothing in the lab and can't reactivate themselves", async () => {
  assert.ok((await as(invitee, "select id from public.cases")).length > 0, "active: sees the lab's cases");
  await db.exec(`update public.lab_members set deactivated_at = now() where user_id = '${invitee}'`);
  assert.equal((await as(invitee, "select id from public.cases")).length, 0);
  assert.equal((await as(invitee, "select id from public.lab_examples")).length, 0);
  assert.equal((await as(invitee, "select * from public.lab_members")).length, 0);
  assert.equal((await as(invitee, "select public.lab_role($1) as r", [id.labA]))[0].r, null);
  const changed = await as(invitee, "update public.lab_members set deactivated_at = null where user_id = $1 returning user_id", [invitee]).catch(() => []);
  assert.equal(changed.length, 0);
  assert.equal((await db.query("select deactivated_at is not null as off from public.lab_members where user_id = $1", [invitee])).rows[0].off, true);
});

console.log("Internal console: who can reach it");
const opStaff = "cccccccc-0000-0000-0000-0000000000a1";
await db.exec(`
  insert into auth.users (id, email) values ('${opStaff}', 'support@opendesk.test');
  insert into public.platform_staff (user_id, role) values ('${opStaff}', 'support');
  insert into public.demo_requests (name, lab_name, city, phone, email, cases_per_month) values ('Made-up Person', 'Made-up Lab', 'Kochi', '+91 90000 00000', 'p@example.test', '300–600');
`);
const STAFF = { aal: "aal2" };
const INTERNAL_CALLS = [
  "select * from public.internal_labs()",
  "select * from public.internal_usage_this_month()",
  `select public.internal_lab_detail('${id.labA}')`,
  "select * from public.internal_demo_requests()",
  "select public.internal_audit(10)",
  `select public.internal_update_lab('${id.labB}', '{"plan":"Starter"}'::jsonb)`,
  `select public.internal_create_lab('{"name":"Sneaky Lab","report_email":"x@y.test"}'::jsonb)`,
  `select public.log_internal_action('sneaky')`,
  `select * from public.support_lab_cases('${id.labA}')`,
];
await test("non-staff (doctors, lab admins, anyone) can't call any internal function", async () => {
  for (const sql of INTERNAL_CALLS) {
    assert.ok(await refused(id.docA, sql, [], STAFF), `doctor: ${sql}`);
    assert.ok(await refused(id.docB, sql), `other lab: ${sql}`);
  }
});
await test("non-staff can't read the internal tables directly", async () => {
  for (const t of ["platform_staff", "demo_requests", "internal_audit_log", "support_access_log"]) {
    assert.equal((await as(id.docA, `select * from public.${t}`, [], STAFF)).length, 0, t);
  }
  assert.ok(await refused(id.docA, `insert into public.platform_staff (user_id, role) values ($1, 'owner')`, [id.docA]));
});
await test("staff without two-step login in this session are refused too", async () => {
  for (const sql of INTERNAL_CALLS) assert.ok(await refused(opStaff, sql, [], { aal: "aal1" }), sql);
  assert.equal((await as(opStaff, "select public.my_platform_role() as r", [], { aal: "aal1" }))[0].r, "support", "only used to choose 404 vs the code prompt");
});
await test("staff with two-step login see counts, dates and usage — and no report text", async () => {
  const labs = await as(opStaff, "select * from public.internal_labs()", [], STAFF);
  assert.deepEqual(labs.map((l) => l.name).sort(), ["Lab A", "Lab B"]);
  const keys = Object.keys(labs[0]).sort();
  assert.deepEqual(keys, ["case_limit", "cases_this_month", "city", "created_at", "id", "last_activity", "members", "name", "plan", "status", "test_cases_this_month", "trial_ends_at"]);
  const detail = (await as(opStaff, "select public.internal_lab_detail($1) as d", [id.labA], STAFF))[0].d;
  assert.ok(detail.members.length >= 2 && detail.checklist && "first_email" in detail.checklist);
  assert.doesNotMatch(JSON.stringify(detail), /Made-up text|Corrected text|Made-up diagnosis/, "no report text anywhere");
  // Accuracy-over-time counts for the internal console: staff may read them.
  const weekly = await as(opStaff, "select * from public.lab_weekly_stats($1, 12)", [id.labA], STAFF);
  assert.ok(weekly.length >= 1, "staff get the weekly series");
  assert.doesNotMatch(JSON.stringify(weekly), /Made-up text|Corrected text|Made-up diagnosis/, "weekly stats carry no report text");
});
await test("staff can't read report text, history or examples directly (they're not lab members)", async () => {
  for (const t of ["cases", "case_sections", "section_history", "unplaced_text", "lab_examples", "lab_edits", "email_log", "suggestion_feedback"]) {
    assert.equal((await as(opStaff, `select * from public.${t}`, [], STAFF)).length, 0, t);
  }
});

console.log("Support access: granted by a lab admin, 24 hours, every view logged");
await test("without a grant, staff can't list or open a lab's cases", async () => {
  assert.ok(await refused(opStaff, "select * from public.support_lab_cases($1)", [id.labA], STAFF));
  assert.ok(await refused(opStaff, "select public.support_view_case($1)", [id.caseA], STAFF));
});
await test("only the lab's admin can grant it (not a doctor, not staff, not another lab)", async () => {
  assert.ok(await refused(id.docA, "select public.grant_support_access($1)", [id.labA]));
  assert.ok(await refused(opStaff, "select public.grant_support_access($1)", [id.labA], STAFF));
  assert.ok(await refused(id.docB, "select public.grant_support_access($1)", [id.labA]));
});
await db.exec(`update public.lab_members set role = 'admin' where user_id = '${id.docA}'`);
await test("with a grant, staff can open the lab's cases; each view is logged and the log can't be changed", async () => {
  await as(id.docA, "select public.grant_support_access($1)", [id.labA]);
  const list = await as(opStaff, "select * from public.support_lab_cases($1)", [id.labA], STAFF);
  assert.ok(list.some((c) => c.id === id.caseA));
  const view = (await as(opStaff, "select public.support_view_case($1) as v", [id.caseA], STAFF))[0].v;
  assert.ok(view.sections.some((s) => s.text === "Corrected text."), "the report is visible now");
  assert.ok(await refused(opStaff, "select public.support_view_case($1)", [id.caseB], STAFF), "only the lab that granted it");
  const log = (await db.query("select action, case_id from public.support_access_log where staff_id = $1 order by viewed_at", [opStaff])).rows;
  assert.deepEqual(log.map((r) => r.action), ["list_cases", "view_case"]);
  assert.equal((await as(id.docA, "select * from public.support_access_log")).length, 2, "the lab admin can see who looked");
  await assert.rejects(db.query("update public.support_access_log set action = 'x'"), /audit trail/);
  await assert.rejects(db.query("delete from public.support_access_log"), /audit trail/);
});
await test("access ends after 24 hours", async () => {
  await db.exec(`update public.support_access_grants set granted_at = now() - interval '24 hours 1 minute', expires_at = now() - interval '1 minute' where lab_id = '${id.labA}'`);
  assert.ok(await refused(opStaff, "select public.support_view_case($1)", [id.caseA], STAFF));
  assert.ok(await refused(opStaff, "select * from public.support_lab_cases($1)", [id.labA], STAFF));
  const g = (await db.query("select expires_at - granted_at as span from public.support_access_grants order by granted_at desc limit 1")).rows[0];
  assert.ok(g, "a grant row exists");
});
await test("a new grant lasts exactly 24 hours; the lab admin can end it early", async () => {
  const until = (await as(id.docA, "select public.grant_support_access($1) as u", [id.labA]))[0].u;
  const hours = (new Date(until) - Date.now()) / 3_600_000;
  assert.ok(hours > 23.9 && hours <= 24.01, `${hours} hours`);
  await as(id.docA, "select public.revoke_support_access($1)", [id.labA]);
  assert.ok(await refused(opStaff, "select public.support_view_case($1)", [id.caseA], STAFF));
});
await db.exec(`update public.lab_members set role = 'doctor' where user_id = '${id.docA}'`);

console.log("Internal console: actions");
await test("new lab wizard: lab, settings and starter templates in one go, logged; the demo request becomes 'converted'", async () => {
  const demo = (await db.query("select id from public.demo_requests limit 1")).rows[0].id;
  const p = {
    name: "Made-up Diagnostics", city: "Thrissur", report_header: "Made-up Diagnostics, Thrissur", report_email: "reports@made-up.test",
    biopsy_pattern: "^MD\\d{3,4}/\\d{2}$", heading_words: { macroscopy: ["gross notes"] }, glossary: ["haemorrhage", "tumour"],
    templates: [{ name: "Routine appendix", section_key: "macroscopy", trigger_phrases: ["routine appendix"], body: "Appendix measuring [length] cm." }],
    test_biopsy_numbers: ["md 999/26"], status: "trial", plan: "Starter", case_limit: 600, trial_ends_at: "2027-01-31", demo_request_id: demo,
  };
  const labId = (await as(opStaff, "select public.internal_create_lab($1::jsonb) as id", [JSON.stringify(p)], STAFF))[0].id;
  const lab = (await db.query("select name, city, status, plan, case_limit, test_biopsy_numbers, glossary, report_header from public.labs where id = $1", [labId])).rows[0];
  assert.deepEqual(lab, { name: "Made-up Diagnostics", city: "Thrissur", status: "trial", plan: "Starter", case_limit: 600, test_biopsy_numbers: ["MD999/26"], glossary: ["haemorrhage", "tumour"], report_header: "Made-up Diagnostics, Thrissur" });
  assert.equal((await db.query("select count(*)::int as n from public.section_templates where lab_id = $1", [labId])).rows[0].n, 1);
  assert.equal((await db.query("select status from public.demo_requests where id = $1", [demo])).rows[0].status, "converted");
  assert.equal((await db.query("select count(*)::int as n from public.internal_audit_log where action = 'create_lab' and lab_id = $1 and staff_id = $2", [labId, opStaff])).rows[0].n, 1);
  assert.ok(await refused(opStaff, "select public.internal_create_lab($1::jsonb)", [JSON.stringify({ ...p, demo_request_id: null })], STAFF), "same name twice");
});
await test("pausing a lab: members can still view, but can't start cases, dictate or send; reactivating restores it", async () => {
  await as(opStaff, `select public.internal_update_lab($1, '{"status":"paused"}'::jsonb)`, [id.labB], STAFF);
  assert.ok((await as(id.docB, "select id from public.case_sections")).length > 0, "still sees the report");
  await assert.rejects(db.query(`insert into public.cases (lab_id, biopsy_no) values ('${id.labB}', 'B555/26')`), /paused/);
  await assert.rejects(
    db.query(`insert into public.section_history (section_id, source, text_after) select id, 'dictation', 'x' from public.case_sections where case_id = '${id.caseB}' limit 1`),
    /paused/
  );
  await assert.rejects(db.query(`insert into public.email_log (case_id, sent_to, body_snapshot) values ('${id.caseB}', 'x@y.test', 'x')`), /paused/);
  await db.query(`insert into public.section_history (section_id, source, text_after) select id, 'manual_edit', 'typed' from public.case_sections where case_id = '${id.caseB}' limit 1`);
  await as(opStaff, `select public.internal_update_lab($1, '{"status":"active"}'::jsonb)`, [id.labB], STAFF);
  await db.query(`insert into public.cases (lab_id, biopsy_no) values ('${id.labB}', 'B556/26')`);
  const actions = (await db.query("select action from public.internal_audit_log where lab_id = $1 order by created_at", [id.labB])).rows.map((r) => r.action);
  assert.ok(actions.includes("pause_lab") && actions.includes("reactivate_lab"), actions.join(","));
});
await test("a lab admin can't change their own plan, status or report header", async () => {
  await db.exec(`update public.lab_members set role = 'admin' where user_id = '${id.docB}'`);
  try {
    assert.ok(await refused(id.docB, `update public.labs set status = 'active', plan = 'Pro', case_limit = 99999 where id = $1`, [id.labB]));
    assert.ok(await refused(id.docB, `update public.labs set report_header = 'x' where id = $1`, [id.labB]));
  } finally {
    await db.exec(`update public.lab_members set role = 'doctor' where user_id = '${id.docB}'`);
  }
});
await test("deactivating a member (logged); demo request status; the internal log can't be changed", async () => {
  await as(opStaff, "select public.internal_set_member_active($1, $2, false)", [id.labB, id.docB], STAFF);
  assert.equal((await as(id.docB, "select id from public.cases")).length, 0, "deactivated: sees nothing");
  await as(opStaff, "select public.internal_set_member_active($1, $2, true)", [id.labB, id.docB], STAFF);
  assert.ok((await as(id.docB, "select id from public.cases")).length > 0, "reactivated");
  const demo = (await db.query("select id from public.demo_requests limit 1")).rows[0].id;
  await as(opStaff, "select public.internal_set_demo_status($1, 'contacted')", [demo], STAFF);
  const acts = (await db.query("select action from public.internal_audit_log where staff_id = $1", [opStaff])).rows.map((r) => r.action);
  for (const a of ["deactivate_member", "reactivate_member", "demo_request_status"]) assert.ok(acts.includes(a), a);
  await assert.rejects(db.query("update public.internal_audit_log set action = 'x'"), /audit trail/);
  await assert.rejects(db.query("delete from public.internal_audit_log"), /audit trail/);
});

console.log("Quality review: a case's history through support access");
await test("non-staff, and staff without two-step login or without a grant, can't read a case's history or the lab's suggestion outcomes", async () => {
  for (const sql of [`select public.support_case_history('${id.caseA}')`, `select * from public.support_lab_feedback('${id.labA}')`]) {
    assert.ok(await refused(id.docA, sql, [], STAFF), `doctor: ${sql}`);
    assert.ok(await refused(opStaff, sql, [], { aal: "aal1" }), `staff aal1: ${sql}`);
    assert.ok(await refused(opStaff, sql, [], STAFF), `staff, no grant: ${sql}`);
  }
});
await test("with the lab admin's grant: history per section (drafts, heard, versions), logged; another lab stays closed", async () => {
  await db.exec(`update public.lab_members set role = 'admin' where user_id = '${id.docA}'`);
  try {
    await as(id.docA, "select public.grant_support_access($1)", [id.labA]);
    const before = (await db.query("select count(*)::int as n from public.support_access_log where action in ('view_case_history', 'view_feedback')")).rows[0].n;
    const h = (await as(opStaff, "select public.support_case_history($1) as h", [id.caseA], STAFF))[0].h;
    assert.equal(h.case.id, id.caseA);
    const diag = h.sections.find((s) => s.section_key === "diagnosis");
    assert.ok(diag.history.length >= 1 && diag.history.some((v) => v.source === "dictation"), "versions with their source");
    assert.ok("raw_transcript" in diag && "suggestions" in diag && "check_issues" in diag);
    await as(opStaff, "select * from public.support_lab_feedback($1)", [id.labA], STAFF);
    const after = (await db.query("select count(*)::int as n from public.support_access_log where action in ('view_case_history', 'view_feedback')")).rows[0].n;
    assert.equal(after - before, 2, "both reads logged");
    assert.ok(await refused(opStaff, "select public.support_case_history($1)", [id.caseB], STAFF), "Lab B didn't grant access");
    await as(id.docA, "select public.revoke_support_access($1)", [id.labA]);
    assert.ok(await refused(opStaff, "select public.support_case_history($1)", [id.caseA], STAFF), "ends when revoked");
  } finally {
    await db.exec(`update public.lab_members set role = 'doctor' where user_id = '${id.docA}'`);
  }
});

console.log("The read-only check query");
await test("supabase/checks/lab_examples_real_only.sql runs and finds only real cases", async () => {
  const sql = readFileSync(fileURLToPath(new URL("../supabase/checks/lab_examples_real_only.sql", import.meta.url)), "utf8");
  const [summary, list] = await db.exec(sql);
  assert.deepEqual(summary.rows.filter((r) => r.lab === "Lab A" || r.lab === "Lab B").map((r) => [r.lab, r.verdict]), [["Lab A", "ONLY REAL CASES"], ["Lab B", "ONLY REAL CASES"]]);
  assert.ok(list.rows.length >= 3 && list.rows.every((r) => !r.is_test && !r.lab_mismatch));
  // A test case's example (made directly, as the database owner) is reported.
  await db.exec(`insert into public.lab_examples (lab_id, case_id, sections) values ('${id.labA}', '${id.testA}', '{}')`);
  const [again] = await db.exec(sql);
  assert.match(again.rows.find((r) => r.lab === "Lab A").verdict, /HAS TEST CASES/);
});

console.log("Case-number uniqueness is per lab AND report type");
await test("the same number can exist once per report type, and existing histopathology uniqueness is unchanged", async () => {
  const smear = "aaaaaaaa-0000-0000-0000-0000000000f1";
  const dupHisto = "aaaaaaaa-0000-0000-0000-0000000000f2";
  // caseA is Lab A, 'A100/26', report_type 'histopathology' (the default).
  // A smear with the SAME number in the SAME lab is allowed (different type).
  await db.exec(
    `insert into public.cases (id, lab_id, biopsy_no, report_type) values ('${smear}', '${id.labA}', 'A100/26', 'peripheral_smear')`
  );
  // Both are now findable by the number, each with its own type.
  const found = (await db.query(
    `select report_type from public.cases where lab_id = '${id.labA}' and biopsy_no = 'A100/26' order by report_type`
  )).rows;
  assert.deepEqual(found.map((r) => r.report_type), ["histopathology", "peripheral_smear"]);
  // A second histopathology case with the same number in the same lab is still refused.
  let refusedDup = false;
  try {
    await db.exec(
      `insert into public.cases (id, lab_id, biopsy_no, report_type) values ('${dupHisto}', '${id.labA}', 'A100/26', 'histopathology')`
    );
  } catch {
    refusedDup = true;
  }
  assert.ok(refusedDup, "a duplicate (lab, report_type, number) is rejected");
  // A second smear with the same number is also refused.
  let refusedDupSmear = false;
  try {
    await db.exec(
      `insert into public.cases (id, lab_id, biopsy_no, report_type) values ('${dupHisto}', '${id.labA}', 'A100/26', 'peripheral_smear')`
    );
  } catch {
    refusedDupSmear = true;
  }
  assert.ok(refusedDupSmear, "a duplicate smear number is rejected too");
  // The same number in a DIFFERENT lab is fine (Lab B).
  await db.exec(
    `insert into public.cases (id, lab_id, biopsy_no, report_type) values ('bbbbbbbb-0000-0000-0000-0000000000f1', '${id.labB}', 'A100/26', 'histopathology')`
  );
  // Clean up so later re-reads (if any) aren't affected.
  await db.exec(`delete from public.cases where id in ('${smear}', 'bbbbbbbb-0000-0000-0000-0000000000f1')`);
});

console.log("Cytology: a missing diagnosis keeps a case out of review and blocks it");
await test("FNAC with no diagnosis stays pending_micro and is blocked; adding it clears both", async () => {
  const kase = "aaaaaaaa-0000-0000-0000-0000000000fc";
  await db.exec(`insert into public.cases (id, lab_id, biopsy_no, report_type) values ('${kase}', '${id.labA}', 'FN 9/26', 'fnac')`);
  const sec = (key, text) => ({
    section_key: key, expected_text: "", text, raw_transcript: text, check_source: text,
    suggestions: [], auto_changes: [], ai_flags: [], check_issues: [], needs_review: false,
  });
  // Fill every FNAC section EXCEPT the diagnosis.
  await as(id.docA, "select public.apply_dictation($1, $2::jsonb, '[]'::jsonb, null)", [kase, JSON.stringify([
    sec("specimen", "FNAC thyroid nodule left lobe, two passes."),
    sec("microscopy", "Smears are adequately cellular with benign follicular cells and colloid."),
  ])]);
  const before = (await as(id.docA, "select status from public.cases where id = $1", [kase]))[0].status;
  assert.equal(before, "pending_micro", "no diagnosis → not ready to review");
  const blocker = (await as(id.docA, "select public.report_blockers($1) as b", [kase]))[0].b;
  assert.match(blocker, /empty/i, "a case with no diagnosis is blocked from approving/sending");
  // Now dictate the diagnosis.
  await as(id.docA, "select public.apply_dictation($1, $2::jsonb, '[]'::jsonb, null)", [kase,
    JSON.stringify([sec("diagnosis", "Suggestive of benign follicular nodule.")])]);
  const after = (await as(id.docA, "select status from public.cases where id = $1", [kase]))[0].status;
  assert.equal(after, "to_review", "with the diagnosis added, it's ready to review");
  const cleared = (await as(id.docA, "select public.report_blockers($1) as b", [kase]))[0].b;
  assert.equal(cleared, null, "and the block is cleared");
  // No cleanup: deleting a case cascades to its section_history, which is a
  // protected audit trail. This test leaves its row in place.
});

console.log("Speed: the case list returns counts, not section text");
await test("list_cases gives a member per-case counts (no text), and an outsider nothing", async () => {
  const rows = await as(id.docA, "select * from public.list_cases($1)", [id.labA]);
  assert.ok(rows.length >= 1, "the member sees their lab's cases");
  const row = rows.find((r) => r.id === id.caseA);
  assert.ok(row, "caseA is in the list");
  assert.ok(row.total >= 1 && row.filled >= 1, "filled / total counts are computed");
  assert.equal(typeof row.to_review, "number", "to_review is a count");
  // The whole result carries no report text (the seed set every section to 'Made-up text.').
  assert.doesNotMatch(JSON.stringify(rows), /Made-up text/, "list_cases returns counts, never section text");
  assert.ok(!("text" in row) && !("raw_transcript" in row), "no text columns are returned");
  // RLS still applies: a doctor from another lab gets none of Lab A's cases.
  assert.equal((await as(id.docB, "select * from public.list_cases($1)", [id.labA])).length, 0, "an outsider sees nothing");
});

console.log(`\n${passed} passed, ${failed} failed`);
if (failed) process.exitCode = 1;
