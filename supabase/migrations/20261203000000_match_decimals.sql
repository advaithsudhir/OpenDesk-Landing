-- OpenDesk: a lab setting for how numbers in multi-dimension measurements
-- are written. Run after 20261202000000_pipeline.sql.
--
-- match_decimals = true  (DAD Lab's style): if any dimension has decimals,
--   all dimensions of that measurement get the same number of decimals.
--   "two point five by two" -> "2.5 × 2.0 cm". Single numbers stay as said.
-- match_decimals = false: every number is written exactly as dictated.
--   "two point five by two" -> "2.5 × 2 cm".
--
-- On for every lab unless switched off. Any lab member can change it, like
-- the glossary.

alter table public.labs add column match_decimals boolean not null default true;
