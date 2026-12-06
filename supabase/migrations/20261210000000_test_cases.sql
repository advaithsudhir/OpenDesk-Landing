-- OpenDesk: test cases.
-- Run after 20261209000000_lab_examples.sql.
--
--  1. cases.is_test: a test case. Shown with a "Test" badge. Approving it
--     never saves a style example or edits (approve_case below, and the
--     insert policies refuse them too).
--  2. labs.test_biopsy_numbers: biopsy numbers the lab marks as test. A
--     case with one of them is a test case automatically, when it is
--     created or when the number is added to the list later.
--  3. Only doctors and admins can switch a case's test flag or change the
--     list.
--
-- Safe to re-run: every statement checks before it creates, adds or drops.

-- ---------------------------------------------------------------------------
-- 1–2. Columns
-- ---------------------------------------------------------------------------

alter table public.cases add column if not exists is_test boolean not null default false;

alter table public.labs add column if not exists test_biopsy_numbers text[] not null default '{}';

-- "B 999 / 26" and "b999/26" are the same number.
create or replace function public.normalise_biopsy_no(p text)
returns text
language sql
immutable
as $$
  select upper(regexp_replace(coalesce(p, ''), '\s+', '', 'g'))
$$;

-- ---------------------------------------------------------------------------
-- 3. Who may change what
-- ---------------------------------------------------------------------------

-- Lab settings (latest version of this function; adds test_biopsy_numbers).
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

  if new.test_biopsy_numbers is distinct from old.test_biopsy_numbers and v_role not in ('doctor', 'admin') then
    raise exception 'Only doctors and admins can change the test biopsy numbers' using errcode = '42501';
  end if;

  return new;
end;
$$;

-- A new case whose number is on the lab's test list is a test case.
create or replace function public.mark_test_case_on_insert()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  if exists (
    select 1 from public.labs l
    where l.id = new.lab_id
      and public.normalise_biopsy_no(new.biopsy_no) in (select public.normalise_biopsy_no(x) from unnest(l.test_biopsy_numbers) as x)
  ) then
    new.is_test := true;
  end if;
  return new;
end;
$$;

drop trigger if exists cases_mark_test on public.cases;
create trigger cases_mark_test
  before insert on public.cases
  for each row execute function public.mark_test_case_on_insert();

-- A number added to the list later turns its existing case into a test
-- case. (Removing a number from the list doesn't switch the case back: use
-- the switch on the case.)
create or replace function public.mark_test_cases_on_list_change()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  update public.cases c
  set is_test = true
  where c.lab_id = new.id
    and not c.is_test
    and public.normalise_biopsy_no(c.biopsy_no) in (select public.normalise_biopsy_no(x) from unnest(new.test_biopsy_numbers) as x)
    and public.normalise_biopsy_no(c.biopsy_no) not in (select public.normalise_biopsy_no(x) from unnest(old.test_biopsy_numbers) as x);
  return new;
end;
$$;

drop trigger if exists labs_mark_test_cases on public.labs;
create trigger labs_mark_test_cases
  after update of test_biopsy_numbers on public.labs
  for each row execute function public.mark_test_cases_on_list_change();

-- Only a doctor or admin may switch a case's test flag.
create or replace function public.guard_case_test_flag()
returns trigger
language plpgsql
as $$
begin
  if auth.uid() is null or pg_trigger_depth() > 1 then
    return new; -- the server, or the list trigger above (already checked)
  end if;
  if new.is_test is distinct from old.is_test
     and coalesce(public.lab_role(new.lab_id), '') not in ('doctor', 'admin') then
    raise exception 'Only a doctor or admin can change whether a case is a test.' using errcode = '42501';
  end if;
  return new;
end;
$$;

drop trigger if exists cases_guard_test_flag on public.cases;
create trigger cases_guard_test_flag
  before update on public.cases
  for each row execute function public.guard_case_test_flag();

-- ---------------------------------------------------------------------------
-- 4. Test cases never become examples or edits
-- ---------------------------------------------------------------------------

create or replace function public.is_real_case(p_case_id uuid)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (select 1 from public.cases where id = p_case_id and not is_test)
$$;

drop policy if exists "Doctors and admins can add lab examples" on public.lab_examples;
create policy "Doctors and admins can add lab examples"
  on public.lab_examples for insert to authenticated
  with check (public.lab_role(lab_id) in ('doctor', 'admin') and created_by = auth.uid() and public.is_real_case(case_id));

drop policy if exists "Doctors and admins can add lab edits" on public.lab_edits;
create policy "Doctors and admins can add lab edits"
  on public.lab_edits for insert to authenticated
  with check (public.lab_role(lab_id) in ('doctor', 'admin') and created_by = auth.uid() and public.is_real_case(case_id));

-- Same checks as before; a test case is approved but nothing is saved for
-- learning. Returns the approval time.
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
  if exists (select 1 from public.case_sections where case_id = p_case_id and btrim(text) = '') then
    raise exception 'Some sections are still empty.' using errcode = 'OD409';
  end if;
  if exists (select 1 from public.case_sections where case_id = p_case_id and needs_review) then
    raise exception 'Some sections need review.' using errcode = 'OD409';
  end if;
  if exists (select 1 from public.case_sections
             where case_id = p_case_id and jsonb_array_length(coalesce(suggestions, '[]'::jsonb)) > 0) then
    raise exception 'Some suggestions are not reviewed.' using errcode = 'OD409';
  end if;
  if exists (select 1 from public.unplaced_text where case_id = p_case_id and resolution is null) then
    raise exception 'Clear the Not placed box first.' using errcode = 'OD409';
  end if;
  if jsonb_typeof(p_sections) is distinct from 'object' then
    raise exception 'Sections are missing' using errcode = '22023';
  end if;

  update public.cases set approved_at = v_now, approved_by = auth.uid() where id = p_case_id;

  if v_case.is_test then
    return v_now; -- a test case: nothing is saved for learning
  end if;

  insert into public.lab_examples (lab_id, report_type, case_id, specimen_type, site, sections, created_by)
  values (v_case.lab_id, coalesce(v_case.report_type, 'histopathology'), p_case_id,
          nullif(left(p_specimen_type, 100), ''), nullif(left(p_site, 100), ''), p_sections, auth.uid());

  for e in select value from jsonb_array_elements(coalesce(p_edits, '[]'::jsonb)) loop
    insert into public.lab_edits (lab_id, report_type, case_id, section_key, ai_text, final_text, changes, created_by)
    values (v_case.lab_id, coalesce(v_case.report_type, 'histopathology'), p_case_id,
            e->>'section_key', coalesce(e->>'ai_text', ''), coalesce(e->>'final_text', ''),
            coalesce(e->'changes', '[]'::jsonb), auth.uid());
  end loop;

  return v_now;
end;
$$;

revoke execute on function public.approve_case(uuid, text, text, jsonb, jsonb) from public, anon;
grant execute on function public.approve_case(uuid, text, text, jsonb, jsonb) to authenticated;
