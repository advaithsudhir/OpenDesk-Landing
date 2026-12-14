-- OpenDesk: let a user change their own display name.
-- Run after 20261214000000_support_case_history.sql.
--
-- set_my_name updates the name on all of the user's lab memberships and
-- their profile. A display name may be generic (e.g. "DAD Lab") and is
-- never given a title automatically. The app also refuses a name equal to
-- the account's password (checked at the auth layer, since the password
-- isn't readable here).
--
-- Safe to re-run.

create or replace function public.set_my_name(p_name text)
returns text
language plpgsql
security definer
set search_path = public
as $$
declare
  v_name text := nullif(btrim(coalesce(p_name, '')), '');
begin
  if auth.uid() is null then
    raise exception 'Not logged in' using errcode = '42501';
  end if;
  if v_name is null then
    raise exception 'Enter a name.' using errcode = '22023';
  end if;
  v_name := left(v_name, 100);
  update public.lab_members set full_name = v_name where user_id = auth.uid() and deactivated_at is null;
  update public.profiles set full_name = v_name where id = auth.uid();
  return v_name;
end;
$$;

revoke execute on function public.set_my_name(text) from public, anon;
grant execute on function public.set_my_name(text) to authenticated;
