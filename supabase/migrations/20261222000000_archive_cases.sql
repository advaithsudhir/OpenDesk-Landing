-- OpenDesk: archive a case.
--
-- A doctor or admin can archive a case to hide it: archived cases don't show in
-- the Cases list (there is a "Show archived" filter), don't count in stats,
-- accuracy or learning, and can't be approved or sent. Audit trails
-- (ai_usage, section_history, email_log) are never touched by archiving.
--
-- Safe to re-run.

-- 1. The flag ---------------------------------------------------------------
alter table public.cases
  add column if not exists archived boolean not null default false,
  add column if not exists archived_at timestamptz,
  add column if not exists archived_by uuid references auth.users (id);

-- 2. Archive / unarchive (doctor or admin only) -----------------------------
create or replace function public.set_case_archived(p_case_id uuid, p_archived boolean)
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
  select lab_id into v_lab from public.cases where id = p_case_id;
  if not found then
    raise exception 'Case not found' using errcode = '42501';
  end if;
  if coalesce(public.lab_role(v_lab), '') not in ('doctor', 'admin') then
    raise exception 'Only a doctor or admin can archive a case.' using errcode = '42501';
  end if;
  update public.cases
    set archived = p_archived,
        archived_at = case when p_archived then now() else null end,
        archived_by = case when p_archived then auth.uid() else null end
    where id = p_case_id;
end;
$$;

revoke execute on function public.set_case_archived(uuid, boolean) from public, anon;
grant execute on function public.set_case_archived(uuid, boolean) to authenticated;

-- 3. An archived case can't be approved or sent -----------------------------
-- report_blockers is the single gate used by approve_case and the send path,
-- so one check here blocks both. (Re-created from 20261211, archived added.)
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

-- 4. Accuracy: archived cases are left out (re-created from 20261219). --------
create or replace function public.lab_weekly_stats(p_lab_id uuid, p_weeks integer default 12)
returns table (
  week date,
  cases integer,
  sections_dictated integer,
  sections_unchanged integer,
  manual_edits integer,
  re_recordings integer,
  sugg_accepted integer,
  sugg_kept integer,
  sugg_ignored integer
)
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_weeks integer := greatest(1, least(coalesce(p_weeks, 12), 104));
  v_start timestamptz := date_trunc('week', now()) - make_interval(weeks => v_weeks - 1);
begin
  -- Only a member of this lab, or OpenDesk platform staff, may read these
  -- counts. (They carry no report text.)
  if not (public.is_lab_member(p_lab_id) or public.my_platform_role() is not null) then
    raise exception 'Not allowed' using errcode = '42501';
  end if;

  return query
  with wk as (
    select generate_series(date_trunc('week', v_start), date_trunc('week', now()), interval '1 week')::date as wkd
  ),
  cs as (
    select c.id, date_trunc('week', c.approved_at)::date as wkd
    from public.cases c
    where c.lab_id = p_lab_id
      and c.approved_at is not null
      and coalesce(c.is_test, false) = false
      and coalesce(c.archived, false) = false
      and c.approved_at >= v_start
  ),
  sec as (
    select cs.wkd, s.id as section_id, coalesce(s.suggestions, '[]'::jsonb) as suggestions,
      (
        select count(*) from public.section_history h
        where h.section_id = s.id and h.source = 'dictation'
          and not exists (select 1 from public.section_history u where u.undoes = h.id)
      ) as dictations,
      (
        select max(h.seq) from public.section_history h
        where h.section_id = s.id and h.source = 'dictation'
          and not exists (select 1 from public.section_history u where u.undoes = h.id)
      ) as last_dict_seq
    from cs join public.case_sections s on s.case_id = cs.id
  ),
  sec2 as (
    select sec.wkd, sec.section_id, sec.suggestions, sec.dictations,
      (sec.dictations > 0 and not exists (
        select 1 from public.section_history h
        where h.section_id = sec.section_id
          and h.source in ('manual_edit', 'suggestion', 'move')
          and not exists (select 1 from public.section_history u where u.undoes = h.id)
          and h.seq > sec.last_dict_seq
      )) as unchanged
    from sec
  ),
  by_case as (
    select cs.wkd, count(*)::integer as cases from cs group by cs.wkd
  ),
  by_sec as (
    select sec2.wkd,
      count(*) filter (where sec2.dictations > 0)::integer as sections_dictated,
      count(*) filter (where sec2.unchanged)::integer as sections_unchanged,
      coalesce(sum(greatest(sec2.dictations - 1, 0)), 0)::integer as re_recordings,
      coalesce(sum(jsonb_array_length(sec2.suggestions)), 0)::integer as sugg_ignored
    from sec2 group by sec2.wkd
  ),
  by_edit as (
    select cs.wkd, count(*)::integer as manual_edits
    from cs
    join public.case_sections s on s.case_id = cs.id
    join public.section_history h on h.section_id = s.id
    where h.source = 'manual_edit'
      and not exists (select 1 from public.section_history u where u.undoes = h.id)
    group by cs.wkd
  ),
  by_fb as (
    select date_trunc('week', f.created_at)::date as wkd,
      count(*) filter (where f.accepted)::integer as sugg_accepted,
      count(*) filter (where not f.accepted)::integer as sugg_kept
    from public.suggestion_feedback f
    where f.lab_id = p_lab_id and f.created_at >= v_start
    group by date_trunc('week', f.created_at)::date
  )
  select
    wk.wkd,
    coalesce(by_case.cases, 0),
    coalesce(by_sec.sections_dictated, 0),
    coalesce(by_sec.sections_unchanged, 0),
    coalesce(by_edit.manual_edits, 0),
    coalesce(by_sec.re_recordings, 0),
    coalesce(by_fb.sugg_accepted, 0),
    coalesce(by_fb.sugg_kept, 0),
    coalesce(by_sec.sugg_ignored, 0)
  from wk
  left join by_case on by_case.wkd = wk.wkd
  left join by_sec on by_sec.wkd = wk.wkd
  left join by_edit on by_edit.wkd = wk.wkd
  left join by_fb on by_fb.wkd = wk.wkd
  order by wk.wkd;
end;
$$;

revoke execute on function public.lab_weekly_stats(uuid, integer) from public, anon;
grant execute on function public.lab_weekly_stats(uuid, integer) to authenticated;

-- 5. Internal stats: archived cases are left out (re-created from 20261221). --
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
      'first_approved', (select min(c.approved_at) from public.cases c where c.lab_id = l.id and not c.is_test and not c.archived),
      'first_email', (select min(e.sent_at) from public.email_log e join public.cases c on c.id = e.case_id where c.lab_id = l.id and not e.is_test and not c.archived)),
    'cases_this_month_by_type', coalesce((
      select jsonb_agg(jsonb_build_object('report_type', x.report_type, 'name', rt.name, 'cases', x.cases) order by x.cases desc, rt.name)
      from (
        select coalesce(c.report_type, 'histopathology') as report_type, count(*)::int as cases
        from public.cases c
        where c.lab_id = l.id and not c.is_test and not c.archived and c.created_at >= public.month_start_ist()
        group by coalesce(c.report_type, 'histopathology')) x
      left join public.report_types rt on rt.id = x.report_type), '[]'::jsonb),
    'support_access_until', (
      select max(g.expires_at) from public.support_access_grants g
      where g.lab_id = l.id and g.revoked_at is null and g.expires_at > now())
  );
end;
$$;
