-- OpenDesk: pipeline v2. Run after 20261205000000_heading_words.sql.
--
--  1. Report types as configuration: report_types + report_type_sections
--     (seeded from config/report-types/), cases.report_type, and triggers
--     that check section keys against the case's report type instead of a
--     fixed list.
--  2. case_sections: suggestions, auto_changes, check_source.
--  3. suggestion_feedback: what doctors accepted or rejected (no patient
--     information), for learning.
--  4. ai_usage: the 'segmenter' step.
--  5. Save functions: apply_dictation and create_case_from_dictation save
--     the new columns; edit_section updates check_source; new
--     save_suggestion_outcome for accepting/rejecting a suggestion.
--
-- Safe to re-run: every statement checks before it creates, adds or drops.
-- If you re-run an older migration, re-run every later one after it, in
-- order, so the newest version of each function and policy wins.

-- ---------------------------------------------------------------------------
-- 1. Report types
-- ---------------------------------------------------------------------------

create table if not exists public.report_types (
  id text primary key,
  name text not null,
  -- Sections that must all have text for a case to be 'to_review'.
  review_sections text[] not null default '{}'
);

create table if not exists public.report_type_sections (
  report_type text not null references public.report_types (id) on delete cascade,
  section_key text not null check (section_key ~ '^[a-z][a-z0-9_]*$'),
  label text not null,
  position integer not null,
  primary key (report_type, section_key)
);

-- Keep in step with config/report-types/histopathology.ts
-- (npm run test:checks compares them).
insert into public.report_types (id, name, review_sections) values
  ('histopathology', 'Histopathology', array['microscopy', 'diagnosis'])
on conflict (id) do nothing;

insert into public.report_type_sections (report_type, section_key, label, position) values
  ('histopathology', 'clinical_details', 'Clinical details', 1),
  ('histopathology', 'nature_of_specimen', 'Nature of specimen', 2),
  ('histopathology', 'macroscopy', 'Macroscopy', 3),
  ('histopathology', 'microscopy', 'Microscopy', 4),
  ('histopathology', 'diagnosis', 'Diagnosis', 5)
on conflict (report_type, section_key) do nothing;

alter table public.report_types enable row level security;
alter table public.report_type_sections enable row level security;
drop policy if exists "Anyone logged in can read report types" on public.report_types;
create policy "Anyone logged in can read report types"
  on public.report_types for select to authenticated using (true);
drop policy if exists "Anyone logged in can read report type sections" on public.report_type_sections;
create policy "Anyone logged in can read report type sections"
  on public.report_type_sections for select to authenticated using (true);
-- No write policies: report types change only through migrations.

alter table public.cases add column if not exists report_type text not null default 'histopathology'
  references public.report_types (id);
alter table public.section_templates add column if not exists report_type text not null default 'histopathology'
  references public.report_types (id);

-- Remove the old fixed lists of section keys (whatever their names).
do $$
declare
  r record;
begin
  for r in
    select c.conrelid::regclass as tbl, c.conname
    from pg_constraint c
    where c.contype = 'c'
      and c.conrelid in ('public.case_sections'::regclass, 'public.section_templates'::regclass,
                         'public.unplaced_text'::regclass)
      and pg_get_constraintdef(c.oid) like '%clinical_details%'
  loop
    execute format('alter table %s drop constraint %I', r.tbl, r.conname);
  end loop;
end;
$$;

create or replace function public.is_report_section(p_report_type text, p_section_key text)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (
    select 1 from public.report_type_sections
    where report_type = p_report_type and section_key = p_section_key
  );
$$;

-- case_sections.section_key must be a section of the case's report type.
create or replace function public.check_case_section_key()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  if not public.is_report_section((select report_type from public.cases where id = new.case_id), new.section_key) then
    raise exception 'Section "%" is not part of this case''s report type', new.section_key using errcode = '23514';
  end if;
  return new;
end;
$$;

