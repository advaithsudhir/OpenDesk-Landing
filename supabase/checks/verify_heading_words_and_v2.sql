-- Read-only check: does everything from 20261205000000_heading_words.sql
-- and 20261206000000_pipeline_v2.sql exist? Changes nothing.
-- Paste into the Supabase SQL Editor and run. Rows with ok = false are
-- listed first; all true means both migrations are fully applied.

with
fn as (
  select p.proname as name, pg_get_function_identity_arguments(p.oid) as args, pg_get_functiondef(p.oid) as body
  from pg_proc p join pg_namespace n on n.oid = p.pronamespace
  where n.nspname = 'public'
),
col as (
  select table_name, column_name from information_schema.columns where table_schema = 'public'
),
trg as (
  select t.tgname as name, c.relname as tbl
  from pg_trigger t join pg_class c on c.oid = t.tgrelid join pg_namespace n on n.oid = c.relnamespace
  where n.nspname = 'public' and not t.tgisinternal
),
pol as (
  select tablename, policyname from pg_policies where schemaname = 'public'
),
chk as (
  select conrelid::regclass::text as tbl, pg_get_constraintdef(oid) as def
  from pg_constraint where contype = 'c' and connamespace = 'public'::regnamespace
)
select check_name, ok from (values
  -- 20261205 heading_words
  ('0205 labs.heading_words column', exists (select 1 from col where table_name = 'labs' and column_name = 'heading_words')),
  ('0205 unplaced_text.likely_section column', exists (select 1 from col where table_name = 'unplaced_text' and column_name = 'likely_section')),
  ('0205 guard_report_email covers heading_words', exists (select 1 from fn where name = 'guard_report_email' and body like '%heading_words%')),
  ('0205 apply_dictation saves likely_section', exists (select 1 from fn where name = 'apply_dictation' and body like '%likely_section%')),

  -- 20261206 pipeline_v2: report types
  ('0206 table report_types', to_regclass('public.report_types') is not null),
  ('0206 table report_type_sections', to_regclass('public.report_type_sections') is not null),
  -- (read with query_to_xml so a missing table gives false instead of an error)
  ('0206 histopathology report type', case when to_regclass('public.report_types') is null then false else
      (xpath('/row/n/text()', query_to_xml(
        'select count(*) as n from public.report_types where id = ''histopathology''', false, true, '')))[1]::text::int = 1 end),
  ('0206 histopathology has its 5 sections', case when to_regclass('public.report_type_sections') is null then false else
      (xpath('/row/n/text()', query_to_xml(
        'select count(*) as n from public.report_type_sections where report_type = ''histopathology'' and section_key in '
        || '(''clinical_details'', ''nature_of_specimen'', ''macroscopy'', ''microscopy'', ''diagnosis'')', false, true, '')))[1]::text::int = 5 end),
  ('0206 RLS on report_types', coalesce((select relrowsecurity from pg_class where oid = to_regclass('public.report_types')), false)),
  ('0206 RLS on report_type_sections', coalesce((select relrowsecurity from pg_class where oid = to_regclass('public.report_type_sections')), false)),
  ('0206 policy: read report types', exists (select 1 from pol where tablename = 'report_types')),
  ('0206 policy: read report type sections', exists (select 1 from pol where tablename = 'report_type_sections')),
  ('0206 cases.report_type column', exists (select 1 from col where table_name = 'cases' and column_name = 'report_type')),
  ('0206 section_templates.report_type column', exists (select 1 from col where table_name = 'section_templates' and column_name = 'report_type')),
  ('0206 no fixed section list left on case_sections', not exists (select 1 from chk where tbl = 'case_sections' and def like '%clinical_details%')),
  ('0206 no fixed section list left on section_templates', not exists (select 1 from chk where tbl = 'section_templates' and def like '%clinical_details%')),
  ('0206 no fixed section list left on unplaced_text', not exists (select 1 from chk where tbl = 'unplaced_text' and def like '%clinical_details%')),
  ('0206 function is_report_section', exists (select 1 from fn where name = 'is_report_section')),
  ('0206 function check_case_section_key', exists (select 1 from fn where name = 'check_case_section_key')),
  ('0206 function check_template_section_key', exists (select 1 from fn where name = 'check_template_section_key')),
  ('0206 function check_unplaced_section_keys', exists (select 1 from fn where name = 'check_unplaced_section_keys')),
  ('0206 function forbid_report_type_change', exists (select 1 from fn where name = 'forbid_report_type_change')),
  ('0206 trigger case_sections_check_key', exists (select 1 from trg where name = 'case_sections_check_key' and tbl = 'case_sections')),
  ('0206 trigger section_templates_check_key', exists (select 1 from trg where name = 'section_templates_check_key' and tbl = 'section_templates')),
  ('0206 trigger unplaced_text_check_keys', exists (select 1 from trg where name = 'unplaced_text_check_keys' and tbl = 'unplaced_text')),
  ('0206 trigger cases_report_type_fixed', exists (select 1 from trg where name = 'cases_report_type_fixed' and tbl = 'cases')),
  ('0206 create_case_sections uses report_type_sections', exists (select 1 from fn where name = 'create_case_sections' and body like '%report_type_sections%')),

  -- 20261206 pipeline_v2: suggestions on sections
  ('0206 case_sections.suggestions column', exists (select 1 from col where table_name = 'case_sections' and column_name = 'suggestions')),
  ('0206 case_sections.auto_changes column', exists (select 1 from col where table_name = 'case_sections' and column_name = 'auto_changes')),
  ('0206 case_sections.check_source column', exists (select 1 from col where table_name = 'case_sections' and column_name = 'check_source')),

  -- 20261206 pipeline_v2: suggestion feedback
  ('0206 table suggestion_feedback', to_regclass('public.suggestion_feedback') is not null),
  ('0206 RLS on suggestion_feedback', coalesce((select relrowsecurity from pg_class where oid = to_regclass('public.suggestion_feedback')), false)),
  ('0206 policy: view suggestion feedback', exists (select 1 from pol where tablename = 'suggestion_feedback' and policyname = 'Members can view their lab''s suggestion feedback')),
  ('0206 policy: add suggestion feedback', exists (select 1 from pol where tablename = 'suggestion_feedback' and policyname = 'Members can add suggestion feedback as themselves')),
  ('0206 trigger suggestion_feedback_append_only', exists (select 1 from trg where name = 'suggestion_feedback_append_only' and tbl = 'suggestion_feedback')),

  -- 20261206 pipeline_v2: ai_usage and save functions
  ('0206 ai_usage allows step ''segmenter''', exists (select 1 from chk where tbl = 'ai_usage' and def like '%segmenter%')),
  ('0206 apply_dictation saves suggestions/check_source', exists (select 1 from fn where name = 'apply_dictation' and body like '%check_source%' and body like '%suggestions%')),
  ('0206 function refresh_case_status', exists (select 1 from fn where name = 'refresh_case_status')),
  ('0206 create_case_from_dictation takes p_report_type', exists (select 1 from fn where name = 'create_case_from_dictation' and args like '%p_report_type%')),
  ('0206 old 5-argument create_case_from_dictation removed', not exists (select 1 from fn where name = 'create_case_from_dictation' and args not like '%p_report_type%')),
  ('0206 edit_section updates check_source', exists (select 1 from fn where name = 'edit_section' and body like '%check_source%')),
  ('0206 function save_suggestion_outcome', exists (select 1 from fn where name = 'save_suggestion_outcome'))
) as t(check_name, ok)
order by ok, check_name;
