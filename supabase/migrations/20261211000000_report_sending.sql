-- OpenDesk: approve and email.
-- Run after 20261210000000_test_cases.sql.
--
--  1. email_log (append-only since the start) gets the details of each
--     send: subject, Resend message id, idempotency key (unique: one row
--     per send, so a double tap can't be recorded twice), test and
--     corrected flags. Only doctors and admins add rows.
--  2. report_blockers: why a case can't be approved yet (or null).
--  3. approve_case: uses report_blockers; a case approved again (a
--     corrected report) keeps its first edits, so "usual edits" aren't
--     counted twice.
--  4. finish_report_send: after the email went out, in one transaction:
--     approves (saving the style example unless it's a test case), logs
--     the send and marks the case "sent".
--
-- Safe to re-run: every statement checks before it creates, adds or drops.

-- ---------------------------------------------------------------------------
-- 1. email_log
-- ---------------------------------------------------------------------------

alter table public.email_log
  add column if not exists subject text,
  add column if not exists resend_id text,
  add column if not exists idempotency_key text,
  add column if not exists is_test boolean not null default false,
  add column if not exists corrected boolean not null default false;

create unique index if not exists email_log_idempotency_key_idx on public.email_log (idempotency_key) where idempotency_key is not null;

drop policy if exists "Members can add to the email log as themselves" on public.email_log;
drop policy if exists "Doctors and admins can add to the email log as themselves" on public.email_log;
create policy "Doctors and admins can add to the email log as themselves"
  on public.email_log for insert to authenticated
  with check (
    sent_by = auth.uid()
    and exists (select 1 from public.cases c where c.id = case_id and public.lab_role(c.lab_id) in ('doctor', 'admin'))
  );

-- ---------------------------------------------------------------------------
-- 2. report_blockers
-- ---------------------------------------------------------------------------

create or replace function public.report_blockers(p_case_id uuid)
returns text
language plpgsql
stable
security invoker
set search_path = public
as $$
begin
  if exists (select 1 from public.case_sections where case_id = p_case_id and btrim(text) = '') then
    return 'Some sections are still empty.';
  end if;
  if exists (select 1 from public.case_sections where case_id = p_case_id and needs_review) then
    return 'Some sections need review.';
  end if;
  if exists (select 1 from public.case_sections
             where case_id = p_case_id and jsonb_array_length(coalesce(suggestions, '[]'::jsonb)) > 0) then
    return 'Some suggestions are not reviewed.';
  end if;
  if exists (select 1 from public.unplaced_text where case_id = p_case_id and resolution is null) then
    return 'Clear the Not placed box first.';
  end if;
  return null;
end;
$$;

-- ---------------------------------------------------------------------------
-- 3. approve_case
-- ---------------------------------------------------------------------------

create or replace function public.approve_case(
  p_case_id uuid,
  p_specimen_type text,
  p_site text,
  p_sections jsonb,
  p_edits jsonb default '[]'
)
returns timestamptz
language plpgsql
security invoker
set search_path = public
as $$
declare
  v_case record;
  v_now timestamptz := now();
  v_blocker text;
  e jsonb;
begin
  if auth.uid() is null then
    raise exception 'Not logged in' using errcode = '42501';
  end if;
  select id, lab_id, report_type, is_test into v_case from public.cases where id = p_case_id for update;
  if not found then
    raise exception 'Case not found' using errcode = '42501';
  end if;
  if coalesce(public.lab_role(v_case.lab_id), '') not in ('doctor', 'admin') then
    raise exception 'Only a doctor can approve.' using errcode = '42501';
  end if;
  v_blocker := public.report_blockers(p_case_id);
  if v_blocker is not null then
    raise exception '%', v_blocker using errcode = 'OD409';
  end if;
  if jsonb_typeof(p_sections) is distinct from 'object' then
    raise exception 'Sections are missing' using errcode = '22023';
  end if;

  update public.cases set approved_at = v_now, approved_by = auth.uid() where id = p_case_id;

  if v_case.is_test then
    return v_now; -- a test case: nothing is saved for learning
  end if;

  insert into public.lab_examples (lab_id, report_type, case_id, specimen_type, site, sections, created_by)
  values (v_case.lab_id, coalesce(v_case.report_type, 'histopathology'), p_case_id,
          nullif(left(p_specimen_type, 100), ''), nullif(left(p_site, 100), ''), p_sections, auth.uid());

  -- Edits from the AI draft are counted once per case (the first approval).
  if not exists (select 1 from public.lab_edits where case_id = p_case_id) then
    for e in select value from jsonb_array_elements(coalesce(p_edits, '[]'::jsonb)) loop
      insert into public.lab_edits (lab_id, report_type, case_id, section_key, ai_text, final_text, changes, created_by)
      values (v_case.lab_id, coalesce(v_case.report_type, 'histopathology'), p_case_id,
              e->>'section_key', coalesce(e->>'ai_text', ''), coalesce(e->>'final_text', ''),
              coalesce(e->'changes', '[]'::jsonb), auth.uid());
    end loop;
  end if;

  return v_now;
end;
$$;

-- ---------------------------------------------------------------------------
-- 4. finish_report_send
-- ---------------------------------------------------------------------------

-- Called by the server right after Resend accepted the email. A second call
-- with the same idempotency key fails on the unique index (23505): the app
-- treats that as "already sent".
create or replace function public.finish_report_send(
  p_case_id uuid,
  p_sent_to text,
  p_subject text,
  p_body_snapshot text,
  p_resend_id text,
  p_idempotency_key text,
  p_corrected boolean,
  p_specimen_type text,
  p_site text,
  p_sections jsonb,
  p_edits jsonb default '[]'
)
returns timestamptz
language plpgsql
security invoker
set search_path = public
as $$
declare
  v_case record;
  v_now timestamptz := now();
begin
  if auth.uid() is null then
    raise exception 'Not logged in' using errcode = '42501';
  end if;
  if coalesce(p_idempotency_key, '') = '' or coalesce(btrim(p_sent_to), '') = '' then
    raise exception 'Send details are missing' using errcode = '22023';
  end if;

  -- Checks role and readiness, approves, saves the example (not for a test case).
  perform public.approve_case(p_case_id, p_specimen_type, p_site, p_sections, p_edits);
  select id, is_test into v_case from public.cases where id = p_case_id;

  insert into public.email_log
    (case_id, sent_to, sent_by, sent_at, body_snapshot, subject, resend_id, idempotency_key, is_test, corrected)
  values
    (p_case_id, btrim(p_sent_to), auth.uid(), v_now, p_body_snapshot, p_subject, p_resend_id, p_idempotency_key,
     v_case.is_test, coalesce(p_corrected, false));

  update public.cases set status = 'sent', edited_after_sending = false where id = p_case_id;

  return v_now;
end;
$$;

revoke execute on function public.report_blockers(uuid) from public, anon;
revoke execute on function public.approve_case(uuid, text, text, jsonb, jsonb) from public, anon;
revoke execute on function public.finish_report_send(uuid, text, text, text, text, text, boolean, text, text, jsonb, jsonb) from public, anon;
grant execute on function public.report_blockers(uuid) to authenticated;
grant execute on function public.approve_case(uuid, text, text, jsonb, jsonb) to authenticated;
grant execute on function public.finish_report_send(uuid, text, text, text, text, text, boolean, text, text, jsonb, jsonb) to authenticated;
