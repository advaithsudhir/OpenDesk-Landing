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

console.log("The read-only check query");
await test("supabase/checks/lab_examples_real_only.sql runs and finds only real cases", async () => {
  const sql = readFileSync(fileURLToPath(new URL("../supabase/checks/lab_examples_real_only.sql", import.meta.url)), "utf8");
  const [summary, list] = await db.exec(sql);
  assert.deepEqual(summary.rows.map((r) => [r.lab, r.verdict]), [["Lab A", "ONLY REAL CASES"], ["Lab B", "ONLY REAL CASES"]]);
  assert.ok(list.rows.length >= 3 && list.rows.every((r) => !r.is_test && !r.lab_mismatch));
  // A test case's example (made directly, as the database owner) is reported.
  await db.exec(`insert into public.lab_examples (lab_id, case_id, sections) values ('${id.labA}', '${id.testA}', '{}')`);
  const [again] = await db.exec(sql);
  assert.match(again.rows.find((r) => r.lab === "Lab A").verdict, /HAS TEST CASES/);
});

console.log(`\n${passed} passed, ${failed} failed`);
if (failed) process.exitCode = 1;
