-- Invite sign-up without email: the redeem-invite Edge Function (supabase/functions/redeem-invite) uses these three
-- functions with the service key. Nobody else can call them. The built-in email service only sends to the project's own
-- team, so a friend could never confirm an email; the function instead creates the account already confirmed, but only
-- for a valid, unused, unexpired invite and an email that has no account and is not already on the list.
-- To undo: drop function public.invite_claim(text, text, text); drop function public.invite_release(text);
--          drop function public.invite_grant(text, text); drop table private.invite_attempts;
create table private.invite_attempts (at timestamptz not null default now(), ip text);

create or replace function public.invite_claim(p_code text, p_email text, p_ip text) returns text
language plpgsql security definer set search_path = '' as $$
declare em text := lower(trim(p_email)); hit text;
begin
  insert into private.invite_attempts (ip) values (left(coalesce(p_ip, ''), 64));
  delete from private.invite_attempts where at < now() - interval '1 day';
  if (select count(*) from private.invite_attempts where ip = left(coalesce(p_ip, ''), 64) and at > now() - interval '1 hour') > 10
     or (select count(*) from private.invite_attempts where at > now() - interval '1 hour') > 60 then return null; end if;
  if p_code is null or p_code !~ '^[0-9a-f]{64}$' or em is null or em !~ '^[^@\s]+@[^@\s]+\.[^@\s]+$' then return null; end if;
  if exists (select 1 from auth.users u where lower(u.email) = em)
     or exists (select 1 from public.app_access a where a.email = em)
     or exists (select 1 from public.app_admins a where a.email = em) then return null; end if;
  update public.app_invites set used_by = em, used_at = now()
    where code_hash = encode(sha256(convert_to(p_code, 'UTF8')), 'hex') and used_at is null and expires_at > now()
    returning code_hash into hit;
  return hit;
end $$;

create or replace function public.invite_release(p_hash text) returns void
language sql security definer set search_path = '' as $$
  update public.app_invites set used_by = null, used_at = null where code_hash = p_hash $$;

create or replace function public.invite_grant(p_hash text, p_email text) returns void
language sql security definer set search_path = '' as $$
  insert into public.app_access (email, note)
  select lower(trim(p_email)), 'invite' from public.app_invites i where i.code_hash = p_hash and i.used_by = lower(trim(p_email))
  on conflict (email) do nothing $$;

revoke all on function public.invite_claim(text, text, text), public.invite_release(text), public.invite_grant(text, text) from public, anon, authenticated;
grant execute on function public.invite_claim(text, text, text), public.invite_release(text), public.invite_grant(text, text) to service_role;
