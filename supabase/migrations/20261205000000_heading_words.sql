-- OpenDesk: lab heading words, and a likely section for "Not placed" text.
-- Run after 20261204000000_settings_guards.sql.
--
--  1. labs.heading_words: the lab's own words for naming sections, added to
--     the built-in ones, e.g. {"macroscopy": ["grossing notes"]}. Admin only.
--  2. unplaced_text.likely_section: the section the app pre-selects in the
--     item's "Move to…" menu. Only a hint; the doctor still chooses.
--  3. apply_dictation saves likely_section (otherwise unchanged).
--
-- Safe to re-run: every statement checks before it creates, adds or drops.
-- If you re-run an older migration, re-run every later one after it, in
-- order, so the newest version of each function and policy wins.

-- ---------------------------------------------------------------------------
-- 1. Heading words
-- ---------------------------------------------------------------------------

alter table public.labs add column if not exists heading_words jsonb not null default '{}'::jsonb
  check (jsonb_typeof(heading_words) = 'object');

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
  v_role := coalesce(public.lab_role(old.id), '');

  if (new.name is distinct from old.name
      or new.report_email is distinct from old.report_email
      or new.biopsy_pattern is distinct from old.biopsy_pattern
      or new.match_decimals is distinct from old.match_decimals
      or new.heading_words is distinct from old.heading_words)
     and v_role <> 'admin' then
    raise exception 'Only a lab admin can change the lab''s settings' using errcode = '42501';
  end if;

  if new.glossary is distinct from old.glossary and v_role not in ('doctor', 'admin') then
    raise exception 'Only doctors and admins can change the glossary' using errcode = '42501';
  end if;

  return new;
end;
$$;

-- ---------------------------------------------------------------------------
-- 2. Likely section for "Not placed" text
-- ---------------------------------------------------------------------------

alter table public.unplaced_text add column if not exists likely_section text check (likely_section in (
  'clinical_details', 'nature_of_specimen', 'macroscopy', 'microscopy', 'diagnosis'
));

-- ---------------------------------------------------------------------------
-- 3. apply_dictation, now also saving likely_section
-- ---------------------------------------------------------------------------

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

  insert into public.unplaced_text (case_id, text, reason, likely_section, created_by)
  select p_case_id, btrim(u->>'text'), coalesce(nullif(u->>'reason', ''), 'not placed'),
    case when u->>'likely_section' in ('clinical_details', 'nature_of_specimen', 'macroscopy', 'microscopy', 'diagnosis')
         then u->>'likely_section' end,
    auth.uid()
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
