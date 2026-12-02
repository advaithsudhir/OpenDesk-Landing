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
--
-- Safe to re-run: every statement checks before it creates, adds or drops.
-- If you re-run an older migration, re-run every later one after it, in
-- order, so the newest version of each function and policy wins.

alter table public.labs add column if not exists match_decimals boolean not null default true;