drop trigger if exists case_sections_check_key on public.case_sections;
create trigger case_sections_check_key
  before insert or update of section_key, case_id on public.case_sections
  for each row execute function public.check_case_section_key();

create or replace function public.check_template_section_key()
returns trigger
language plpgsql
as $$
begin
  if not public.is_report_section(new.report_type, new.section_key) then
    raise exception 'Section "%" is not part of report type "%"', new.section_key, new.report_type using errcode = '23514';
  end if;
  return new;
end;
$$;

drop trigger if exists section_templates_check_key on public.section_templates;
create trigger section_templates_check_key
  before insert or update of section_key, report_type on public.section_templates
  for each row execute function public.check_template_section_key();

create or replace function public.check_unplaced_section_keys()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v_type text := (select report_type from public.cases where id = new.case_id);
begin
  if new.moved_to is not null and not public.is_report_section(v_type, new.moved_to) then
    raise exception 'Section "%" is not part of this case''s report type', new.moved_to using errcode = '23514';
  end if;
  if new.likely_section is not null and not public.is_report_section(v_type, new.likely_section) then
    new.likely_section := null; -- only a hint
  end if;
  return new;
end;
$$;

drop trigger if exists unplaced_text_check_keys on public.unplaced_text;
create trigger unplaced_text_check_keys
  before insert or update on public.unplaced_text
  for each row execute function public.check_unplaced_section_keys();

-- A case's report type can't change once it exists (its sections depend on it).
create or replace function public.forbid_report_type_change()
returns trigger
language plpgsql
as $$
begin
  if new.report_type is distinct from old.report_type then
    raise exception 'A case''s report type can''t be changed' using errcode = '42501';
  end if;
  return new;
end;
$$;

drop trigger if exists cases_report_type_fixed on public.cases;
create trigger cases_report_type_fixed
  before update of report_type on public.cases
  for each row execute function public.forbid_report_type_change();

-- New cases get their report type's sections (was a fixed list of 5).
create or replace function public.create_case_sections()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  insert into public.case_sections (case_id, section_key, last_edited_by)
  select new.id, section_key, new.created_by
  from public.report_type_sections
  where report_type = new.report_type
  order by position;
  return new;
end;
$$;

-- ---------------------------------------------------------------------------
-- 2. Suggestions on sections
-- ---------------------------------------------------------------------------

alter table public.case_sections
  add column if not exists suggestions jsonb not null default '[]'::jsonb check (jsonb_typeof(suggestions) = 'array'),
  add column if not exists auto_changes jsonb not null default '[]'::jsonb check (jsonb_typeof(auto_changes) = 'array'),
  -- What the code checks compare the text with: the dictation, updated by
  -- accepted suggestions and typed edits.
  add column if not exists check_source text;

-- ---------------------------------------------------------------------------
-- 3. Suggestion feedback (append-only; no patient information)
-- ---------------------------------------------------------------------------

create table if not exists public.suggestion_feedback (
  id uuid primary key default gen_random_uuid(),
  lab_id uuid not null references public.labs (id) on delete cascade,
  report_type text not null references public.report_types (id),
  kind text not null check (kind in ('possible_mishearing', 'term', 'placement', 'template_blank')),
  heard_text text not null check (char_length(heard_text) <= 500),
  suggested_text text not null check (char_length(suggested_text) <= 500),
  final_text text check (char_length(final_text) <= 500),
  accepted boolean not null,
  created_by uuid references auth.users (id),
  created_at timestamptz not null default now()
);

create index if not exists suggestion_feedback_lab_idx on public.suggestion_feedback (lab_id, report_type, created_at desc);

alter table public.suggestion_feedback enable row level security;

drop policy if exists "Members can view their lab's suggestion feedback" on public.suggestion_feedback;
create policy "Members can view their lab's suggestion feedback"
  on public.suggestion_feedback for select to authenticated
  using (public.is_lab_member(lab_id));

drop policy if exists "Members can add suggestion feedback as themselves" on public.suggestion_feedback;
create policy "Members can add suggestion feedback as themselves"
  on public.suggestion_feedback for insert to authenticated
  with check (public.is_lab_member(lab_id) and created_by = auth.uid());

