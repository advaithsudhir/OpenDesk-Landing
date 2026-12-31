-- OpenDesk: three cytology report types — FNAC, fluid cytology and Pap smear —
-- built like peripheral smear. Additive only: it inserts new report types and
-- their sections and nothing else, so it is safe for the shared/live database.
--
-- The section rows are kept in step with:
--   config/report-types/fnac.ts
--   config/report-types/fluid_cytology.ts
--   config/report-types/pap_smear.ts
-- `npm run test:checks` compares this seed against the config and fails if they
-- differ. The case number is the existing cases.biopsy_no column, shown with a
-- per-type label; no new column is needed. The per-(lab, report_type, number)
-- uniqueness was already widened in 20261221000000_peripheral_smear.sql.
--
-- Safe to re-run: every insert is guarded with "on conflict do nothing".

-- review_sections: a case is "to_review" only once these sections have text;
-- until then it stays "pending_micro". The diagnosis / impression is included
-- so a case with none can't be marked ready (see also requireDictated in
-- config, which flags it "Not dictated").
insert into public.report_types (id, name, review_sections) values
  ('fnac', 'FNAC', array['microscopy', 'diagnosis']),
  ('fluid_cytology', 'Fluid cytology', array['microscopy', 'impression']),
  ('pap_smear', 'Pap smear', array['microscopy', 'diagnosis'])
on conflict (id) do nothing;

insert into public.report_type_sections (report_type, section_key, label, position) values
  ('fnac', 'specimen', 'Specimen', 1),
  ('fnac', 'microscopy', 'Microscopy', 2),
  ('fnac', 'diagnosis', 'Diagnosis', 3),
  ('fluid_cytology', 'clinical_details', 'Clinical details', 1),
  ('fluid_cytology', 'specimen', 'Specimen', 2),
  ('fluid_cytology', 'microscopy', 'Microscopy', 3),
  ('fluid_cytology', 'impression', 'Impression', 4),
  ('pap_smear', 'clinical_details', 'Clinical details', 1),
  ('pap_smear', 'specimen', 'Nature of specimen', 2),
  ('pap_smear', 'microscopy', 'Microscopy', 3),
  ('pap_smear', 'diagnosis', 'Diagnosis', 4)
on conflict (report_type, section_key) do nothing;
