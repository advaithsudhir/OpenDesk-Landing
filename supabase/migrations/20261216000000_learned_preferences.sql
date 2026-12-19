-- OpenDesk: learned preferences (approvable lab rules).
--
-- When a lab makes the same small edit again and again, the doctor can
-- approve it as a rule the app applies automatically from then on. SAFETY
-- lives in the app (lib/pipeline/preferences.ts) AND here: a rule may only
-- change spelling, formatting, wording style or placement. Anything that
-- touches a number (digits, spelled numbers or Roman numerals), a negation,
-- a side/laterality, a critical word or a diagnosis is only ever offered as
-- a suggestion (auto = false), never applied automatically. The pipeline
-- re-checks every rule's safety before applying it and runs the code checks
-- again afterwards, so an unsafe rule can never change a report on its own.
--
-- Safe to re-run. Run after 20261215000000_edit_name.sql.

-- ---------------------------------------------------------------------------
-- 1. learned_preferences
-- ---------------------------------------------------------------------------

create table if not exists public.learned_preferences (
  id uuid primary key default gen_random_uuid(),
  lab_id uuid not null references public.labs (id) on delete cascade,
  report_type text not null default 'histopathology',
  from_text text not null,
  to_text text not null,
  kind text not null default 'wording' check (kind in ('format', 'spelling', 'wording', 'placement')),
  -- May be applied automatically (true) or only ever offered as a suggestion (false).
  auto boolean not null default false,
  -- suggested: a candidate the doctor hasn't decided on. approved: a live
  -- rule. off: approved then switched off. declined: "No, don't suggest this".
  status text not null default 'suggested' check (status in ('suggested', 'approved', 'off', 'declined')),
  occurrences integer not null default 0,
  created_at timestamptz not null default now(),
  decided_by uuid references auth.users (id),
  decided_at timestamptz
);

-- One row per distinct edit in a lab (case-insensitive).
create unique index if not exists learned_preferences_unique
  on public.learned_preferences (lab_id, report_type, lower(from_text), lower(to_text));
create index if not exists learned_preferences_lab_idx
  on public.learned_preferences (lab_id, report_type, status);

alter table public.learned_preferences enable row level security;

-- Members can see their lab's preferences. All writes go through the
-- functions below (doctor/admin only); there is no direct write policy.
drop policy if exists "Members can view learned preferences" on public.learned_preferences;
create policy "Members can view learned preferences"
  on public.learned_preferences for select to authenticated
  using (public.is_lab_member(lab_id));

-- ---------------------------------------------------------------------------
-- 2. set_learned_pref: approve / turn off / decline a preference (upsert)
-- ---------------------------------------------------------------------------

-- Doctors and admins only. Creates the row if it's a candidate the lab
-- hasn't stored yet (e.g. one the app worked out from repeated edits), or
-- updates the existing row's status/auto. p_auto is honoured only as a
-- ceiling: the pipeline re-checks safety before applying, so a wrong
-- p_auto can never make an unsafe change.
create or replace function public.set_learned_pref(
  p_lab_id uuid,
  p_report_type text,
  p_from text,
  p_to text,
  p_kind text,
  p_auto boolean,
  p_status text
)
returns uuid
language plpgsql
security definer
set search_path = public
as $$
declare
  v_id uuid;
begin
  if auth.uid() is null then
    raise exception 'Not logged in' using errcode = '42501';
  end if;
  if coalesce(public.lab_role(p_lab_id), '') not in ('doctor', 'admin') then
    raise exception 'Only a doctor or admin can change learned preferences' using errcode = '42501';
  end if;
  if coalesce(btrim(p_from), '') = '' or coalesce(btrim(p_to), '') = '' then
    raise exception 'A preference needs both the old and the new wording' using errcode = '22023';
  end if;
  if p_status not in ('suggested', 'approved', 'off', 'declined') then
    raise exception 'Unknown status' using errcode = '22023';
  end if;
  if p_kind not in ('format', 'spelling', 'wording', 'placement') then
    raise exception 'Unknown kind' using errcode = '22023';
  end if;

  insert into public.learned_preferences
    (lab_id, report_type, from_text, to_text, kind, auto, status, decided_by, decided_at)
  values
    (p_lab_id, coalesce(nullif(p_report_type, ''), 'histopathology'), btrim(p_from), btrim(p_to),
     p_kind, coalesce(p_auto, false), p_status, auth.uid(), now())
  on conflict (lab_id, report_type, lower(from_text), lower(to_text))
  do update set
    kind = excluded.kind,
    auto = excluded.auto,
    status = excluded.status,
    decided_by = auth.uid(),
    decided_at = now()
  returning id into v_id;

  return v_id;
end;
$$;

-- ---------------------------------------------------------------------------
-- 3. delete_learned_pref: remove a preference entirely
-- ---------------------------------------------------------------------------

create or replace function public.delete_learned_pref(p_id uuid)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_lab uuid;
begin
  if auth.uid() is null then
    raise exception 'Not logged in' using errcode = '42501';
  end if;
  select lab_id into v_lab from public.learned_preferences where id = p_id;
  if v_lab is null then
    return;
  end if;
  if coalesce(public.lab_role(v_lab), '') not in ('doctor', 'admin') then
    raise exception 'Only a doctor or admin can remove learned preferences' using errcode = '42501';
  end if;
  delete from public.learned_preferences where id = p_id;
end;
$$;

revoke execute on function public.set_learned_pref(uuid, text, text, text, text, boolean, text) from public, anon;
revoke execute on function public.delete_learned_pref(uuid) from public, anon;
grant execute on function public.set_learned_pref(uuid, text, text, text, text, boolean, text) to authenticated;
grant execute on function public.delete_learned_pref(uuid) to authenticated;
