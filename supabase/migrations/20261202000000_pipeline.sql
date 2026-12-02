-- OpenDesk: what the dictation pipeline needs in the database.
-- Run after 20261129000000_histo_initial.sql and 20261201000000_ai_usage.sql.
--
--  1. labs.biopsy_pattern
--  2. section_templates (+ two example templates for DAD Lab)
--  3. unplaced_text ("Not placed" box, kept as an audit record)
--  4. ai_usage: allow rows for a new-case draft that has no case yet
--  5. Functions the API calls, so each save happens all at once or not at all
--
-- Safe to re-run: every statement checks before it creates, adds or drops.
-- If you re-run an older migration, re-run every later one after it, in
-- order, so the newest version of each function and policy wins.

-- ---------------------------------------------------------------------------
-- 1. Biopsy number pattern
--
-- A regular expression the dictated biopsy number is compared with. A
-- mismatch is shown to the doctor; it doesn't block saving.
-- ---------------------------------------------------------------------------

alter table public.labs add column if not exists biopsy_pattern text;

update public.labs
set biopsy_pattern = '^B\d{3,5}/\d{2}$'
where name = 'DAD Lab' and biopsy_pattern is null;

-- ---------------------------------------------------------------------------
-- 2. Section templates
-- ---------------------------------------------------------------------------

create table if not exists public.section_templates (
  id uuid primary key default gen_random_uuid(),
  lab_id uuid not null references public.labs (id) on delete cascade,
  name text not null check (char_length(btrim(name)) between 1 and 100),
  trigger_phrases text[] not null default '{}',   -- what the doctor says to use it
  section_key text not null check (section_key in (
    'clinical_details', 'nature_of_specimen', 'macroscopy', 'microscopy', 'diagnosis'
  )),
  body text not null,                              -- with blanks like [length]
  created_by uuid references auth.users (id),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (lab_id, name)
);

alter table public.section_templates enable row level security;

drop policy if exists "Members can view their lab's templates" on public.section_templates;
create policy "Members can view their lab's templates"
  on public.section_templates for select to authenticated
  using (public.is_lab_member(lab_id));

drop policy if exists "Doctors and admins can create templates" on public.section_templates;
create policy "Doctors and admins can create templates"
  on public.section_templates for insert to authenticated
  with check (public.lab_role(lab_id) in ('doctor', 'admin') and created_by = auth.uid());

drop policy if exists "Doctors and admins can edit templates" on public.section_templates;
create policy "Doctors and admins can edit templates"
  on public.section_templates for update to authenticated
  using (public.lab_role(lab_id) in ('doctor', 'admin'))
  with check (public.lab_role(lab_id) in ('doctor', 'admin'));

drop policy if exists "Doctors and admins can delete templates" on public.section_templates;
create policy "Doctors and admins can delete templates"
  on public.section_templates for delete to authenticated
  using (public.lab_role(lab_id) in ('doctor', 'admin'));

-- Keep updated_at current, and created_by / created_at as they were.
create or replace function public.touch_section_template()
returns trigger
language plpgsql
as $$
begin
  new.updated_at := now();
  new.created_by := old.created_by;
  new.created_at := old.created_at;
  return new;
end;
$$;

drop trigger if exists section_templates_touch on public.section_templates;
create trigger section_templates_touch
  before update on public.section_templates
  for each row execute function public.touch_section_template();

-- Two examples for DAD Lab. Their names say "(example)" so nobody mistakes
-- them for the lab's own wording; edit or delete them on the Templates page.
insert into public.section_templates (lab_id, name, trigger_phrases, section_key, body)
select id, 'Routine gall bladder (example)', array['routine gall bladder'], 'macroscopy',
  'Gall bladder measuring [length] × [width] cm. Serosa is [serosa]. Wall thickness [wall thickness] cm. Mucosa is [mucosa]. [calculi].'
from public.labs where name = 'DAD Lab'
on conflict (lab_id, name) do nothing;

insert into public.section_templates (lab_id, name, trigger_phrases, section_key, body)
select id, 'Routine appendix (example)', array['routine appendix'], 'macroscopy',
  'Appendix measuring [length] cm in length and [diameter] cm in diameter. Serosa is [serosa]. Cut section shows [cut section].'
from public.labs where name = 'DAD Lab'
on conflict (lab_id, name) do nothing;

-- ---------------------------------------------------------------------------
-- 3. "Not placed" text
--
-- Dictated text the pipeline couldn't put in a section. A row is shown in
-- the "Not placed" box until a doctor moves it into a section or dismisses
-- it. Rows are never deleted or edited: moving or dismissing fills in
-- resolution / resolved_by / resolved_at, once, so the table is also the
-- audit trail of what was dismissed, by whom and when.
-- ---------------------------------------------------------------------------

