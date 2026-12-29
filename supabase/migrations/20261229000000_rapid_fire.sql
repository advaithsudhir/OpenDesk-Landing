-- OpenDesk: back-to-back ("rapid-fire") recording.
--
-- ADDITIVE ONLY. This database is shared with the live site, so this migration
-- never drops or rewrites data and never tightens an existing rule:
--   1. cases.biopsy_no becomes NULLABLE. A rapid-fire case can be created
--      before its number is known (missing), or when the number was already
--      used (duplicate) — stored as NULL so it never merges with another case.
--      Existing rows all have a number, so nothing changes for them. The unique
--      constraint (lab_id, report_type, biopsy_no) is unchanged: Postgres treats
--      NULLs as distinct, so any number of un-numbered cases can coexist.
--   2. cases.heard_biopsy_no (new, nullable) keeps the number the pipeline heard
--      when it couldn't be stored (a duplicate), so the case can show
--      "Heard B3050/26 – already used by another case".
--   3. report_blockers gains one check: a case with no biopsy number can't be
--      approved, marked done or emailed. (approve_case already calls
--      report_blockers, so this blocks all three exits — a case can never go out
--      without a number.) Existing cases all have numbers, so this never fires
--      for them.
--   4. create_rapid_case_from_dictation (new): like create_case_from_dictation
--      but allows a NULL number and records heard_biopsy_no. The normal
--      create_case_from_dictation is left exactly as it was (still requires a
--      number), so the single-case flow is unchanged.

-- 1. Allow a case to exist before its number is known.
alter table public.cases alter column biopsy_no drop not null;

-- 2. Keep the heard number when it couldn't be stored (duplicate).
alter table public.cases add column if not exists heard_biopsy_no text;

-- 3. A case with no number can't be approved, marked done or emailed.
--    (Reproduces report_blockers from 20261222000000 — keeping its archived
--    check — with the number check added.)
create or replace function public.report_blockers(p_case_id uuid)
returns text
language plpgsql
stable
security invoker
set search_path = public
as $$
begin
  if exists (select 1 from public.cases where id = p_case_id and archived) then
    return 'This case is archived. Unarchive it to send.';
  end if;
  if exists (select 1 from public.cases where id = p_case_id and coalesce(btrim(biopsy_no), '') = '') then
    return 'Add the biopsy number before approving or sending.';
  end if;
  if exists (select 1 from public.case_sections where case_id = p_case_id and btrim(text) = '') then
    return 'Some sections are still empty.';
  end if;
  if exists (select 1 from public.case_sections where case_id = p_case_id and needs_review) then
    return 'Some sections need review.';
  end if;
  if exists (select 1 from public.case_sections
             where case_id = p_case_id and jsonb_array_length(coalesce(suggestions, '[]'::jsonb)) > 0) then
    return 'Some suggestions are not reviewed.';
  end if;
  if exists (select 1 from public.unplaced_text where case_id = p_case_id and resolution is null) then
    return 'Clear the Not placed box first.';
  end if;
  return null;
end;
$$;

-- 4. Rapid-fire create: a NULL number is allowed; the heard number is kept.
--    A duplicate number raises the usual unique-violation (23505); the server
--    catches it and re-creates the case un-numbered with the heard number set.
create or replace function public.create_rapid_case_from_dictation(
  p_lab_id uuid,
  p_biopsy_no text,          -- may be null/empty: stored as NULL
  p_heard_biopsy_no text,    -- what the pipeline heard, kept even when not stored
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
  insert into public.cases (lab_id, biopsy_no, heard_biopsy_no, specimen_label, created_by, report_type)
  values (
    p_lab_id,
    nullif(btrim(coalesce(p_biopsy_no, '')), ''),
    nullif(btrim(coalesce(p_heard_biopsy_no, '')), ''),
    nullif(btrim(p_specimen_label), ''),
    auth.uid(),
    p_report_type
  )
  returning id into v_case_id;
  perform public.apply_dictation(v_case_id, p_sections, p_unplaced, null);
  return v_case_id;
end;
$$;

revoke execute on function public.create_rapid_case_from_dictation(uuid, text, text, text, jsonb, jsonb, text) from public, anon;
grant execute on function public.create_rapid_case_from_dictation(uuid, text, text, text, jsonb, jsonb, text) to authenticated;
