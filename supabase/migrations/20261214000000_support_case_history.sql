-- OpenDesk: support access to a case's history (for quality review).
-- Run after 20261213000001_platform_owner.sql.
--
-- Two read-only functions for OpenDesk staff, with the same rules as
-- support_view_case: staff with two-step login done in this session, and
-- only while the lab's admin has allowed support access (24 hours). Every
-- call is written to support_access_log, which the lab's admin can see.
--
--  1. support_case_history(case): per section, the final text, what
--     speech-to-text heard, every version (the AI's drafts, typed edits,
--     accepted suggestions, moves, undos), the suggestions that were
--     showing, and the check results; plus the case's "Not placed" text.
--  2. support_lab_feedback(lab): the lab's suggestion outcomes (accepted or
--     kept as said), which aren't linked to a case.
--
-- Nothing is changed. Safe to re-run.

create or replace function public.support_case_history(p_case_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_case record;
begin
  perform public.require_platform_staff();
  select id, lab_id, biopsy_no, status, is_test, approved_at, created_at into v_case from public.cases where id = p_case_id;
  if not found or not public.support_access_active(v_case.lab_id) then
    raise exception 'This lab hasn''t granted support access.' using errcode = '42501';
  end if;
  insert into public.support_access_log (staff_id, lab_id, case_id, action) values (auth.uid(), v_case.lab_id, p_case_id, 'view_case_history');

  return jsonb_build_object(
    'case', jsonb_build_object(
      'id', v_case.id, 'biopsy_no', v_case.biopsy_no, 'status', v_case.status, 'is_test', v_case.is_test,
      'approved_at', v_case.approved_at, 'created_at', v_case.created_at),
    'sections', coalesce((
      select jsonb_agg(jsonb_build_object(
        'section_key', s.section_key,
        'text', s.text,
        'raw_transcript', s.raw_transcript,
        'check_issues', s.check_issues,
        'needs_review', s.needs_review,
        'suggestions', s.suggestions,
        'auto_changes', s.auto_changes,
        'ai_flags', s.ai_flags,
        'history', coalesce((
          select jsonb_agg(jsonb_build_object(
            'seq', h.seq,
            'source', h.source,
            'raw_transcript', h.raw_transcript,
            'text_before', h.text_before,
            'text_after', h.text_after,
            'suggestions_before', h.suggestions_before,
            'check_issues_before', h.check_issues_before,
            'undone', exists (select 1 from public.section_history u where u.undoes = h.id),
            'created_at', h.created_at) order by h.seq)
          from public.section_history h where h.section_id = s.id), '[]'::jsonb)) order by s.section_key)
      from public.case_sections s where s.case_id = p_case_id), '[]'::jsonb),
    'unplaced', coalesce((
      select jsonb_agg(jsonb_build_object(
        'text', u.text, 'reason', u.reason, 'likely_section', u.likely_section,
        'resolution', u.resolution, 'moved_to', u.moved_to) order by u.created_at)
      from public.unplaced_text u where u.case_id = p_case_id), '[]'::jsonb)
  );
end;
$$;

create or replace function public.support_lab_feedback(p_lab_id uuid)
returns table (kind text, heard_text text, suggested_text text, final_text text, accepted boolean, created_at timestamptz)
language plpgsql
security definer
set search_path = public
as $$
begin
  perform public.require_platform_staff();
  if not public.support_access_active(p_lab_id) then
    raise exception 'This lab hasn''t granted support access.' using errcode = '42501';
  end if;
  insert into public.support_access_log (staff_id, lab_id, case_id, action) values (auth.uid(), p_lab_id, null, 'view_feedback');
  return query
    select f.kind, f.heard_text, f.suggested_text, f.final_text, f.accepted, f.created_at
    from public.suggestion_feedback f where f.lab_id = p_lab_id
    order by f.created_at;
end;
$$;

revoke execute on function public.support_case_history(uuid) from public, anon;
revoke execute on function public.support_lab_feedback(uuid) from public, anon;
grant execute on function public.support_case_history(uuid) to authenticated;
grant execute on function public.support_lab_feedback(uuid) to authenticated;
