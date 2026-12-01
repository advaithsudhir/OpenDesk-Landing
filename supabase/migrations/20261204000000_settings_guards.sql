-- OpenDesk: who may change which lab settings, enforced in the database.
-- Run after 20261203000000_match_decimals.sql.
--
-- Before: any lab member could update their lab; only report_email was
-- limited to admins. Now:
--   name, report_email, biopsy_pattern, match_decimals  -> admins only
--   glossary                                            -> doctors and admins
-- Requests with no logged-in user (the service role: seed script, server,
-- SQL Editor) are still allowed through.

create or replace function public.guard_report_email()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v_role text;
begin
  if auth.uid() is null then
    return new;
  end if;
  v_role := coalesce(public.lab_role(old.id), '');

  if (new.name is distinct from old.name
      or new.report_email is distinct from old.report_email
      or new.biopsy_pattern is distinct from old.biopsy_pattern
      or new.match_decimals is distinct from old.match_decimals)
     and v_role <> 'admin' then
    raise exception 'Only a lab admin can change the lab''s settings' using errcode = '42501';
  end if;

  if new.glossary is distinct from old.glossary and v_role not in ('doctor', 'admin') then
    raise exception 'Only doctors and admins can change the glossary' using errcode = '42501';
  end if;

  return new;
end;
$$;
