-- OpenDesk: per-case AI usage, to measure the real cost per case.
-- Run after 20261129000000_histo_initial.sql.
--
-- One row per pipeline step per recording (transcription, splitter,
-- cleaner, checker). Holds numbers and model names only: never any report
-- text, transcript or error message.
--
-- Written by the server pipeline with the service-role client. Lab members
-- can read their lab's rows. Nobody can update or delete a row, the service
-- role included (forbid_audit_change trigger below).
--
-- Safe to re-run: every statement checks before it creates, adds or drops.
-- If you re-run an older migration, re-run every later one after it, in
-- order, so the newest version of each function and policy wins.

create table if not exists public.ai_usage (
  id uuid primary key default gen_random_uuid(),
  case_id uuid not null references public.cases (id) on delete cascade,
  step text not null check (step in ('transcription', 'splitter', 'cleaner', 'checker')),
  model text not null check (char_length(model) between 1 and 100),
  -- usage.input_tokens: uncached input only
  input_tokens integer not null default 0 check (input_tokens >= 0),
  output_tokens integer not null default 0 check (output_tokens >= 0),
  -- usage.cache_read_input_tokens / usage.cache_creation_input_tokens.
  -- Billed at different rates from input_tokens, so needed for real cost.
  cache_read_tokens integer not null default 0 check (cache_read_tokens >= 0),
  cache_write_tokens integer not null default 0 check (cache_write_tokens >= 0),
  -- Length of the audio sent to speech-to-text; null for the AI steps.
  audio_seconds numeric(8, 2) check (audio_seconds is null or audio_seconds >= 0),
  created_at timestamptz not null default now()
);

create index if not exists ai_usage_case_id_idx on public.ai_usage (case_id);

alter table public.ai_usage enable row level security;

-- Read: members of the case's lab. No insert, update or delete policy for
-- logged-in users, so only the server (service role) can add rows.
drop policy if exists "Members can view their lab's AI usage" on public.ai_usage;
create policy "Members can view their lab's AI usage"
  on public.ai_usage for select to authenticated
  using (public.is_case_member(case_id));

-- Append-only for everyone, the service role and SQL Editor included.
-- As with section_history and email_log, a case with usage rows can no
-- longer be deleted.
drop trigger if exists ai_usage_append_only on public.ai_usage;
create trigger ai_usage_append_only
  before update or delete on public.ai_usage
  for each row execute function public.forbid_audit_change();