drop trigger if exists suggestion_feedback_append_only on public.suggestion_feedback;
create trigger suggestion_feedback_append_only
  before update or delete on public.suggestion_feedback
  for each row execute function public.forbid_audit_change();

-- ---------------------------------------------------------------------------
-- 4. ai_usage: the Segmenter step ('splitter' kept for older rows)
-- ---------------------------------------------------------------------------

do $$
declare
  r record;
begin
  for r in
    select conname from pg_constraint
    where conrelid = 'public.ai_usage'::regclass and contype = 'c'
      and pg_get_constraintdef(oid) like '%splitter%'
  loop
    execute format('alter table public.ai_usage drop constraint %I', r.conname);
  end loop;
end;
$$;

alter table public.ai_usage drop constraint if exists ai_usage_step_check;
alter table public.ai_usage add constraint ai_usage_step_check
  check (step in ('transcription', 'splitter', 'segmenter', 'cleaner', 'checker'));

-- ---------------------------------------------------------------------------
-- 5. Save functions
-- ---------------------------------------------------------------------------

-- Saves one dictation's results into a case (now with suggestions,
-- auto_changes and check_source; status from the report type).
--   p_sections: [{ section_key, expected_text, text, raw_transcript,
--                  check_source, suggestions, auto_changes, ai_flags,
--                  check_issues, needs_review, edited_text? }]
--     edited_text: the doctor's correction of the AI text (confirm-new);
--     saved as a 'manual_edit' entry, and it becomes the check source.
--     suggestions must already point at the final text.
create or replace function public.apply_dictation(
  p_case_id uuid,
  p_sections jsonb,
  p_unplaced jsonb default '[]',
  p_resolve_unplaced uuid default null
)
returns text
language plpgsql
security invoker
set search_path = public
as $$
declare
  s jsonb;
  v_id uuid;
  v_old text;
  v_text text;
  v_edited text;
  v_status text;
  v_type text;
  v_review text[];
  v_rows integer;
begin
  if auth.uid() is null then
    raise exception 'Not logged in' using errcode = '42501';
  end if;

  for s in select value from jsonb_array_elements(coalesce(p_sections, '[]'::jsonb)) loop
    -- FOR UPDATE only finds the row if the user may also update it.
    select id, text into v_id, v_old
    from public.case_sections
    where case_id = p_case_id and section_key = s->>'section_key'
    for update;
    if not found then
      raise exception 'You can''t edit the % section of this case', s->>'section_key'
        using errcode = '42501';
    end if;
    if v_old is distinct from coalesce(s->>'expected_text', '') then
      raise exception 'The % section changed while you were dictating. Please dictate again.', s->>'section_key'
        using errcode = 'OD409';
    end if;

    v_text := coalesce(s->>'text', '');
    v_edited := s->>'edited_text';
    update public.case_sections set
      text = v_text,
      raw_transcript = s->>'raw_transcript',
      check_source = coalesce(s->>'check_source', v_text),
      suggestions = coalesce(s->'suggestions', '[]'::jsonb),
      auto_changes = coalesce(s->'auto_changes', '[]'::jsonb),
      ai_flags = coalesce(s->'ai_flags', '[]'::jsonb),
      check_issues = coalesce(s->'check_issues', '[]'::jsonb),
      needs_review = coalesce((s->>'needs_review')::boolean, false),
      reviewed_by = null,
      last_edited_by = auth.uid(),
      last_edited_at = now()
    where id = v_id;

    insert into public.section_history (section_id, source, raw_transcript, text_before, text_after, edited_by)
    values (v_id, 'dictation', s->>'raw_transcript', v_old, v_text, auth.uid());

    if v_edited is not null and v_edited is distinct from v_text then
      update public.case_sections set text = v_edited, check_source = v_edited, last_edited_at = now() where id = v_id;
      insert into public.section_history (section_id, source, raw_transcript, text_before, text_after, edited_by)
      values (v_id, 'manual_edit', null, v_text, v_edited, auth.uid());
    end if;
  end loop;

  -- likely_section is checked (and dropped if not a section) by a trigger.
  insert into public.unplaced_text (case_id, text, reason, likely_section, created_by)
  select p_case_id, btrim(u->>'text'), coalesce(nullif(u->>'reason', ''), 'not placed'),
    nullif(u->>'likely_section', ''), auth.uid()
  from jsonb_array_elements(coalesce(p_unplaced, '[]'::jsonb)) as u
  where coalesce(btrim(u->>'text'), '') <> '';

  if p_resolve_unplaced is not null then
    update public.unplaced_text
    set resolution = 'moved', moved_to = p_sections->0->>'section_key', resolved_by = auth.uid(), resolved_at = now()
    where id = p_resolve_unplaced and case_id = p_case_id and resolution is null;
    get diagnostics v_rows = row_count;
    if v_rows = 0 then
      raise exception 'That text was already moved or dismissed' using errcode = 'OD409';
    end if;
  end if;

  v_status := public.refresh_case_status(p_case_id);
  return v_status;
