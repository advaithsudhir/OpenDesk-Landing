-- OpenDesk: learning from approved cases.
-- Run after 20261208000000_low_confidence_count.sql.
--
--  1. cases.approved_at / approved_by: when and by whom a case was approved.
--  2. lab_examples: a de-identified copy of each approved report (biopsy
--     number removed; no patient data is ever stored in cases), with its
--     specimen type and site. The AI is shown the most similar ones as
--     style examples.
--  3. lab_edits: per section, the AI's first draft, the approved text and
--     the word changes between them. Changes the lab makes again and again
--     become rules for the Cleaner.
--  4. approve_case: checks the case can be approved and saves all of it.
--
-- A case can be approved again after a later edit: each approval adds new
-- rows, and the app uses the newest example of a case. Rows are never
-- changed by the app (no update or delete policies).
--
-- Safe to re-run: every statement checks before it creates, adds or drops.

-- ---------------------------------------------------------------------------
-- 1. Approval on the case
-- ---------------------------------------------------------------------------

alter table public.cases
  add column if not exists approved_at timestamptz,
  add column if not exists approved_by uuid references auth.users (id);

-- Only a doctor or admin may set the approval, and only as themselves.
create or replace function public.guard_case_approval()
returns trigger
language plpgsql
as $$
begin
  if auth.uid() is null then
    return new; -- the server
  end if;
  if new.approved_at is distinct from old.approved_at or new.approved_by is distinct from old.approved_by then
    if coalesce(public.lab_role(new.lab_id), '') not in ('doctor', 'admin')
       or (new.approved_by is not null and new.approved_by <> auth.uid()) then
      raise exception 'Only a doctor can approve.' using errcode = '42501';
    end if;
  end if;
  return new;
end;
$$;

drop trigger if exists cases_guard_approval on public.cases;
create trigger cases_guard_approval
  before update on public.cases
  for each row execute function public.guard_case_approval();

-- ---------------------------------------------------------------------------
-- 2. lab_examples
-- ---------------------------------------------------------------------------

create table if not exists public.lab_examples (
  id uuid primary key default gen_random_uuid(),
  lab_id uuid not null references public.labs (id) on delete cascade,
  report_type text not null default 'histopathology',
  case_id uuid not null references public.cases (id) on delete cascade,
  specimen_type text,
  site text,
  sections jsonb not null,                   -- { section_key: de-identified text }
  created_by uuid references auth.users (id),
  created_at timestamptz not null default now()
);

create index if not exists lab_examples_lab_idx on public.lab_examples (lab_id, report_type, created_at desc);

alter table public.lab_examples enable row level security;

drop policy if exists "Members can view lab examples" on public.lab_examples;
create policy "Members can view lab examples"
  on public.lab_examples for select to authenticated
  using (public.is_lab_member(lab_id));

drop policy if exists "Doctors and admins can add lab examples" on public.lab_examples;
create policy "Doctors and admins can add lab examples"
  on public.lab_examples for insert to authenticated
  with check (public.lab_role(lab_id) in ('doctor', 'admin') and created_by = auth.uid());

-- ---------------------------------------------------------------------------
-- 3. lab_edits
-- ---------------------------------------------------------------------------

create table if not exists public.lab_edits (
  id uuid primary key default gen_random_uuid(),
  lab_id uuid not null references public.labs (id) on delete cascade,
  report_type text not null default 'histopathology',
  case_id uuid not null references public.cases (id) on delete cascade,
  section_key text not null,
  ai_text text not null,                     -- the AI's first draft (de-identified)
  final_text text not null,                  -- the approved text (de-identified)
  changes jsonb not null default '[]',       -- [{ from, to }]
  created_by uuid references auth.users (id),
  created_at timestamptz not null default now()
);

create index if not exists lab_edits_lab_idx on public.lab_edits (lab_id, report_type, created_at desc);

alter table public.lab_edits enable row level security;

drop policy if exists "Members can view lab edits" on public.lab_edits;
create policy "Members can view lab edits"
  on public.lab_edits for select to authenticated
  using (public.is_lab_member(lab_id));

drop policy if exists "Doctors and admins can add lab edits" on public.lab_edits;
create policy "Doctors and admins can add lab edits"
  on public.lab_edits for insert to authenticated
  with check (public.lab_role(lab_id) in ('doctor', 'admin') and created_by = auth.uid());

-- ---------------------------------------------------------------------------
-- 4. approve_case
-- ---------------------------------------------------------------------------

-- p_sections: { section_key: text } already de-identified by the app.
-- p_edits:    [{ section_key, ai_text, final_text, changes }] (de-identified).
-- Refuses unless the user is a doctor or admin and the case is ready:
-- every section filled, none needing review, nothing in "Not placed" and
-- no suggestion waiting.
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
  select id, lab_id, report_type into v_case from public.cases where id = p_case_id for update;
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
