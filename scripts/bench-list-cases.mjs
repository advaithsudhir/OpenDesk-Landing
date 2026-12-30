// Throwaway benchmark (NOT a gate): compares the OLD cases-list query (embeds
// every section's text + suggestions) with the NEW list_cases function
// (counts only), on an in-memory Postgres with a realistic dataset. Measures
// rows returned, bytes serialised, and time. Network latency is on top of this
// and scales with bytes, so the byte reduction is the lower bound on the win.
//
//   npx tsx scripts/bench-list-cases.mjs [caseCount] [charsPerSection]

import { readdirSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { PGlite } from "@electric-sql/pglite";

const CASES = Number(process.argv[2] ?? 300);
const CHARS = Number(process.argv[3] ?? 500);
const MIGRATIONS = fileURLToPath(new URL("../supabase/migrations/", import.meta.url));
const db = new PGlite();

await db.exec(`
  create role anon nologin; create role authenticated nologin;
  create role service_role nologin bypassrls;
  create schema auth;
  create table auth.users (id uuid primary key, email text, raw_user_meta_data jsonb default '{}'::jsonb, last_sign_in_at timestamptz, created_at timestamptz default now());
  create function auth.uid() returns uuid language sql stable as $$ select nullif(current_setting('request.jwt.claim.sub', true), '')::uuid $$;
  create function auth.jwt() returns jsonb language sql stable as $$ select coalesce(nullif(current_setting('request.jwt.claims', true), ''), '{}')::jsonb $$;
  grant usage on schema public, auth to anon, authenticated;
  grant execute on function auth.uid() to anon, authenticated;
`);
for (const f of readdirSync(MIGRATIONS).filter((f) => f.endsWith(".sql")).sort()) {
  await db.exec(readFileSync(MIGRATIONS + f, "utf8"));
}

const lab = "aaaaaaaa-0000-0000-0000-000000000001";
await db.exec(`insert into public.labs (id, name, report_email) values ('${lab}', 'Bench Lab', 'b@example.test')`);

// Realistic data: CASES cases, each with its 5 histopathology sections of
// CHARS characters of (made-up) text, plus two pending suggestions each.
const text = "x".repeat(CHARS);
const sugg = JSON.stringify([{ id: "a", current_text: "aa", suggested_text: "bb" }, { id: "b", current_text: "cc", suggested_text: "dd" }]);
console.log(`Seeding ${CASES} cases × 5 sections × ${CHARS} chars …`);
for (let i = 0; i < CASES; i++) {
  const { rows } = await db.query(
    `insert into public.cases (lab_id, biopsy_no, report_type, created_at) values ($1, $2, 'histopathology', now() - ($3 || ' minutes')::interval) returning id`,
    [lab, `B${i}/26`, String(i)]
  );
  const id = rows[0].id;
  // The create_case_sections trigger already made 5 empty sections; fill them.
  await db.query(`update public.case_sections set text = $1, suggestions = $2::jsonb where case_id = $3`, [text, sugg, id]);
}

const bytes = (rows) => Buffer.byteLength(JSON.stringify(rows), "utf8");
const time = async (label, fn) => {
  await fn(); // warm
  const runs = 5;
  const t0 = performance.now();
  let out;
  for (let i = 0; i < runs; i++) out = await fn();
  const ms = (performance.now() - t0) / runs;
  return { label, ms, rows: out.length, bytes: bytes(out) };
};

// OLD: the embed query (what loadCaseRows did before).
const oldQuery = async () =>
  (await db.query(`
    select c.*,
      coalesce(json_agg(json_build_object('text', s.text, 'suggestions', s.suggestions)) filter (where s.id is not null), '[]') as case_sections
    from public.cases c left join public.case_sections s on s.case_id = c.id
    where c.lab_id = $1 group by c.id order by c.created_at desc limit 500`, [lab])).rows;

// NEW: the list_cases function (counts only).
const newQuery = async () => (await db.query(`select * from public.list_cases($1)`, [lab])).rows;

const before = await time("OLD embed (text + suggestions)", oldQuery);
const after = await time("NEW list_cases (counts only)", newQuery);

const fmt = (b) => (b > 1e6 ? `${(b / 1e6).toFixed(2)} MB` : `${(b / 1e3).toFixed(1)} KB`);
console.log(`\n${"query".padEnd(34)} ${"rows".padStart(5)} ${"payload".padStart(10)} ${"time".padStart(9)}`);
for (const r of [before, after]) {
  console.log(`${r.label.padEnd(34)} ${String(r.rows).padStart(5)} ${fmt(r.bytes).padStart(10)} ${(r.ms.toFixed(1) + " ms").padStart(9)}`);
}
console.log(`\npayload: ${(before.bytes / after.bytes).toFixed(0)}× smaller · time: ${(before.ms / after.ms).toFixed(1)}× faster (in-memory; network latency scales with payload, so the real-world win is larger)`);
