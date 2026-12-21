-- OpenDesk: peripheral blood smear report type + the per-lab settings the
-- sample picker and smear reports need. Run after 20261219000000_weekly_stats.sql.
--
--  1. A second report type, 'peripheral_smear', with its sections
--     (seeded to match config/report-types/peripheral_smear.ts; the seed is
--     checked against the config by `npm run test:checks`).
--  2. labs settings used across report types:
--       section_labels       jsonb   per-lab label overrides (doctor/admin)
--       hidden_report_types   text[]  types hidden from the sample picker (admin)
--       type_settings         jsonb   per-type lab settings, e.g. smear year
--                                      digits and note-on-abnormal (admin)
--  3. lab_standard_phrases: a lab's canonical wordings (e.g. the normal-smear
--     sentences), with set/delete functions (doctor/admin only). The pipeline
--     may swap a dictated sentence for a standard phrase ONLY when it means
--     exactly the same; safety for that lives in the app, not here.
--
-- The sample number ("P Smear No.", e.g. PBF 361/26) is the case's existing
-- biopsy_no column, shown with a per-type, per-lab label — not a new section.
--
-- Safe to re-run: every statement checks before it creates, adds or drops.

-- ---------------------------------------------------------------------------
-- 1. The peripheral_smear report type
-- ---------------------------------------------------------------------------

-- Keep in step with config/report-types/peripheral_smear.ts
-- (npm run test:checks compares them).
insert into public.report_types (id, name, review_sections) values
  ('peripheral_smear', 'Peripheral smear', array['rbcs', 'wbcs', 'platelets', 'diagnosis'])
on conflict (id) do nothing;

insert into public.report_type_sections (report_type, section_key, label, position) values
  ('peripheral_smear', 'rbcs', 'RBCs', 1),
  ('peripheral_smear', 'wbcs', 'WBCs', 2),
  ('peripheral_smear', 'platelets', 'Platelets', 3),
  ('peripheral_smear', 'diagnosis', 'Diagnosis', 4),
  ('peripheral_smear', 'note', 'Note', 5)
on conflict (report_type, section_key) do nothing;

-- ---------------------------------------------------------------------------
-- 1b. Case-number uniqueness is per lab AND report type
-- ---------------------------------------------------------------------------
-- Doctors don't always say the prefix, so a smear "361/26" and a biopsy
-- "361/26" are different cases and may both exist. Widening (lab_id, biopsy_no)
-- to (lab_id, report_type, biopsy_no) only relaxes the old rule: existing rows
-- are all report_type 'histopathology', so each stays unique within
-- histopathology exactly as before. The case list search still finds a number
-- across both types and shows the type label.
alter table public.cases drop constraint if exists cases_lab_id_biopsy_no_key;
alter table public.cases drop constraint if exists cases_lab_report_type_biopsy_no_key;
alter table public.cases add constraint cases_lab_report_type_biopsy_no_key
  unique (lab_id, report_type, biopsy_no);

-- ---------------------------------------------------------------------------
-- 2. Cross-report-type lab settings
-- ---------------------------------------------------------------------------

alter table public.labs
  add column if not exists section_labels jsonb not null default '{}'::jsonb,
  add column if not exists hidden_report_types text[] not null default '{}',
  add column if not exists type_settings jsonb not null default '{}'::jsonb;

-- section_labels / type_settings must be JSON objects.
alter table public.labs drop constraint if exists labs_section_labels_object;
alter table public.labs add constraint labs_section_labels_object
  check (jsonb_typeof(section_labels) = 'object');
alter table public.labs drop constraint if exists labs_type_settings_object;
alter table public.labs add constraint labs_type_settings_object
  check (jsonb_typeof(type_settings) = 'object');

