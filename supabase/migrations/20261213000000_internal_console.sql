-- OpenDesk: the internal console for OpenDesk staff (/internal).
-- Run after 20261212000000_onboarding.sql.
--
--  1. platform_staff (owner / support). Being on this list is not enough:
--     every internal function also needs two-step login done in this
--     session (the token's aal is aal2). Nobody reads these tables
--     directly; there are no policies on them.
--  2. Labs get city, status (trial / active / paused), plan, case limit,
--     trial end and report header. Only OpenDesk staff change these.
--  3. A paused lab can still log in and view everything, but can't start
--     a case, dictate or send a report.
--  4. demo_requests (the website's Book a demo form), internal_audit_log
--     (every internal action) and support_access_log (every view of a
--     lab's cases by staff) — the two logs can't be edited or deleted.
--  5. Support access: a lab admin can let OpenDesk staff see the lab's
--     cases for 24 hours. Staff never read report tables directly: only
--     through support_lab_cases / support_view_case, which check the grant
--     and log every view.
--  6. The console's own functions. They return counts, dates, settings
--     and usage only — never report text, transcripts or suggestions.
--
-- Safe to re-run: every statement checks before it creates, adds or drops.

-- ---------------------------------------------------------------------------
-- 1. Platform staff
-- ---------------------------------------------------------------------------

create table if not exists public.platform_staff (
  user_id uuid primary key references auth.users (id) on delete cascade,
  role text not null check (role in ('owner', 'support')),
  created_at timestamptz not null default now()
);

alter table public.platform_staff enable row level security;

-- The signed-in user's staff role (or null). Used only to decide between a
-- 404 and the two-step login prompt; it gives access to nothing.
create or replace function public.my_platform_role()
returns text
language sql
stable
security definer
set search_path = public
as $$
  select role from public.platform_staff where user_id = auth.uid();
$$;

-- Staff, with two-step login done in this session.
create or replace function public.is_platform_staff()
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (select 1 from public.platform_staff where user_id = auth.uid())
    and coalesce(auth.jwt() ->> 'aal', '') = 'aal2';
$$;

create or replace function public.require_platform_staff()
returns void
language plpgsql
stable
security definer
set search_path = public
as $$
begin
  if not public.is_platform_staff() then
    raise exception 'Not found' using errcode = '42501';
  end if;
end;
$$;

-- ---------------------------------------------------------------------------
-- 2. Lab plan and status
-- ---------------------------------------------------------------------------

alter table public.labs
  add column if not exists city text,
  add column if not exists status text not null default 'active',
  add column if not exists plan text,
  add column if not exists case_limit integer,
  add column if not exists trial_ends_at date,
  add column if not exists report_header text;

alter table public.labs drop constraint if exists labs_status_check;
alter table public.labs add constraint labs_status_check check (status in ('trial', 'active', 'paused'));
alter table public.labs drop constraint if exists labs_case_limit_check;
alter table public.labs add constraint labs_case_limit_check check (case_limit is null or case_limit >= 0);

-- Lab settings guard (latest version): adds the OpenDesk-only fields.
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

-- ---------------------------------------------------------------------------
-- 3. Paused labs: no new cases, no dictation, no sending
-- ---------------------------------------------------------------------------

create or replace function public.lab_is_paused(p_lab_id uuid)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select coalesce((select status = 'paused' from public.labs where id = p_lab_id), false);
$$;

create or replace function public.refuse_when_paused()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v_lab uuid;
begin
  if tg_table_name = 'cases' then
    v_lab := new.lab_id;
  elsif tg_table_name = 'section_history' then
    if new.source <> 'dictation' then
      return new; -- typed edits and undo stay possible
    end if;
    select c.lab_id into v_lab from public.case_sections s join public.cases c on c.id = s.case_id where s.id = new.section_id;
  elsif tg_table_name = 'email_log' then
    select lab_id into v_lab from public.cases where id = new.case_id;
  end if;
  if public.lab_is_paused(v_lab) then
    raise exception 'This lab''s OpenDesk account is paused. You can still view cases, but dictation and sending are turned off. Please contact OpenDesk.'
      using errcode = '42501';
  end if;
  return new;
end;
$$;

drop trigger if exists cases_refuse_when_paused on public.cases;
create trigger cases_refuse_when_paused
  before insert on public.cases
  for each row execute function public.refuse_when_paused();

drop trigger if exists section_history_refuse_when_paused on public.section_history;
create trigger section_history_refuse_when_paused
  before insert on public.section_history
  for each row execute function public.refuse_when_paused();

drop trigger if exists email_log_refuse_when_paused on public.email_log;
create trigger email_log_refuse_when_paused
  before insert on public.email_log
  for each row execute function public.refuse_when_paused();

-- ---------------------------------------------------------------------------
-- 4. Demo requests and the two logs
-- ---------------------------------------------------------------------------

create table if not exists public.demo_requests (
  id uuid primary key default gen_random_uuid(),
  name text not null,
  lab_name text not null,
  city text not null,
  phone text not null,
  email text not null,
  cases_per_month text,
  status text not null default 'new' check (status in ('new', 'contacted', 'converted', 'closed')),
  lab_id uuid references public.labs (id) on delete set null,   -- the lab made from it
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists demo_requests_created_idx on public.demo_requests (created_at desc);

-- Written by the website's server (service role); read through the console only.
alter table public.demo_requests enable row level security;

create table if not exists public.internal_audit_log (
  id uuid primary key default gen_random_uuid(),
  staff_id uuid references auth.users (id),
  action text not null,
  lab_id uuid references public.labs (id) on delete set null,
  details jsonb not null default '{}',
  created_at timestamptz not null default now()
);

create index if not exists internal_audit_log_created_idx on public.internal_audit_log (created_at desc);

alter table public.internal_audit_log enable row level security;

create table if not exists public.support_access_log (
  id uuid primary key default gen_random_uuid(),
  staff_id uuid not null references auth.users (id),
  lab_id uuid not null references public.labs (id) on delete cascade,
  case_id uuid references public.cases (id) on delete set null,
  action text not null,                 -- 'list_cases' or 'view_case'
  viewed_at timestamptz not null default now()
);

create index if not exists support_access_log_lab_idx on public.support_access_log (lab_id, viewed_at desc);

alter table public.support_access_log enable row level security;

-- Lab admins can see who from OpenDesk looked at their lab's cases, and when.
drop policy if exists "Lab admins can view support access to their lab" on public.support_access_log;
create policy "Lab admins can view support access to their lab"
  on public.support_access_log for select to authenticated
  using (public.lab_role(lab_id) = 'admin');

drop trigger if exists internal_audit_log_append_only on public.internal_audit_log;
create trigger internal_audit_log_append_only
  before update or delete on public.internal_audit_log
  for each row execute function public.forbid_audit_change();

drop trigger if exists support_access_log_append_only on public.support_access_log;
create trigger support_access_log_append_only
  before update or delete on public.support_access_log
  for each row execute function public.forbid_audit_change();

-- Records an internal action (also used by the server for invites and test emails).
create or replace function public.log_internal_action(p_action text, p_lab_id uuid default null, p_details jsonb default '{}')
returns void
language plpgsql
security definer
set search_path = public
as $$
begin
  perform public.require_platform_staff();
  insert into public.internal_audit_log (staff_id, action, lab_id, details)
  values (auth.uid(), left(p_action, 80), p_lab_id, coalesce(p_details, '{}'::jsonb));
end;
$$;

-- ---------------------------------------------------------------------------
-- 5. Support access (granted by a lab admin, 24 hours)
-- ---------------------------------------------------------------------------

create table if not exists public.support_access_grants (
  id uuid primary key default gen_random_uuid(),
  lab_id uuid not null references public.labs (id) on delete cascade,
  granted_by uuid not null references auth.users (id),
  granted_at timestamptz not null default now(),
  expires_at timestamptz not null default (now() + interval '24 hours'),
  revoked_at timestamptz,
  revoked_by uuid references auth.users (id)
);

create index if not exists support_access_grants_lab_idx on public.support_access_grants (lab_id, expires_at desc);

alter table public.support_access_grants enable row level security;

drop policy if exists "Members can view their lab's support access" on public.support_access_grants;
create policy "Members can view their lab's support access"
  on public.support_access_grants for select to authenticated
  using (public.is_lab_member(lab_id));

create or replace function public.support_access_active(p_lab_id uuid)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (
    select 1 from public.support_access_grants
    where lab_id = p_lab_id and revoked_at is null and now() < expires_at and now() >= granted_at
  );
$$;

-- A lab admin lets OpenDesk staff see the lab's cases for 24 hours.
create or replace function public.grant_support_access(p_lab_id uuid)
returns timestamptz
language plpgsql
security definer
set search_path = public
as $$
declare
  v_until timestamptz := now() + interval '24 hours';
begin
  if coalesce(public.lab_role(p_lab_id), '') <> 'admin' then
    raise exception 'Only a lab admin can allow support access.' using errcode = '42501';
  end if;
  update public.support_access_grants set revoked_at = now(), revoked_by = auth.uid()
  where lab_id = p_lab_id and revoked_at is null and expires_at > now();
  insert into public.support_access_grants (lab_id, granted_by, granted_at, expires_at)
  values (p_lab_id, auth.uid(), now(), v_until);
  return v_until;
end;
$$;

create or replace function public.revoke_support_access(p_lab_id uuid)
returns void
language plpgsql
security definer
set search_path = public
as $$
begin
  if coalesce(public.lab_role(p_lab_id), '') <> 'admin' then
    raise exception 'Only a lab admin can end support access.' using errcode = '42501';
  end if;
  update public.support_access_grants set revoked_at = now(), revoked_by = auth.uid()
  where lab_id = p_lab_id and revoked_at is null and expires_at > now();
end;
$$;

-- The lab's cases for staff (biopsy number, status, dates; no text), only
-- with access granted. Logged.
create or replace function public.support_lab_cases(p_lab_id uuid)
returns table (id uuid, biopsy_no text, status text, is_test boolean, created_at timestamptz, updated_at timestamptz)
language plpgsql
security definer
set search_path = public
as $$
begin
  perform public.require_platform_staff();
  if not public.support_access_active(p_lab_id) then
    raise exception 'This lab hasn''t granted support access.' using errcode = '42501';
  end if;
  insert into public.support_access_log (staff_id, lab_id, case_id, action) values (auth.uid(), p_lab_id, null, 'list_cases');
  return query
    select c.id, c.biopsy_no, c.status, c.is_test, c.created_at, c.updated_at
    from public.cases c where c.lab_id = p_lab_id
    order by c.created_at desc limit 200;
end;
$$;

-- One case's report for staff, only with access granted. Logged.
create or replace function public.support_view_case(p_case_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_case record;
begin
  perform public.require_platform_staff();
  select id, lab_id, biopsy_no, status, is_test, created_at into v_case from public.cases where id = p_case_id;
  if not found or not public.support_access_active(v_case.lab_id) then
    raise exception 'This lab hasn''t granted support access.' using errcode = '42501';
  end if;
  insert into public.support_access_log (staff_id, lab_id, case_id, action) values (auth.uid(), v_case.lab_id, p_case_id, 'view_case');
  return jsonb_build_object(
    'id', v_case.id,
    'lab_id', v_case.lab_id,
    'biopsy_no', v_case.biopsy_no,
    'status', v_case.status,
    'is_test', v_case.is_test,
    'created_at', v_case.created_at,
    'sections', coalesce((
      select jsonb_agg(jsonb_build_object('section_key', s.section_key, 'text', s.text) order by s.section_key)
      from public.case_sections s where s.case_id = p_case_id), '[]'::jsonb)
  );
end;
$$;

-- ---------------------------------------------------------------------------
-- 6. The console's functions (counts, dates, settings, usage — no report text)
-- ---------------------------------------------------------------------------

-- Start of the current month in India.
create or replace function public.month_start_ist()
returns timestamptz
language sql
stable
as $$
  select date_trunc('month', now() at time zone 'Asia/Kolkata') at time zone 'Asia/Kolkata';
$$;

create or replace function public.internal_labs()
returns table (
  id uuid, name text, city text, status text, plan text, case_limit integer, trial_ends_at date, created_at timestamptz,
  members integer, cases_this_month integer, test_cases_this_month integer, last_activity timestamptz
)
language plpgsql
stable
security definer
set search_path = public
as $$
begin
  perform public.require_platform_staff();
  return query
    select l.id, l.name, l.city, l.status, l.plan, l.case_limit, l.trial_ends_at, l.created_at,
      (select count(*)::int from public.lab_members m where m.lab_id = l.id and m.deactivated_at is null),
      (select count(*)::int from public.cases c where c.lab_id = l.id and not c.is_test and c.created_at >= public.month_start_ist()),
      (select count(*)::int from public.cases c where c.lab_id = l.id and c.is_test and c.created_at >= public.month_start_ist()),
      greatest(
        (select max(c.updated_at) from public.cases c where c.lab_id = l.id),
        (select max(u.created_at) from public.ai_usage u where u.lab_id = l.id),
        (select max(e.sent_at) from public.email_log e join public.cases c on c.id = e.case_id where c.lab_id = l.id))
    from public.labs l
    order by l.name;
end;
$$;

-- AI and speech-to-text usage this month, per lab and model (the app prices it).
create or replace function public.internal_usage_this_month()
returns table (
  lab_id uuid, step text, model text, calls integer,
  input_tokens bigint, output_tokens bigint, cache_read_tokens bigint, cache_write_tokens bigint, audio_seconds numeric
)
language plpgsql
stable
security definer
set search_path = public
as $$
begin
  perform public.require_platform_staff();
  return query
    select u.lab_id, u.step, u.model, count(*)::int,
      sum(u.input_tokens)::bigint, sum(u.output_tokens)::bigint, sum(u.cache_read_tokens)::bigint, sum(u.cache_write_tokens)::bigint,
      coalesce(sum(u.audio_seconds), 0)
    from public.ai_usage u
    where u.created_at >= public.month_start_ist()
    group by u.lab_id, u.step, u.model;
end;
$$;

-- One lab: settings, members (with emails), onboarding checklist, support access.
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
    'support_access_until', (
      select max(g.expires_at) from public.support_access_grants g
      where g.lab_id = l.id and g.revoked_at is null and g.expires_at > now())
  );
end;
$$;

-- The new lab wizard, in one go. p: { name, city, report_header, report_email,
-- biopsy_pattern, heading_words, glossary[], templates[{name, section_key,
-- trigger_phrases[], body}], test_biopsy_numbers[], status, plan,
-- case_limit, trial_ends_at, demo_request_id }. People are invited
-- afterwards by the server (Supabase Auth).
create or replace function public.internal_create_lab(p jsonb)
returns uuid
language plpgsql
security definer
set search_path = public
as $$
declare
  v_id uuid;
  t jsonb;
  v_name text := nullif(btrim(p ->> 'name'), '');
  v_email text := nullif(btrim(p ->> 'report_email'), '');
begin
  perform public.require_platform_staff();
  if v_name is null then
    raise exception 'The lab needs a name.' using errcode = '22023';
  end if;
  if v_email is null or v_email !~ '^[^\s@]+@[^\s@]+\.[^\s@]+$' then
    raise exception 'The report email doesn''t look right.' using errcode = '22023';
  end if;
  if exists (select 1 from public.labs where lower(name) = lower(v_name)) then
    raise exception 'A lab with this name already exists.' using errcode = 'OD409';
  end if;

  insert into public.labs (name, city, report_header, report_email, biopsy_pattern, heading_words, glossary,
                           test_biopsy_numbers, status, plan, case_limit, trial_ends_at)
  values (
    v_name,
    nullif(btrim(p ->> 'city'), ''),
    nullif(btrim(p ->> 'report_header'), ''),
    v_email,
    nullif(btrim(p ->> 'biopsy_pattern'), ''),
    coalesce(p -> 'heading_words', '{}'::jsonb),
    coalesce(array(select jsonb_array_elements_text(coalesce(p -> 'glossary', '[]'::jsonb))), '{}'),
    coalesce(array(select upper(regexp_replace(x, '\s+', '', 'g')) from jsonb_array_elements_text(coalesce(p -> 'test_biopsy_numbers', '[]'::jsonb)) as x), '{}'),
    coalesce(nullif(p ->> 'status', ''), 'trial'),
    nullif(btrim(p ->> 'plan'), ''),
    nullif(p ->> 'case_limit', '')::int,
    nullif(p ->> 'trial_ends_at', '')::date)
  returning id into v_id;

  for t in select value from jsonb_array_elements(coalesce(p -> 'templates', '[]'::jsonb)) loop
    insert into public.section_templates (lab_id, name, trigger_phrases, section_key, body, created_by)
    values (v_id, t ->> 'name',
            coalesce(array(select jsonb_array_elements_text(coalesce(t -> 'trigger_phrases', '[]'::jsonb))), '{}'),
            t ->> 'section_key', t ->> 'body', auth.uid());
  end loop;

  if nullif(p ->> 'demo_request_id', '') is not null then
    update public.demo_requests set status = 'converted', lab_id = v_id, updated_at = now()
    where id = (p ->> 'demo_request_id')::uuid;
  end if;

  insert into public.internal_audit_log (staff_id, action, lab_id, details)
  values (auth.uid(), 'create_lab', v_id, jsonb_build_object('name', v_name, 'plan', p ->> 'plan', 'status', coalesce(nullif(p ->> 'status', ''), 'trial'),
          'templates', jsonb_array_length(coalesce(p -> 'templates', '[]'::jsonb))));
  return v_id;
end;
$$;

-- Plan, case limit, trial end and status (pause / reactivate). p: any of
-- { status, plan, case_limit, trial_ends_at }.
create or replace function public.internal_update_lab(p_lab_id uuid, p jsonb)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_old public.labs%rowtype;
begin
  perform public.require_platform_staff();
  select * into v_old from public.labs where id = p_lab_id for update;
  if not found then
    raise exception 'Lab not found' using errcode = '22023';
  end if;
  update public.labs set
    status = case when p ? 'status' then p ->> 'status' else status end,
    plan = case when p ? 'plan' then nullif(btrim(p ->> 'plan'), '') else plan end,
    case_limit = case when p ? 'case_limit' then nullif(p ->> 'case_limit', '')::int else case_limit end,
    trial_ends_at = case when p ? 'trial_ends_at' then nullif(p ->> 'trial_ends_at', '')::date else trial_ends_at end
  where id = p_lab_id;
  insert into public.internal_audit_log (staff_id, action, lab_id, details)
  values (auth.uid(),
          case when p ? 'status' and p ->> 'status' = 'paused' then 'pause_lab'
               when p ? 'status' and v_old.status = 'paused' then 'reactivate_lab'
               else 'update_lab' end,
          p_lab_id,
          jsonb_build_object('before', jsonb_build_object('status', v_old.status, 'plan', v_old.plan, 'case_limit', v_old.case_limit, 'trial_ends_at', v_old.trial_ends_at),
                             'after', p));
end;
$$;

-- Deactivate (or reactivate) a member of a lab.
create or replace function public.internal_set_member_active(p_lab_id uuid, p_user_id uuid, p_active boolean)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_rows integer;
begin
  perform public.require_platform_staff();
  perform set_config('opendesk.trusted', 'on', true);
  update public.lab_members set deactivated_at = case when p_active then null else now() end
  where lab_id = p_lab_id and user_id = p_user_id;
  get diagnostics v_rows = row_count;
  if v_rows = 0 then
    raise exception 'That person isn''t in this lab.' using errcode = '22023';
  end if;
  insert into public.internal_audit_log (staff_id, action, lab_id, details)
  values (auth.uid(), case when p_active then 'reactivate_member' else 'deactivate_member' end, p_lab_id, jsonb_build_object('user_id', p_user_id));
end;
$$;

create or replace function public.internal_demo_requests()
returns setof public.demo_requests
language plpgsql
stable
security definer
set search_path = public
as $$
begin
  perform public.require_platform_staff();
  return query select * from public.demo_requests order by created_at desc limit 500;
end;
$$;

create or replace function public.internal_set_demo_status(p_id uuid, p_status text)
returns void
language plpgsql
security definer
set search_path = public
as $$
begin
  perform public.require_platform_staff();
  if p_status not in ('new', 'contacted', 'converted', 'closed') then
    raise exception 'Unknown status' using errcode = '22023';
  end if;
  update public.demo_requests set status = p_status, updated_at = now() where id = p_id;
  insert into public.internal_audit_log (staff_id, action, lab_id, details)
  values (auth.uid(), 'demo_request_status', null, jsonb_build_object('demo_request_id', p_id, 'status', p_status));
end;
$$;

-- Recent internal actions and support views, with who did them.
create or replace function public.internal_audit(p_limit integer default 200)
returns jsonb
language plpgsql
stable
security definer
set search_path = public, auth
as $$
begin
  perform public.require_platform_staff();
  return jsonb_build_object(
    'actions', coalesce((
      select jsonb_agg(x order by x.created_at desc) from (
        select a.created_at, a.action, a.details, l.name as lab, u.email as staff
        from public.internal_audit_log a
        left join public.labs l on l.id = a.lab_id
        left join auth.users u on u.id = a.staff_id
        order by a.created_at desc limit least(coalesce(p_limit, 200), 1000)) x), '[]'::jsonb),
    'support_views', coalesce((
      select jsonb_agg(x order by x.viewed_at desc) from (
        select s.viewed_at, s.action, l.name as lab, c.biopsy_no, u.email as staff
        from public.support_access_log s
        left join public.labs l on l.id = s.lab_id
        left join public.cases c on c.id = s.case_id
        left join auth.users u on u.id = s.staff_id
        order by s.viewed_at desc limit least(coalesce(p_limit, 200), 1000)) x), '[]'::jsonb)
  );
end;
$$;

-- ---------------------------------------------------------------------------
-- Who may call what
-- ---------------------------------------------------------------------------

revoke execute on function public.my_platform_role() from public, anon;
revoke execute on function public.is_platform_staff() from public, anon;
revoke execute on function public.require_platform_staff() from public, anon;
revoke execute on function public.log_internal_action(text, uuid, jsonb) from public, anon;
revoke execute on function public.grant_support_access(uuid) from public, anon;
revoke execute on function public.revoke_support_access(uuid) from public, anon;
revoke execute on function public.support_lab_cases(uuid) from public, anon;
revoke execute on function public.support_view_case(uuid) from public, anon;
revoke execute on function public.internal_labs() from public, anon;
revoke execute on function public.internal_usage_this_month() from public, anon;
revoke execute on function public.internal_lab_detail(uuid) from public, anon;
revoke execute on function public.internal_create_lab(jsonb) from public, anon;
revoke execute on function public.internal_update_lab(uuid, jsonb) from public, anon;
revoke execute on function public.internal_set_member_active(uuid, uuid, boolean) from public, anon;
revoke execute on function public.internal_demo_requests() from public, anon;
revoke execute on function public.internal_set_demo_status(uuid, text) from public, anon;
revoke execute on function public.internal_audit(integer) from public, anon;

grant execute on function public.my_platform_role() to authenticated;
grant execute on function public.is_platform_staff() to authenticated;
grant execute on function public.require_platform_staff() to authenticated;
grant execute on function public.log_internal_action(text, uuid, jsonb) to authenticated;
grant execute on function public.grant_support_access(uuid) to authenticated;
grant execute on function public.revoke_support_access(uuid) to authenticated;
grant execute on function public.support_lab_cases(uuid) to authenticated;
grant execute on function public.support_view_case(uuid) to authenticated;
grant execute on function public.internal_labs() to authenticated;
grant execute on function public.internal_usage_this_month() to authenticated;
grant execute on function public.internal_lab_detail(uuid) to authenticated;
grant execute on function public.internal_create_lab(jsonb) to authenticated;
grant execute on function public.internal_update_lab(uuid, jsonb) to authenticated;
grant execute on function public.internal_set_member_active(uuid, uuid, boolean) to authenticated;
grant execute on function public.internal_demo_requests() to authenticated;
grant execute on function public.internal_set_demo_status(uuid, text) to authenticated;
grant execute on function public.internal_audit(integer) to authenticated;
