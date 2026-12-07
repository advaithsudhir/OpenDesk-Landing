-- OpenDesk: onboarding (invites, first-time welcome, deactivated members).
-- Run after 20261211000000_report_sending.sql.
--
--  1. profiles.welcome_completed_at: the first-time welcome in the app is
--     shown once per user.
--  2. lab_members: invited_at / invited_by / accepted_at / first_login_at
--     (the onboarding checklist) and deactivated_at (a deactivated member
--     can no longer see or change anything in the lab).
--  3. The membership helpers used by every policy now ignore deactivated
--     members.
--  4. accept_invite, complete_welcome, mark_first_login: small functions
--     the app calls for the signed-in user.
--
-- Safe to re-run: every statement checks before it creates, adds or drops.

-- ---------------------------------------------------------------------------
-- 1–2. Columns
-- ---------------------------------------------------------------------------

alter table public.profiles add column if not exists welcome_completed_at timestamptz;

alter table public.lab_members
  add column if not exists invited_at timestamptz,
  add column if not exists invited_by uuid references auth.users (id),
  add column if not exists accepted_at timestamptz,
  add column if not exists first_login_at timestamptz,
  add column if not exists deactivated_at timestamptz;

-- Members who were there before invites existed count as accepted.
update public.lab_members set accepted_at = coalesce(accepted_at, now()) where invited_at is null and accepted_at is null;

-- Existing users have used the app already: don't show them the welcome.
update public.profiles p set welcome_completed_at = now()
where p.welcome_completed_at is null
  and exists (select 1 from public.lab_members m where m.user_id = p.id and m.invited_at is null);

-- ---------------------------------------------------------------------------
-- 3. Membership helpers: deactivated members don't count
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
    where lab_id = p_lab_id and user_id = auth.uid() and deactivated_at is null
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
  where lab_id = p_lab_id and user_id = auth.uid() and deactivated_at is null;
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
    where c.id = p_case_id and m.user_id = auth.uid() and m.deactivated_at is null
  );
$$;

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
      and m.deactivated_at is null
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
    where s.id = p_section_id and m.user_id = auth.uid() and m.deactivated_at is null
  );
$$;

-- Invite, login and deactivation details are set only by OpenDesk's own
-- functions (they set the transaction-local flag opendesk.trusted, which
-- the API can't set) or the server, never by a direct update from the app.
create or replace function public.guard_lab_member_change()
returns trigger
language plpgsql
as $$
begin
  if auth.uid() is null or current_setting('opendesk.trusted', true) = 'on' then
    return new;
  end if;
  if new.deactivated_at is distinct from old.deactivated_at
     or new.invited_at is distinct from old.invited_at
     or new.invited_by is distinct from old.invited_by
     or new.accepted_at is distinct from old.accepted_at
     or new.first_login_at is distinct from old.first_login_at then
    raise exception 'These membership details are set by OpenDesk.' using errcode = '42501';
  end if;
  return new;
end;
$$;

drop trigger if exists lab_members_guard on public.lab_members;
create trigger lab_members_guard
  before update on public.lab_members
  for each row execute function public.guard_lab_member_change();

-- ---------------------------------------------------------------------------
-- 4. Functions for the signed-in user
-- ---------------------------------------------------------------------------

-- Finishes an invite: the user's name on their pending memberships and
-- profile. (The password is set through Supabase Auth by the app.)
create or replace function public.accept_invite(p_full_name text)
returns integer
language plpgsql
security definer
set search_path = public
as $$
declare
  v_name text := nullif(left(btrim(coalesce(p_full_name, '')), 100), '');
  v_rows integer;
begin
  if auth.uid() is null then
    raise exception 'Not logged in' using errcode = '42501';
  end if;
  if v_name is null then
    raise exception 'Enter your name.' using errcode = '22023';
  end if;
  perform set_config('opendesk.trusted', 'on', true);
  update public.lab_members
  set full_name = v_name, accepted_at = now(), first_login_at = coalesce(first_login_at, now())
  where user_id = auth.uid() and accepted_at is null and deactivated_at is null;
  get diagnostics v_rows = row_count;
  update public.profiles set full_name = v_name where id = auth.uid();
  return v_rows;
end;
$$;

create or replace function public.complete_welcome()
returns void
language sql
security definer
set search_path = public
as $$
  update public.profiles set welcome_completed_at = coalesce(welcome_completed_at, now()) where id = auth.uid();
$$;

create or replace function public.mark_first_login()
returns void
language plpgsql
security definer
set search_path = public
as $$
begin
  perform set_config('opendesk.trusted', 'on', true);
  update public.lab_members set first_login_at = now()
  where user_id = auth.uid() and first_login_at is null and deactivated_at is null;
end;
$$;

revoke execute on function public.accept_invite(text) from public, anon;
revoke execute on function public.complete_welcome() from public, anon;
revoke execute on function public.mark_first_login() from public, anon;
grant execute on function public.accept_invite(text) to authenticated;
grant execute on function public.complete_welcome() to authenticated;
grant execute on function public.mark_first_login() to authenticated;
