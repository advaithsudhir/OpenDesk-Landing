-- OpenDesk: make advaithsudhir@gmail.com the owner in the internal console.
-- Run after 20261213000000_internal_console.sql, once that account exists.
-- Safe to re-run. The console also needs two-step login set up on this
-- account (/account/security) before it opens.

insert into public.platform_staff (user_id, role)
select id, 'owner' from auth.users where lower(email) = 'advaithsudhir@gmail.com'
on conflict (user_id) do update set role = 'owner';

-- Shows the result: one row if the account was found.
select u.email, s.role, s.created_at
from public.platform_staff s join auth.users u on u.id = s.user_id;