create table if not exists public.unplaced_text (
  id uuid primary key default gen_random_uuid(),
  case_id uuid not null references public.cases (id) on delete cascade,
  text text not null check (char_length(btrim(text)) > 0),
  reason text not null,
  created_by uuid references auth.users (id),
  created_at timestamptz not null default now(),
  resolution text check (resolution in ('moved', 'dismissed')),
  moved_to text check (moved_to in (
    'clinical_details', 'nature_of_specimen', 'macroscopy', 'microscopy', 'diagnosis'
  )),
  resolved_by uuid references auth.users (id),
  resolved_at timestamptz,
  check ((resolution is null) = (resolved_at is null)),
  check (moved_to is null or resolution = 'moved'),
  check (resolution is distinct from 'moved' or moved_to is not null)
);

create index if not exists unplaced_text_case_id_idx on public.unplaced_text (case_id);

alter table public.unplaced_text enable row level security;

drop policy if exists "Members can view unplaced text" on public.unplaced_text;
create policy "Members can view unplaced text"
  on public.unplaced_text for select to authenticated
  using (public.is_case_member(case_id));

drop policy if exists "Members can add unplaced text as themselves" on public.unplaced_text;
create policy "Members can add unplaced text as themselves"
  on public.unplaced_text for insert to authenticated
  with check (public.can_edit_case_sections(case_id) and created_by = auth.uid());

drop policy if exists "Members can resolve unplaced text" on public.unplaced_text;
create policy "Members can resolve unplaced text"
  on public.unplaced_text for update to authenticated
  using (public.can_edit_case_sections(case_id))
  with check (public.can_edit_case_sections(case_id));

-- No delete, ever. An update may only resolve an unresolved row, once,
-- and change nothing else.
create or replace function public.guard_unplaced_text()
returns trigger
language plpgsql
as $$
begin
  if tg_op = 'DELETE' then
    raise exception 'unplaced_text is an audit trail: rows cannot be deleted';
  end if;
  if old.resolution is not null then
    raise exception 'This text was already moved or dismissed';
  end if;
  if new.resolution is null
     or new.case_id is distinct from old.case_id
     or new.text is distinct from old.text
     or new.reason is distinct from old.reason
     or new.created_by is distinct from old.created_by
     or new.created_at is distinct from old.created_at then
    raise exception 'Unplaced text can only be moved or dismissed';
  end if;
  -- Throwing dictated text away is the doctor's decision.
  if new.resolution = 'dismissed' and auth.uid() is not null
     and coalesce(public.lab_role((select lab_id from public.cases where id = old.case_id)), '')
         not in ('doctor', 'admin') then
    raise exception 'Only a doctor can dismiss text that was not placed' using errcode = '42501';
  end if;
  new.resolved_at := now();
  new.resolved_by := coalesce(auth.uid(), new.resolved_by);
  return new;
end;
$$;

drop trigger if exists unplaced_text_guard on public.unplaced_text;
create trigger unplaced_text_guard
  before update or delete on public.unplaced_text
  for each row execute function public.guard_unplaced_text();

-- ---------------------------------------------------------------------------
-- 4. ai_usage for drafts
--
-- A new-case dictation is paid for before the case exists. Its rows are
-- saved with lab_id and draft_id and no case_id. When the doctor confirms
-- the draft, the server fills in case_id, once. That is the only change
-- the table allows; still no other update and no delete.
-- ---------------------------------------------------------------------------

drop trigger if exists ai_usage_append_only on public.ai_usage;
drop policy if exists "Members can view their lab's AI usage" on public.ai_usage;

alter table public.ai_usage add column if not exists lab_id uuid references public.labs (id) on delete cascade;
-- On a re-run the guard trigger (created below) exists and would refuse
-- this update, so drop it first; it is created again further down.
drop trigger if exists ai_usage_guard on public.ai_usage;
update public.ai_usage u set lab_id = c.lab_id from public.cases c where c.id = u.case_id and u.lab_id is null;
alter table public.ai_usage alter column lab_id set not null;
alter table public.ai_usage add column if not exists draft_id uuid;
alter table public.ai_usage alter column case_id drop not null;
alter table public.ai_usage drop constraint if exists ai_usage_case_or_draft;
alter table public.ai_usage add constraint ai_usage_case_or_draft
  check (case_id is not null or draft_id is not null);

create index if not exists ai_usage_lab_id_created_at_idx on public.ai_usage (lab_id, created_at desc);
create index if not exists ai_usage_draft_id_idx on public.ai_usage (draft_id) where draft_id is not null;

drop policy if exists "Members can view their lab's AI usage" on public.ai_usage;
create policy "Members can view their lab's AI usage"
  on public.ai_usage for select to authenticated
  using (public.is_lab_member(lab_id));

create or replace function public.guard_ai_usage()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  if tg_op = 'DELETE' then
    raise exception 'ai_usage is an audit trail: rows cannot be updated or deleted';
  end if;
  if new.case_id is not null
     and not exists (select 1 from public.cases where id = new.case_id and lab_id = new.lab_id) then
    raise exception 'ai_usage: the case is not in this lab';
  end if;
  if tg_op = 'UPDATE'
     and not (old.case_id is null and new.case_id is not null
              and (to_jsonb(new) - 'case_id') = (to_jsonb(old) - 'case_id')) then
    raise exception 'ai_usage is an audit trail: rows cannot be updated or deleted';
  end if;
  return new;
