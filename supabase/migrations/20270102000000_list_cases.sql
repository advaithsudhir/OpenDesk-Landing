-- Speed: a counts-only case list.
--
-- The Cases screen (and the prev/next queue on a case page) only needs, per
-- case, how many sections have text, how many sections there are, and how many
-- suggestions are pending — not the section text itself. Loading the list used
-- to embed case_sections(text, suggestions) for up to 500 cases, transferring
-- every report's full text on every list load and every case open. This
-- function returns the list columns and those three counts, computed in the
-- database, so no report text leaves it.
--
-- SECURITY INVOKER: it runs as the calling user, so the same row-level security
-- applies (a lab only ever sees its own cases and sections). Additive only:
-- a new function, nothing altered or dropped. Safe for the shared database.

create or replace function public.list_cases(p_lab_id uuid)
returns table (
  id uuid,
  biopsy_no text,
  heard_biopsy_no text,
  specimen_label text,
  report_type text,
  status text,
  created_at timestamptz,
  approved_at timestamptz,
  is_test boolean,
  archived boolean,
  filled integer,
  total integer,
  to_review integer,
  sent_at timestamptz
)
language sql
stable
security invoker
set search_path = public
as $$
  select
    c.id,
    c.biopsy_no,
    c.heard_biopsy_no,
    c.specimen_label,
    coalesce(c.report_type, 'histopathology') as report_type,
    c.status,
    c.created_at,
    c.approved_at,
    coalesce(c.is_test, false) as is_test,
    coalesce(c.archived, false) as archived,
    (select count(*)::int from public.case_sections s
       where s.case_id = c.id and btrim(s.text) <> '') as filled,
    (select count(*)::int from public.case_sections s
       where s.case_id = c.id) as total,
    (select coalesce(sum(jsonb_array_length(coalesce(s.suggestions, '[]'::jsonb))), 0)::int
       from public.case_sections s where s.case_id = c.id) as to_review,
    (select max(e.sent_at) from public.email_log e where e.case_id = c.id) as sent_at
  from public.cases c
  where c.lab_id = p_lab_id
  order by c.created_at desc
  limit 500;
$$;

revoke execute on function public.list_cases(uuid) from public, anon;
grant execute on function public.list_cases(uuid) to authenticated;
