// Seeds the first lab, "DAD Lab", with its report email, starter glossary
// and first admin.
//
//   npm run seed              create the lab (or update it if it exists)
//                             and make SEED_ADMIN_EMAIL its admin
//   npm run seed -- --dry-run print what would be written, touch nothing
//
// Reads from .env.local:
//   NEXT_PUBLIC_SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY,
//   SEED_REPORT_EMAIL, SEED_ADMIN_EMAIL
//
// The admin must already have signed up. The glossary comes from the code
// block under "Starter glossary" in histo-ai-prompts.md, so that file stays
// the single source of truth. Run it after the migration in
// supabase/migrations/.

import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { createClient } from "@supabase/supabase-js";

const LAB_NAME = "DAD Lab";
const dryRun = process.argv.includes("--dry-run");

function fail(message) {
  console.error(`seed: ${message}`);
  process.exit(1);
}

function parseStarterGlossary(markdown) {
  const heading = markdown.search(/^#+ .*Starter glossary.*$/im);
  if (heading === -1) fail('no "Starter glossary" heading found in histo-ai-prompts.md');

  const block = markdown.slice(heading).match(/```[^\n]*\n([\s\S]*?)```/);
  if (!block) fail('no code block found under the "Starter glossary" heading');

  const terms = [...new Set(block[1].split(/\r?\n/).map((t) => t.trim()).filter(Boolean))];
  if (terms.length === 0) fail("the Starter glossary is empty");
  return terms;
}

function requireEmail(name) {
  const value = (process.env[name] || "").trim();
  if (!value) fail(`set ${name} in .env.local`);
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value)) fail(`${name} doesn't look like an email address`);
  return value;
}

const promptsPath = fileURLToPath(new URL("../histo-ai-prompts.md", import.meta.url));
const glossary = parseStarterGlossary(readFileSync(promptsPath, "utf8"));
const reportEmail = requireEmail("SEED_REPORT_EMAIL");
const adminEmail = requireEmail("SEED_ADMIN_EMAIL");

if (dryRun) {
  console.log(`Would seed "${LAB_NAME}" with report_email ${reportEmail}, admin ${adminEmail}, and ${glossary.length} glossary terms:`);
  console.log(glossary.map((t) => `  ${t}`).join("\n"));
  process.exit(0);
}

const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
const serviceRoleKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
if (!url || !serviceRoleKey) fail("set NEXT_PUBLIC_SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY in .env.local");

const supabase = createClient(url, serviceRoleKey, {
  auth: { autoRefreshToken: false, persistSession: false },
});

// 1. Find the admin first, so nothing is written if they haven't signed up.
async function findUserByEmail(email) {
  const wanted = email.toLowerCase();
  for (let page = 1; ; page++) {
    const { data, error } = await supabase.auth.admin.listUsers({ page, perPage: 1000 });
    if (error) fail(`couldn't list users: ${error.message}`);
    const match = data.users.find((u) => (u.email || "").toLowerCase() === wanted);
    if (match) return match;
    if (data.users.length < 1000) return null;
  }
}

const admin = await findUserByEmail(adminEmail);
if (!admin) {
  fail(
    `no user with the email ${adminEmail} exists yet.\n` +
      `      Sign up first (Supabase Dashboard > Authentication > Users > Add user,\n` +
      `      or the app's sign-up once it has one), then run \`npm run seed\` again.`
  );
}

// 2. Create or update the lab. labs.name isn't unique, so look it up first:
//    running this twice updates the one lab instead of creating a second.
const { data: existing, error: findError } = await supabase.from("labs").select("id").eq("name", LAB_NAME);
if (findError) fail(`couldn't read labs (has the migration been run?): ${findError.message}`);
if (existing.length > 1) fail(`found ${existing.length} labs named "${LAB_NAME}"; fix that by hand first`);

const values = { name: LAB_NAME, report_email: reportEmail, glossary, biopsy_pattern: "^B\\d{3,5}/\\d{2}$" };
const { data: lab, error: labError } = existing.length
  ? await supabase.from("labs").update(values).eq("id", existing[0].id).select("id").single()
  : await supabase.from("labs").insert(values).select("id").single();
if (labError) fail(labError.message);

// 3. Make the user its admin (re-running keeps them admin).
const fullName = admin.user_metadata?.full_name ?? null;
const { error: memberError } = await supabase
  .from("lab_members")
  .upsert({ lab_id: lab.id, user_id: admin.id, role: "admin", full_name: fullName }, { onConflict: "lab_id,user_id" });
if (memberError) fail(`couldn't add ${adminEmail} as admin: ${memberError.message}`);

// 4. The two example templates, if the lab doesn't have them yet (the same
//    ones the 20261202 migration adds; edits made since are kept).
const exampleTemplates = [
  {
    name: "Routine gall bladder (example)",
    trigger_phrases: ["routine gall bladder"],
    section_key: "macroscopy",
    body: "Gall bladder measuring [length] × [width] cm. Serosa is [serosa]. Wall thickness [wall thickness] cm. Mucosa is [mucosa]. [calculi].",
  },
  {
    name: "Routine appendix (example)",
    trigger_phrases: ["routine appendix"],
    section_key: "macroscopy",
    body: "Appendix measuring [length] cm in length and [diameter] cm in diameter. Serosa is [serosa]. Cut section shows [cut section].",
  },
];
const { error: templateError } = await supabase
  .from("section_templates")
  .upsert(exampleTemplates.map((t) => ({ ...t, lab_id: lab.id })), { onConflict: "lab_id,name", ignoreDuplicates: true });
if (templateError) fail(`couldn't add the example templates: ${templateError.message}`);

console.log(
  `${existing.length ? "Updated" : "Created"} "${LAB_NAME}" (${lab.id}) with ${glossary.length} glossary terms; ${adminEmail} is its admin.`
);
