-- OpenDesk: auto-numbering for back-to-back ("rapid-fire") recording.
--
-- Pathologists usually don't say the case number while dictating. The app can
-- now propose the next number for each recording in a run. A case that took an
-- auto number is flagged "Auto-numbered – check" until the doctor opens it and
-- confirms it (or approves / marks it done).
--
-- ADDITIVE ONLY. This database is shared with the live site, so this migration
-- never drops or rewrites data and never tightens an existing rule:
--   1. cases.auto_numbered (new, default false): true while a case is waiting
--      for the doctor to check an auto-assigned number. Every existing row
--      defaults to false, so nothing changes for them and no case is flagged.
--   2. create_rapid_case_from_dictation gains a trailing p_auto_numbered
--      argument that DEFAULTS to false. The old 7-argument form is dropped and
--      replaced by this 8-argument form so there is never an ambiguous overload;
--      because the new argument has a default, the live site's existing
--      7-argument calls still resolve to it unchanged (auto_numbered = false).
--   3. approve_case additionally clears auto_numbered (approving or marking a
--      case done confirms its number). Same signature, behaviour otherwise
--      unchanged.
--   4. list_cases additionally returns auto_numbered, so the Cases screen can
--      show the "Auto-numbered – check" marker. Same security, one extra column.
--
-- Confirming an auto number from the case page (without approving) is a plain
-- cases UPDATE under the existing row-level security — no new function needed.

-- 1. The waiting-for-a-check flag.
alter table public.cases add column if not exists auto_numbered boolean not null default false;

-- 2. Rapid-fire create, now carrying whether the number was auto-assigned.
--    Drop the old 7-arg form first so only one overload exists; the new arg's
--    default keeps the existing 7-arg calls working.
drop function if exists public.create_rapid_case_from_dictation(uuid, text, text, text, jsonb, jsonb, text);

create or replace function public.create_rapid_case_from_dictation(
  p_lab_id uuid,
  p_biopsy_no text,           -- may be null/empty: stored as NULL
  p_heard_biopsy_no text,     -- what the pipeline heard, kept even when not stored
  p_specimen_label text,
  p_sections jsonb,
  p_unplaced jsonb default '[]',
  p_report_type text default 'histopathology',
  p_auto_numbered boolean default false  -- true -> flag "Auto-numbered – check"
)
returns uuid
language plpgsql
security invoker
set search_path = public
as $$
declare
  v_case_id uuid;
  v_no text := nullif(btrim(coalesce(p_biopsy_no, '')), '');
begin
  insert into public.cases (lab_id, biopsy_no, heard_biopsy_no, specimen_label, created_by, report_type, auto_numbered)
  values (
    p_lab_id,
    v_no,
    nullif(btrim(coalesce(p_heard_biopsy_no, '')), ''),
    nullif(btrim(p_specimen_label), ''),
    auth.uid(),
    p_report_type,
    -- Only a case that actually got a stored auto number waits for a check.
    coalesce(p_auto_numbered, false) and v_no is not null
  )
  returning id into v_case_id;
  perform public.apply_dictation(v_case_id, p_sections, p_unplaced, null);
  return v_case_id;
end;
$$;

revoke execute on function public.create_rapid_case_from_dictation(uuid, text, text, text, jsonb, jsonb, text, boolean) from public, anon;
grant execute on function public.create_rapid_case_from_dictation(uuid, text, text, text, jsonb, jsonb, text, boolean) to authenticated;

-- 3. Approving or marking a case done confirms its number (clears the flag).
create or replace function public.approve_case(
  p_case_id uuid,
  p_specimen_type text,
  p_site text,
  p_sections jsonb,
  p_edits jsonb default '[]'
)
returns timestamptz
language plpgsql
security invoker
set search_path = public
as $$
declare
  v_case record;
  v_now timestamptz := now();
  v_blocker text;
  e jsonb;
begin
  if auth.uid() is null then
    raise exception 'Not logged in' using errcode = '42501';
  end if;
  select id, lab_id, report_type, is_test into v_case from public.cases where id = p_case_id for update;
  if not found then
    raise exception 'Case not found' using errcode = '42501';
  end if;
  if coalesce(public.lab_role(v_case.lab_id), '') not in ('doctor', 'admin') then
    raise exception 'Only a doctor can approve.' using errcode = '42501';
  end if;
  v_blocker := public.report_blockers(p_case_id);
  if v_blocker is not null then
    raise exception '%', v_blocker using errcode = 'OD409';
  end if;
  if jsonb_typeof(p_sections) is distinct from 'object' then
    raise exception 'Sections are missing' using errcode = '22023';
  end if;

  update public.cases set approved_at = v_now, approved_by = auth.uid(), auto_numbered = false where id = p_case_id;

  if v_case.is_test then
    return v_now; -- a test case: nothing is saved for learning
  end if;

  insert into public.lab_examples (lab_id, report_type, case_id, specimen_type, site, sections, created_by)
  values (v_case.lab_id, coalesce(v_case.report_type, 'histopathology'), p_case_id,
          nullif(left(p_specimen_type, 100), ''), nullif(left(p_site, 100), ''), p_sections, auth.uid());

  -- Edits from the AI draft are counted once per case (the first approval).
  if not exists (select 1 from public.lab_edits where case_id = p_case_id) then
    for e in select value from jsonb_array_elements(coalesce(p_edits, '[]'::jsonb)) loop
      insert into public.lab_edits (lab_id, report_type, case_id, section_key, ai_text, final_text, changes, created_by)
      values (v_case.lab_id, coalesce(v_case.report_type, 'histopathology'), p_case_id,
              e->>'section_key', coalesce(e->>'ai_text', ''), coalesce(e->>'final_text', ''),
              coalesce(e->'changes', '[]'::jsonb), auth.uid());
    end loop;
  end if;

  return v_now;
end;
$$;
grant execute on function public.approve_case(uuid, text, text, jsonb, jsonb) to authenticated;

-- 4. The case list carries the flag too, so the Cases screen can mark it.
drop function if exists public.list_cases(uuid);

create or replace function public.list_cases(p_lab_id uuid)
returns table (
  id uuid,
  biopsy_no text,
  heard_biopsy_no text,
  specimen_label text,
  report_type text,
  status text,
  created_at timestamptz,
  approved_at timestamptz,
  is_test boolean,
  archived boolean,
  auto_numbered boolean,
  filled integer,
  total integer,
  to_review integer,
  sent_at timestamptz
)
language sql
stable
security invoker
set search_path = public
as $$
  select
    c.id,
    c.biopsy_no,
    c.heard_biopsy_no,
    c.specimen_label,
    coalesce(c.report_type, 'histopathology') as report_type,
    c.status,
    c.created_at,
    c.approved_at,
    coalesce(c.is_test, false) as is_test,
    coalesce(c.archived, false) as archived,
    coalesce(c.auto_numbered, false) as auto_numbered,
    (select count(*)::int from public.case_sections s
       where s.case_id = c.id and btrim(s.text) <> '') as filled,
    (select count(*)::int from public.case_sections s
       where s.case_id = c.id) as total,
    (select coalesce(sum(jsonb_array_length(coalesce(s.suggestions, '[]'::jsonb))), 0)::int
       from public.case_sections s where s.case_id = c.id) as to_review,
    (select max(e.sent_at) from public.email_log e where e.case_id = c.id) as sent_at
  from public.cases c
  where c.lab_id = p_lab_id
  order by c.created_at desc
  limit 500;
$$;

revoke execute on function public.list_cases(uuid) from public, anon;
grant execute on function public.list_cases(uuid) to authenticated;
