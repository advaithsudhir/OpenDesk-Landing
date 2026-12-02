-- OpenDesk histopathology voice reporting: initial schema.
-- Written for a new, empty Supabase project. Run once in the SQL Editor
-- (Dashboard > SQL Editor > New query), or with `supabase db push` if you
-- use the Supabase CLI.
--
-- No storage bucket is created on purpose: audio is never stored.
--
-- The old inventory schema lives in supabase/archive-inventory/ and is not
-- part of this project.
--
-- Safe to re-run: every statement checks before it creates, adds or drops.
-- If you re-run an older migration, re-run every later one after it, in
-- order, so the newest version of each function and policy wins.

-- ---------------------------------------------------------------------------
-- 1. Tables
-- ---------------------------------------------------------------------------

-- One row per signed-up user, created automatically by handle_new_user below.
create table if not exists public.profiles (
  id uuid primary key references auth.users (id) on delete cascade,
  full_name text,
  created_at timestamptz default now()
);

create table if not exists public.labs (
  id uuid primary key default gen_random_uuid(),
  name text not null,
  report_email text not null,                 -- where approved reports are emailed
  glossary text[] default '{}',               -- the lab's preferred medical terms
  created_at timestamptz default now()
);

create table if not exists public.lab_members (
  lab_id uuid references public.labs (id) on delete cascade,
  user_id uuid references auth.users (id) on delete cascade,
  role text not null check (role in ('doctor', 'staff', 'admin')),
  full_name text,
  primary key (lab_id, user_id)
);

create table if not exists public.cases (
  id uuid primary key default gen_random_uuid(),
  lab_id uuid not null references public.labs (id) on delete cascade,
  biopsy_no text not null,
  specimen_label text,                        -- short label for the case list, e.g. "Gall bladder"
  status text not null default 'draft'
    check (status in ('draft', 'pending_micro', 'to_review', 'sent')),
  created_by uuid references auth.users (id),
  created_at timestamptz default now(),
  updated_at timestamptz default now(),
  -- Set to true by a trigger when a section's text changes while the case
  -- is 'sent'; the app shows "Edited after sending". The code that re-sends
  -- the report sets it back to false.
  edited_after_sending boolean not null default false,
  unique (lab_id, biopsy_no)
);

create table if not exists public.case_sections (
  id uuid primary key default gen_random_uuid(),
  case_id uuid not null references public.cases (id) on delete cascade,
  section_key text not null check (section_key in (
    'clinical_details', 'nature_of_specimen', 'macroscopy', 'microscopy', 'diagnosis'
  )),
  text text not null default '',              -- the current approved/edited text
  raw_transcript text,                        -- exactly what speech-to-text heard (latest dictation)
  ai_flags jsonb default '[]',                -- Cleaner flags
  check_issues jsonb default '[]',            -- Checker + code check issues
  needs_review boolean default false,
  reviewed_by uuid references auth.users (id),  -- doctor who cleared a needs_review warning
  last_edited_by uuid references auth.users (id),
  last_edited_at timestamptz default now(),
  unique (case_id, section_key)
);

create table if not exists public.section_history (
  id uuid primary key default gen_random_uuid(),
  section_id uuid not null references public.case_sections (id) on delete cascade,
  source text not null check (source in ('dictation', 'manual_edit')),
  raw_transcript text,
  text_before text,
  text_after text,
  edited_by uuid references auth.users (id),
  created_at timestamptz default now()
);

create table if not exists public.email_log (
  id uuid primary key default gen_random_uuid(),
  case_id uuid not null references public.cases (id) on delete cascade,
  sent_to text not null,
  sent_by uuid references auth.users (id),
  sent_at timestamptz default now(),
  body_snapshot text not null                 -- exact report text that was sent
);

-- Case list, newest first, per lab. (Lookup by (lab_id, biopsy_no) is
-- already covered by the index behind its unique constraint.)
create index if not exists cases_lab_id_created_at_idx on public.cases (lab_id, created_at desc);

-- Lookups the policies below do on every query.
create index if not exists lab_members_user_id_idx on public.lab_members (user_id);
create index if not exists section_history_section_id_idx on public.section_history (section_id);
create index if not exists email_log_case_id_idx on public.email_log (case_id);

-- ---------------------------------------------------------------------------
-- 2. Helper functions for the policies
--
-- These are SECURITY DEFINER so they can read lab_members without going
-- through lab_members' own policies (a policy on lab_members that queries
-- lab_members directly would recurse forever).
-- ---------------------------------------------------------------------------

create or replace function public.is_lab_member(p_lab_id uuid)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (
    select 1 from public.lab_members
    where lab_id = p_lab_id and user_id = auth.uid()
  );
$$;

create or replace function public.lab_role(p_lab_id uuid)
returns text
language sql
stable
security definer
set search_path = public
as $$
  select role from public.lab_members
  where lab_id = p_lab_id and user_id = auth.uid();
$$;

create or replace function public.is_case_member(p_case_id uuid)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (
    select 1
    from public.cases c
    join public.lab_members m on m.lab_id = c.lab_id
    where c.id = p_case_id and m.user_id = auth.uid()
  );
