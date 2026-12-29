-- Weekly edit summary for the internal console (and a lab's own Settings).
--
-- INTERNAL STATS ONLY. This reads lab_edits, but returns ONLY the three
-- columns needed to count activity:
--   - section_key  (which section was edited)
--   - changes      (the de-identified "from -> to" word swaps already used
--                   for learning; never full report wording)
--   - created_at   (when, so we can window by week)
-- It deliberately NEVER returns lab_edits.ai_text or lab_edits.final_text,
-- which hold the (de-identified) section wording. The aggregation into
-- most-edited sections and repeated corrections happens in the app from
-- these counts; no report text leaves the database.
--
-- Access mirrors lab_weekly_stats: a member of the lab, or OpenDesk platform
-- staff. Additive only (new function + grants); nothing is altered or dropped.

create or replace function public.lab_edit_activity(p_lab_id uuid, p_days integer default 7)
returns table (
  section_key text,
  changes jsonb,
  created_at timestamptz
)
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_days integer := greatest(1, least(coalesce(p_days, 7), 365));
  v_start timestamptz := now() - make_interval(days => v_days);
begin
  -- Only a member of this lab, or OpenDesk platform staff, may read these
  -- counts. They carry no report text.
  if not (public.is_lab_member(p_lab_id) or public.my_platform_role() is not null) then
    raise exception 'Not allowed' using errcode = '42501';
  end if;

  return query
  select e.section_key, e.changes, e.created_at
  from public.lab_edits e
  join public.cases c on c.id = e.case_id
  where e.lab_id = p_lab_id
    and e.created_at >= v_start
    and coalesce(c.is_test, false) = false
    and coalesce(c.archived, false) = false
  order by e.created_at;
end;
$$;

revoke execute on function public.lab_edit_activity(uuid, integer) from public, anon;
grant execute on function public.lab_edit_activity(uuid, integer) to authenticated;