end;
$$;

-- Status: never change a sent case. Otherwise 'to_review' once every one of
-- the report type's review_sections has text, else 'pending_micro'.
create or replace function public.refresh_case_status(p_case_id uuid)
returns text
language plpgsql
security invoker
set search_path = public
as $$
declare
  v_status text;
  v_review text[];
begin
  select c.status, t.review_sections into v_status, v_review
  from public.cases c join public.report_types t on t.id = c.report_type
  where c.id = p_case_id;
  if v_status is null or v_status = 'sent' then
    return v_status;
  end if;
  v_status := case
    when not exists (
      select 1 from unnest(v_review) as k
      where not exists (select 1 from public.case_sections
                        where case_id = p_case_id and section_key = k and btrim(text) <> ''))
    then 'to_review' else 'pending_micro' end;
  update public.cases set status = v_status where id = p_case_id;
  return v_status;
end;
$$;

-- Creates a case of a report type from a confirmed new-case dictation.
drop function if exists public.create_case_from_dictation(uuid, text, text, jsonb, jsonb);
create or replace function public.create_case_from_dictation(
  p_lab_id uuid,
  p_biopsy_no text,
  p_specimen_label text,
  p_sections jsonb,
  p_unplaced jsonb default '[]',
  p_report_type text default 'histopathology'
)
returns uuid
language plpgsql
security invoker
set search_path = public
as $$
declare
  v_case_id uuid;
begin
  if coalesce(btrim(p_biopsy_no), '') = '' then
    raise exception 'A biopsy number is required' using errcode = '22023';
  end if;
  insert into public.cases (lab_id, biopsy_no, specimen_label, created_by, report_type)
  values (p_lab_id, btrim(p_biopsy_no), nullif(btrim(p_specimen_label), ''), auth.uid(), p_report_type)
  returning id into v_case_id;
  perform public.apply_dictation(v_case_id, p_sections, p_unplaced, null);
  return v_case_id;
end;
$$;

-- A typed edit is the doctor's own text: it becomes the check source.
create or replace function public.edit_section(
  p_section_id uuid,
  p_text text default null,
  p_reviewed boolean default false
)
returns void
language plpgsql
security invoker
set search_path = public
as $$
declare
  v_old text;
  v_lab uuid;
begin
  if auth.uid() is null then
    raise exception 'Not logged in' using errcode = '42501';
  end if;
  select s.text, c.lab_id into v_old, v_lab
  from public.case_sections s join public.cases c on c.id = s.case_id
  where s.id = p_section_id
  for update of s;
  if not found then
    raise exception 'You can''t edit this section' using errcode = '42501';
  end if;

  if p_text is not null and p_text is distinct from v_old then
    update public.case_sections
    set text = p_text, check_source = p_text, last_edited_by = auth.uid(), last_edited_at = now()
    where id = p_section_id;
    insert into public.section_history (section_id, source, raw_transcript, text_before, text_after, edited_by)
    values (p_section_id, 'manual_edit', null, v_old, p_text, auth.uid());
  end if;

  if p_reviewed then
    if coalesce(public.lab_role(v_lab), '') not in ('doctor', 'admin') then
      raise exception 'Only a doctor can mark a section as checked' using errcode = '42501';
    end if;
    update public.case_sections
    set needs_review = false, reviewed_by = auth.uid()
    where id = p_section_id;
  end if;