$$;

-- Can the current user change this case's sections? Any member while the
-- case is not 'sent'; only doctors and admins once it is.
create or replace function public.can_edit_case_sections(p_case_id uuid)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (
    select 1
    from public.cases c
    join public.lab_members m on m.lab_id = c.lab_id
    where c.id = p_case_id
      and m.user_id = auth.uid()
      and (c.status <> 'sent' or m.role in ('doctor', 'admin'))
  );
$$;

create or replace function public.is_section_member(p_section_id uuid)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (
    select 1
    from public.case_sections s
    join public.cases c on c.id = s.case_id
    join public.lab_members m on m.lab_id = c.lab_id
    where s.id = p_section_id and m.user_id = auth.uid()
  );
$$;

-- ---------------------------------------------------------------------------
-- 3. Row Level Security
--
-- Any operation without a matching policy is refused. That is how deletes
-- are blocked below: there is simply no delete policy.
-- ---------------------------------------------------------------------------

alter table public.profiles enable row level security;
alter table public.labs enable row level security;
alter table public.lab_members enable row level security;
alter table public.cases enable row level security;
alter table public.case_sections enable row level security;
alter table public.section_history enable row level security;
alter table public.email_log enable row level security;

-- profiles: each user reads and updates only their own row. Rows are
-- created by the handle_new_user trigger, never directly.
drop policy if exists "Users can view own profile" on public.profiles;
create policy "Users can view own profile"
  on public.profiles for select to authenticated
  using (id = auth.uid());

drop policy if exists "Users can update own profile" on public.profiles;
create policy "Users can update own profile"
  on public.profiles for update to authenticated
  using (id = auth.uid())
  with check (id = auth.uid());

-- labs: members read and update their own lab (report_email is further
-- restricted to admins by the labs_report_email_admin_only trigger below).
-- New labs are created by the seed script / server, never from the browser.
drop policy if exists "Members can view their lab" on public.labs;
create policy "Members can view their lab"
  on public.labs for select to authenticated
  using (public.is_lab_member(id));

drop policy if exists "Members can update their lab" on public.labs;
create policy "Members can update their lab"
  on public.labs for update to authenticated
  using (public.is_lab_member(id))
  with check (public.is_lab_member(id));

-- lab_members: everyone in a lab sees who else is in it; only admins add,
-- change or remove members (otherwise staff could make themselves doctors).
drop policy if exists "Members can view their lab's members" on public.lab_members;
create policy "Members can view their lab's members"
  on public.lab_members for select to authenticated
  using (public.is_lab_member(lab_id));

drop policy if exists "Admins can add members" on public.lab_members;
create policy "Admins can add members"
  on public.lab_members for insert to authenticated
  with check (public.lab_role(lab_id) = 'admin');

drop policy if exists "Admins can change members" on public.lab_members;
create policy "Admins can change members"
  on public.lab_members for update to authenticated
  using (public.lab_role(lab_id) = 'admin')
  with check (public.lab_role(lab_id) = 'admin');

drop policy if exists "Admins can remove members" on public.lab_members;
create policy "Admins can remove members"
  on public.lab_members for delete to authenticated
  using (public.lab_role(lab_id) = 'admin');

-- cases: members read, create and edit their lab's cases. A case can only
-- be saved with status 'sent' by a doctor or admin, and once it is 'sent'
-- only a doctor or admin can change it at all (so staff can't move it
-- back). No delete policy: a case's sections, history and email log hang
-- off it, so deleting it would wipe the audit trail.
drop policy if exists "Members can view their lab's cases" on public.cases;
create policy "Members can view their lab's cases"
  on public.cases for select to authenticated
  using (public.is_lab_member(lab_id));

drop policy if exists "Members can create cases" on public.cases;
create policy "Members can create cases"
  on public.cases for insert to authenticated
  with check (
    public.is_lab_member(lab_id)
    and (status <> 'sent' or public.lab_role(lab_id) in ('doctor', 'admin'))
  );

drop policy if exists "Members can edit cases; only doctors and admins can mark sent" on public.cases;
create policy "Members can edit cases; only doctors and admins can mark sent"
  on public.cases for update to authenticated
  using (
    public.is_lab_member(lab_id)
    and (status <> 'sent' or public.lab_role(lab_id) in ('doctor', 'admin'))
  )
  with check (
    public.is_lab_member(lab_id)
    and (status <> 'sent' or public.lab_role(lab_id) in ('doctor', 'admin'))
  );

-- case_sections: members read their lab's sections, and create and edit
-- them while the case isn't 'sent'; after that only doctors and admins can.
-- No delete policy, for the same audit-trail reason.
drop policy if exists "Members can view sections" on public.case_sections;
create policy "Members can view sections"
  on public.case_sections for select to authenticated
  using (public.is_case_member(case_id));

drop policy if exists "Members can create sections; only doctors and admins once sent" on public.case_sections;
create policy "Members can create sections; only doctors and admins once sent"
  on public.case_sections for insert to authenticated
  with check (public.can_edit_case_sections(case_id));

