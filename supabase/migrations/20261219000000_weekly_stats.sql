-- OpenDesk: accuracy over time. A per-week summary of a lab's dictation
-- quality, as COUNTS ONLY — never any report text. Shown in the lab's
-- Settings and in the internal console.
--
-- Per ISO week (Monday), over approved, non-test cases bucketed by their
-- approval week:
--   cases               approved that week
--   sections_dictated   sections in those cases that were dictated
--   sections_unchanged  dictated sections the doctor left exactly as the AI
--                       wrote them (no later edit / accepted suggestion / move)
--   manual_edits        typed edits the doctor made (→ edits per case)
--   re_recordings       extra dictations into an already-dictated section
--   sugg_ignored        suggestions still pending on those cases (shown, never
--                       accepted or kept)
-- and, bucketed by when the feedback happened:
--   sugg_accepted       suggestions the doctor accepted
--   sugg_kept           suggestions the doctor kept as said
--
-- "Undone" history entries don't count (an entry is undone when a later
-- entry's `undoes` points at it). Safe to re-run. Run after
-- 20261216000000_learned_preferences.sql.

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
