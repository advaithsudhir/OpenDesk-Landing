-- OpenDesk: how many low-confidence words speech-to-text passed on, per
-- transcription (a number only, never the words), so you can see whether
-- they reach the pipeline. Run after 20261207000000_undo_and_learning.sql.
--
-- Safe to re-run: every statement checks before it creates, adds or drops.
-- If you re-run an older migration, re-run every later one after it, in
-- order, so the newest version of each function and policy wins.

alter table public.ai_usage add column if not exists low_confidence_words integer
  check (low_confidence_words is null or low_confidence_words >= 0);