end;
$$;

drop trigger if exists ai_usage_guard on public.ai_usage;
create trigger ai_usage_guard
  before insert or update or delete on public.ai_usage
  for each row execute function public.guard_ai_usage();

-- ---------------------------------------------------------------------------
-- 5. Save functions
--
-- SECURITY INVOKER: they run as the logged-in user, so every policy above
-- still applies. Each runs as one transaction: if any part fails, nothing
-- is saved.
-- ---------------------------------------------------------------------------

-- Saves one dictation's results into a case.
--   p_sections: [{ section_key, expected_text, text, raw_transcript,
--                  ai_flags, check_issues, needs_review, edited_text? }]
--     expected_text is the section's text when dictation started; if it
--     has changed since, nothing is saved (error OD409).
--     edited_text, if given and different, is the doctor's correction of
--     the AI text: saved as a second, 'manual_edit' history entry.
--   p_unplaced: [{ text, reason }] for the "Not placed" box.
--   p_resolve_unplaced: when this dictation is a "Not placed" item being
--     moved into a section, that item's id.
-- Returns the case's status afterwards.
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
    update public.case_sections set
      text = v_text,
      raw_transcript = s->>'raw_transcript',
      ai_flags = coalesce(s->'ai_flags', '[]'::jsonb),
      check_issues = coalesce(s->'check_issues', '[]'::jsonb),
      needs_review = coalesce((s->>'needs_review')::boolean, false),
      reviewed_by = null,
      last_edited_by = auth.uid(),
      last_edited_at = now()
    where id = v_id;

    insert into public.section_history (section_id, source, raw_transcript, text_before, text_after, edited_by)
    values (v_id, 'dictation', s->>'raw_transcript', v_old, v_text, auth.uid());

    v_edited := s->>'edited_text';
    if v_edited is not null and v_edited is distinct from v_text then
      update public.case_sections set text = v_edited, last_edited_at = now() where id = v_id;
      insert into public.section_history (section_id, source, raw_transcript, text_before, text_after, edited_by)
      values (v_id, 'manual_edit', null, v_text, v_edited, auth.uid());
    end if;
  end loop;

  insert into public.unplaced_text (case_id, text, reason, created_by)
  select p_case_id, btrim(u->>'text'), coalesce(nullif(u->>'reason', ''), 'not placed'), auth.uid()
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

  -- Status: never change a sent case. Otherwise 'to_review' once both
  -- microscopy and diagnosis have text, else 'pending_micro'.
  select status into v_status from public.cases where id = p_case_id;
  if v_status <> 'sent' then
    v_status := case
      when exists (select 1 from public.case_sections
                   where case_id = p_case_id and section_key = 'microscopy' and btrim(text) <> '')
       and exists (select 1 from public.case_sections
                   where case_id = p_case_id and section_key = 'diagnosis' and btrim(text) <> '')
      then 'to_review' else 'pending_micro' end;
    update public.cases set status = v_status where id = p_case_id;
  end if;
  return v_status;
end;
$$;

-- Creates a case from a confirmed new-case dictation and saves it.
-- A duplicate biopsy number fails with the unique-violation error (23505).
create or replace function public.create_case_from_dictation(
  p_lab_id uuid,
  p_biopsy_no text,
  p_specimen_label text,
  p_sections jsonb,
  p_unplaced jsonb default '[]'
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
  insert into public.cases (lab_id, biopsy_no, specimen_label, created_by)
  values (p_lab_id, btrim(p_biopsy_no), nullif(btrim(p_specimen_label), ''), auth.uid())
  returning id into v_case_id;
  -- The new case's sections were just created empty.
  perform public.apply_dictation(v_case_id, p_sections, p_unplaced, null);
  return v_case_id;
end;
$$;

-- A typed edit and/or "I've checked this" on one section.
-- p_text null = no text change. p_reviewed = true clears needs_review and
-- records who checked it; only a doctor or admin may do that.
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
    set text = p_text, last_edited_by = auth.uid(), last_edited_at = now()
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

-- Only logged-in users may call these (they'd fail for anyone else anyway).
revoke execute on function public.apply_dictation(uuid, jsonb, jsonb, uuid) from public, anon;
revoke execute on function public.create_case_from_dictation(uuid, text, text, jsonb, jsonb) from public, anon;
revoke execute on function public.edit_section(uuid, text, boolean) from public, anon;
grant execute on function public.apply_dictation(uuid, jsonb, jsonb, uuid) to authenticated;
grant execute on function public.create_case_from_dictation(uuid, text, text, jsonb, jsonb) to authenticated;
grant execute on function public.edit_section(uuid, text, boolean) to authenticated;