-- Who may change which lab setting (extends the guard from
-- 20261213000000_internal_console.sql with the new columns).
-- OpenDesk only: status, plan, case_limit, trial_ends_at, city, report_header.
-- Admin only: name, report_email, biopsy_pattern, match_decimals, heading_words,
--             hidden_report_types, type_settings.
-- Doctor/admin: glossary, test_biopsy_numbers, section_labels.
create or replace function public.guard_report_email()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v_role text;
begin
  if auth.uid() is null then
    return new;
  end if;

  if (new.status is distinct from old.status
      or new.plan is distinct from old.plan
      or new.case_limit is distinct from old.case_limit
      or new.trial_ends_at is distinct from old.trial_ends_at
      or new.city is distinct from old.city
      or new.report_header is distinct from old.report_header)
     and not public.is_platform_staff() then
    raise exception 'Only OpenDesk can change the plan, status or report header' using errcode = '42501';
  end if;
  if public.is_platform_staff() then
    return new; -- OpenDesk staff (through the console's functions)
  end if;

  v_role := coalesce(public.lab_role(old.id), '');

  if (new.name is distinct from old.name
      or new.report_email is distinct from old.report_email
      or new.biopsy_pattern is distinct from old.biopsy_pattern
      or new.match_decimals is distinct from old.match_decimals
      or new.heading_words is distinct from old.heading_words
      or new.hidden_report_types is distinct from old.hidden_report_types
      or new.type_settings is distinct from old.type_settings)
     and v_role <> 'admin' then
    raise exception 'Only a lab admin can change the lab''s settings' using errcode = '42501';
  end if;

  if new.glossary is distinct from old.glossary and v_role not in ('doctor', 'admin') then
    raise exception 'Only doctors and admins can change the glossary' using errcode = '42501';
  end if;

  if new.test_biopsy_numbers is distinct from old.test_biopsy_numbers and v_role not in ('doctor', 'admin') then
    raise exception 'Only doctors and admins can change the test biopsy numbers' using errcode = '42501';
  end if;

  if new.section_labels is distinct from old.section_labels and v_role not in ('doctor', 'admin') then
    raise exception 'Only doctors and admins can change the section labels' using errcode = '42501';
  end if;

  return new;
end;
$$;

-- ---------------------------------------------------------------------------
-- 3. lab_standard_phrases: a lab's canonical wordings
-- ---------------------------------------------------------------------------

create table if not exists public.lab_standard_phrases (
  id uuid primary key default gen_random_uuid(),
  lab_id uuid not null references public.labs (id) on delete cascade,
  report_type text not null references public.report_types (id),
  -- null = the phrase can apply in any section of this report type.
  section_key text,
  text text not null check (char_length(btrim(text)) between 1 and 500),
  created_by uuid references auth.users (id),
  created_at timestamptz not null default now()
);

create index if not exists lab_standard_phrases_idx
  on public.lab_standard_phrases (lab_id, report_type);
-- One copy of a phrase per section (case-insensitive).
create unique index if not exists lab_standard_phrases_unique
  on public.lab_standard_phrases (lab_id, report_type, coalesce(section_key, ''), lower(btrim(text)));

alter table public.lab_standard_phrases enable row level security;

drop policy if exists "Members can view standard phrases" on public.lab_standard_phrases;
create policy "Members can view standard phrases"
  on public.lab_standard_phrases for select to authenticated
  using (public.is_lab_member(lab_id));
-- All writes go through the functions below (doctor/admin only).

create or replace function public.set_standard_phrase(
  p_lab_id uuid,
  p_report_type text,
  p_section_key text,
  p_text text
)
returns uuid
language plpgsql
security definer
set search_path = public
as $$
declare
  v_id uuid;
begin
  if auth.uid() is null then
    raise exception 'Not logged in' using errcode = '42501';
  end if;
  if coalesce(public.lab_role(p_lab_id), '') not in ('doctor', 'admin') then
    raise exception 'Only a doctor or admin can change standard phrases' using errcode = '42501';
  end if;
  if coalesce(btrim(p_text), '') = '' then
    raise exception 'A standard phrase needs some text' using errcode = '22023';
  end if;
  if p_section_key is not null
     and not public.is_report_section(p_report_type, p_section_key) then
    raise exception 'Section "%" is not part of report type "%"', p_section_key, p_report_type using errcode = '23514';
  end if;

  insert into public.lab_standard_phrases (lab_id, report_type, section_key, text, created_by)
  values (p_lab_id, p_report_type, nullif(btrim(p_section_key), ''), btrim(p_text), auth.uid())
  on conflict (lab_id, report_type, coalesce(section_key, ''), lower(btrim(text)))
  do update set text = excluded.text
  returning id into v_id;

  return v_id;
end;
$$;

create or replace function public.delete_standard_phrase(p_id uuid)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_lab uuid;
begin
  if auth.uid() is null then
    raise exception 'Not logged in' using errcode = '42501';
  end if;
  select lab_id into v_lab from public.lab_standard_phrases where id = p_id;
  if v_lab is null then
    return;
  end if;
  if coalesce(public.lab_role(v_lab), '') not in ('doctor', 'admin') then
    raise exception 'Only a doctor or admin can remove standard phrases' using errcode = '42501';
  end if;
  delete from public.lab_standard_phrases where id = p_id;
end;
$$;

revoke execute on function public.set_standard_phrase(uuid, text, text, text) from public, anon;
revoke execute on function public.delete_standard_phrase(uuid) from public, anon;
grant execute on function public.set_standard_phrase(uuid, text, text, text) to authenticated;
grant execute on function public.delete_standard_phrase(uuid) to authenticated;

-- ---------------------------------------------------------------------------
-- 4. Count each report type separately in the internal console
-- ---------------------------------------------------------------------------
-- Extends internal_lab_detail (from 20261213000000_internal_console.sql) with
-- this month's case count broken down by report type, so staff and billing see
-- smears counted apart from histopathology. Everything else is unchanged.
create or replace function public.internal_lab_detail(p_lab_id uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = public, auth
as $$
declare
  l public.labs%rowtype;
begin
  perform public.require_platform_staff();
  select * into l from public.labs where id = p_lab_id;
  if not found then
    raise exception 'Lab not found' using errcode = '22023';
  end if;
  return jsonb_build_object(
    'lab', jsonb_build_object(
      'id', l.id, 'name', l.name, 'city', l.city, 'status', l.status, 'plan', l.plan, 'case_limit', l.case_limit,
      'trial_ends_at', l.trial_ends_at, 'report_header', l.report_header, 'report_email', l.report_email,
      'biopsy_pattern', l.biopsy_pattern, 'test_biopsy_numbers', l.test_biopsy_numbers, 'created_at', l.created_at,
      'glossary_terms', coalesce(array_length(l.glossary, 1), 0),
      'templates', (select count(*) from public.section_templates t where t.lab_id = l.id)),
    'members', coalesce((
      select jsonb_agg(jsonb_build_object(
        'user_id', m.user_id, 'full_name', m.full_name, 'role', m.role, 'email', u.email,
        'invited_at', m.invited_at, 'accepted_at', m.accepted_at, 'first_login_at', m.first_login_at,
        'last_sign_in_at', u.last_sign_in_at, 'deactivated_at', m.deactivated_at) order by m.full_name nulls last, u.email)
      from public.lab_members m left join auth.users u on u.id = m.user_id
      where m.lab_id = l.id), '[]'::jsonb),
    'checklist', jsonb_build_object(
      'invited', (select min(m.invited_at) from public.lab_members m where m.lab_id = l.id),
      'first_login', (select min(m.first_login_at) from public.lab_members m where m.lab_id = l.id),
      'first_dictation', (select min(u.created_at) from public.ai_usage u where u.lab_id = l.id and u.step = 'transcription'),
      'first_approved', (select min(c.approved_at) from public.cases c where c.lab_id = l.id and not c.is_test),
      'first_email', (select min(e.sent_at) from public.email_log e join public.cases c on c.id = e.case_id where c.lab_id = l.id and not e.is_test)),
    'cases_this_month_by_type', coalesce((
      select jsonb_agg(jsonb_build_object('report_type', x.report_type, 'name', rt.name, 'cases', x.cases) order by x.cases desc, rt.name)
      from (
        select coalesce(c.report_type, 'histopathology') as report_type, count(*)::int as cases
        from public.cases c
        where c.lab_id = l.id and not c.is_test and c.created_at >= public.month_start_ist()
        group by coalesce(c.report_type, 'histopathology')) x
      left join public.report_types rt on rt.id = x.report_type), '[]'::jsonb),
    'support_access_until', (
      select max(g.expires_at) from public.support_access_grants g
      where g.lab_id = l.id and g.revoked_at is null and g.expires_at > now())
  );
end;
$$;
