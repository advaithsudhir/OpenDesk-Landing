-- OpenDesk: replace the placeholder FNAC and Pap cytology sections with the
-- real layout the lab uses. The first cytology migration
-- (20261231000000_cytology.sql) was already applied to the shared database
-- with placeholder sections; this migration brings those two types in line
-- with the real reports. Fluid cytology is left exactly as it was.
--
-- Safe because there are no cases of any cytology type yet (checked before
-- writing this): no case_sections rows reference the placeholder keys, so
-- removing them orphans nothing. If a cytology case somehow exists, archive it
-- first (it can only be a DAD Lab test case) before running this.
--
-- Histopathology and peripheral smear are untouched.
-- `npm run test:checks` simulates inserts, updates and deletes across all
-- migrations and compares the final sections to the config.
--
-- Safe to re-run: deletes and updates are idempotent; inserts are guarded.

-- FNAC: Specimen, Microscopy, Diagnosis (was Clinical details, Site / nature
-- of specimen, Microscopy, Impression / diagnosis).
update public.report_types set review_sections = array['microscopy', 'diagnosis'] where id = 'fnac';
delete from public.report_type_sections where report_type = 'fnac' and section_key in ('clinical_details', 'site_specimen', 'impression');
update public.report_type_sections set position = 2 where report_type = 'fnac' and section_key = 'microscopy';
insert into public.report_type_sections (report_type, section_key, label, position) values
  ('fnac', 'specimen', 'Specimen', 1),
  ('fnac', 'diagnosis', 'Diagnosis', 3)
on conflict (report_type, section_key) do nothing;

-- Pap smear: Clinical details, Nature of specimen, Microscopy, Diagnosis (was
-- Specimen type, Specimen adequacy, Microscopy, Interpretation, Organisms /
-- other findings, Recommendation).
update public.report_types set review_sections = array['microscopy', 'diagnosis'] where id = 'pap_smear';
delete from public.report_type_sections where report_type = 'pap_smear' and section_key in ('specimen_type', 'adequacy', 'interpretation', 'organisms', 'recommendation');
update public.report_type_sections set position = 3 where report_type = 'pap_smear' and section_key = 'microscopy';
insert into public.report_type_sections (report_type, section_key, label, position) values
  ('pap_smear', 'clinical_details', 'Clinical details', 1),
  ('pap_smear', 'nature_of_specimen', 'Nature of specimen', 2),
  ('pap_smear', 'diagnosis', 'Diagnosis', 4)
on conflict (report_type, section_key) do nothing;