drop policy if exists "Members can edit sections; only doctors and admins once sent" on public.case_sections;
create policy "Members can edit sections; only doctors and admins once sent"
  on public.case_sections for update to authenticated
  using (public.can_edit_case_sections(case_id))
  with check (public.can_edit_case_sections(case_id));

-- section_history: append-only. Members read their lab's history and add
-- entries in their own name. No update or delete policy.
drop policy if exists "Members can view section history" on public.section_history;
create policy "Members can view section history"
  on public.section_history for select to authenticated
  using (public.is_section_member(section_id));

drop policy if exists "Members can add section history as themselves" on public.section_history;
create policy "Members can add section history as themselves"
  on public.section_history for insert to authenticated
  with check (public.is_section_member(section_id) and edited_by = auth.uid());

-- email_log: append-only. Members read their lab's log and add entries in
-- their own name. No update or delete policy.
drop policy if exists "Members can view the email log" on public.email_log;
create policy "Members can view the email log"
  on public.email_log for select to authenticated
  using (public.is_case_member(case_id));

drop policy if exists "Members can add to the email log as themselves" on public.email_log;
create policy "Members can add to the email log as themselves"
  on public.email_log for insert to authenticated
  with check (public.is_case_member(case_id) and sent_by = auth.uid());

-- ---------------------------------------------------------------------------
-- 4. Audit trail guard
--
-- RLS does not apply to the service role (the server pipeline, the SQL
-- Editor), nor to deletes that cascade from a parent row. This trigger
-- refuses every update and delete on the two audit tables, whoever asks.
-- A consequence: a case, section or lab that has any history or email log
-- can no longer be deleted at all.
-- ---------------------------------------------------------------------------

create or replace function public.forbid_audit_change()
returns trigger
language plpgsql
as $$
begin
  raise exception '% is an audit trail: rows cannot be updated or deleted', tg_table_name;
end;
$$;

drop trigger if exists section_history_append_only on public.section_history;
create trigger section_history_append_only
  before update or delete on public.section_history
  for each row execute function public.forbid_audit_change();

drop trigger if exists email_log_append_only on public.email_log;
create trigger email_log_append_only
  before update or delete on public.email_log
  for each row execute function public.forbid_audit_change();

-- ---------------------------------------------------------------------------
-- 5. Section changes: keep cases.updated_at current, and mark edits made
--    after sending
--
-- updated_at moves on any insert, update or delete of a section.
-- edited_after_sending is set when a section's text changes while its case
-- is 'sent'. SECURITY DEFINER so this bookkeeping always lands, whatever
-- the editor could otherwise change on the case row.
-- ---------------------------------------------------------------------------

create or replace function public.touch_case_updated_at()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  if tg_op = 'DELETE' then
    update public.cases set updated_at = now() where id = old.case_id;
    return old;
  end if;

  update public.cases
  set updated_at = now(),
      edited_after_sending = edited_after_sending
        or (status = 'sent' and tg_op = 'UPDATE' and new.text is distinct from old.text)
  where id = new.case_id;

  if tg_op = 'UPDATE' and new.case_id is distinct from old.case_id then
    update public.cases set updated_at = now() where id = old.case_id;
  end if;
  return new;
end;
$$;

drop trigger if exists case_sections_touch_case on public.case_sections;
create trigger case_sections_touch_case
  after insert or update or delete on public.case_sections
  for each row execute function public.touch_case_updated_at();

-- ---------------------------------------------------------------------------
-- 6. Every new case gets its 5 empty sections
-- ---------------------------------------------------------------------------

create or replace function public.create_case_sections()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  insert into public.case_sections (case_id, section_key, last_edited_by)
  select new.id, k, new.created_by
  from unnest(array[
    'clinical_details', 'nature_of_specimen', 'macroscopy', 'microscopy', 'diagnosis'
  ]) as k;
  return new;
end;
$$;

drop trigger if exists cases_create_sections on public.cases;
create trigger cases_create_sections
  after insert on public.cases
  for each row execute function public.create_case_sections();

-- ---------------------------------------------------------------------------
-- 7. Only admins can change a lab's report_email
--
-- RLS can't compare a row's old and new values, so this is a trigger.
-- Requests with no logged-in user (the service role: seed script, server,
-- SQL Editor) are allowed through.
-- ---------------------------------------------------------------------------

create or replace function public.guard_report_email()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  if new.report_email is distinct from old.report_email
     and auth.uid() is not null
     and public.lab_role(old.id) is distinct from 'admin' then
    raise exception 'Only a lab admin can change the report email';
  end if;
  return new;
end;
$$;

drop trigger if exists labs_report_email_admin_only on public.labs;
create trigger labs_report_email_admin_only
  before update on public.labs
  for each row execute function public.guard_report_email();

-- ---------------------------------------------------------------------------
-- 8. Create a profile for every new sign-up
-- ---------------------------------------------------------------------------

create or replace function public.handle_new_user()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  insert into public.profiles (id, full_name)
  values (new.id, new.raw_user_meta_data ->> 'full_name');
  return new;
end;
$$;

drop trigger if exists on_auth_user_created on auth.users;
create trigger on_auth_user_created
  after insert on auth.users
  for each row execute procedure public.handle_new_user();