end;
$$;

-- Saves the outcome of accepting or rejecting one suggestion, in one go:
-- the changed sections (one, or two when text is moved), section history
-- for text changes, and the feedback row.
--   p_sections: [{ section_key, expected_text, text, suggestions,
--                  check_source, check_issues, needs_review }]
--   p_feedback: { kind, heard_text, suggested_text, final_text, accepted }
create or replace function public.save_suggestion_outcome(
  p_case_id uuid,
  p_sections jsonb,
  p_feedback jsonb
)
returns text
language plpgsql
security invoker
set search_path = public
as $$
declare
  s jsonb;
  v_id uuid;
  v_old text;
  v_text text;
  v_lab uuid;
  v_type text;
begin
  if auth.uid() is null then
    raise exception 'Not logged in' using errcode = '42501';
  end if;
  select lab_id, report_type into v_lab, v_type from public.cases where id = p_case_id;
  if v_lab is null then
    raise exception 'Case not found' using errcode = '42501';
  end if;

  for s in select value from jsonb_array_elements(coalesce(p_sections, '[]'::jsonb)) loop
    select id, text into v_id, v_old
    from public.case_sections
    where case_id = p_case_id and section_key = s->>'section_key'
    for update;
    if not found then
      raise exception 'You can''t edit the % section of this case', s->>'section_key' using errcode = '42501';
    end if;
    if v_old is distinct from coalesce(s->>'expected_text', '') then
      raise exception 'The % section changed meanwhile. Please try again.', s->>'section_key' using errcode = 'OD409';
    end if;

    v_text := coalesce(s->>'text', v_old);
    update public.case_sections set
      text = v_text,
      suggestions = coalesce(s->'suggestions', '[]'::jsonb),
      check_source = s->>'check_source',
      check_issues = coalesce(s->'check_issues', check_issues),
      needs_review = coalesce((s->>'needs_review')::boolean, needs_review),
      last_edited_by = case when v_text is distinct from v_old then auth.uid() else last_edited_by end,
      last_edited_at = case when v_text is distinct from v_old then now() else last_edited_at end
    where id = v_id;

    if v_text is distinct from v_old then
      insert into public.section_history (section_id, source, raw_transcript, text_before, text_after, edited_by)
      values (v_id, 'manual_edit', null, v_old, v_text, auth.uid());
    end if;
  end loop;

  insert into public.suggestion_feedback
    (lab_id, report_type, kind, heard_text, suggested_text, final_text, accepted, created_by)
  values (
    v_lab, v_type, p_feedback->>'kind',
    left(coalesce(p_feedback->>'heard_text', ''), 500),
    left(coalesce(p_feedback->>'suggested_text', ''), 500),
    left(p_feedback->>'final_text', 500),
    coalesce((p_feedback->>'accepted')::boolean, false),
    auth.uid()
  );

  return public.refresh_case_status(p_case_id);
end;
$$;

revoke execute on function public.create_case_from_dictation(uuid, text, text, jsonb, jsonb, text) from public, anon;
revoke execute on function public.save_suggestion_outcome(uuid, jsonb, jsonb) from public, anon;
revoke execute on function public.refresh_case_status(uuid) from public, anon;
grant execute on function public.create_case_from_dictation(uuid, text, text, jsonb, jsonb, text) to authenticated;
grant execute on function public.save_suggestion_outcome(uuid, jsonb, jsonb) to authenticated;
grant execute on function public.refresh_case_status(uuid) to authenticated;
