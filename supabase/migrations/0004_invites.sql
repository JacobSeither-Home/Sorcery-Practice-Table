-- One-time invite links. The admin makes a code; a friend who opens the link, makes an account and signs in is
-- added to the access list. Only a hash of each code is stored. A code works once, within 7 days, and never makes
-- anyone an admin. Creating and redeeming happen only in the two functions below (security definer).
-- To undo: drop function public.redeem_invite(text); drop function public.create_invite(); drop table public.app_invites;
create table public.app_invites (
  code_hash text primary key,
  created_by text not null,
  created_at timestamptz not null default now(),
  expires_at timestamptz not null default now() + interval '7 days',
  used_by text,
  used_at timestamptz
);
alter table public.app_invites enable row level security;
create policy "admins read invites" on public.app_invites for select to authenticated using (private.is_admin());
create policy "admins cancel invites" on public.app_invites for delete to authenticated using (private.is_admin());

create or replace function public.create_invite() returns text language plpgsql security definer set search_path = '' as $$
declare code text;
begin
  if not private.is_admin() then raise exception 'Only the administrator can make invites.'; end if;
  code := replace(gen_random_uuid()::text, '-', '') || replace(gen_random_uuid()::text, '-', '');
  insert into public.app_invites (code_hash, created_by) values (encode(sha256(convert_to(code, 'UTF8')), 'hex'), lower(auth.jwt() ->> 'email'));
  return code;
end $$;

create or replace function public.redeem_invite(code text) returns boolean language plpgsql security definer set search_path = '' as $$
declare who text := lower(auth.jwt() ->> 'email'); hit text;
begin
  if auth.uid() is null or who is null or code is null or length(code) < 32 then return false; end if;
  if private.is_member() then return true; end if;
  update public.app_invites set used_by = who, used_at = now()
    where code_hash = encode(sha256(convert_to(code, 'UTF8')), 'hex') and used_at is null and expires_at > now()
    returning code_hash into hit;
  if hit is null then return false; end if;
  insert into public.app_access (email, note) values (who, 'invite') on conflict (email) do nothing;
  return true;
end $$;
revoke all on function public.create_invite(), public.redeem_invite(text) from public, anon;
grant execute on function public.create_invite(), public.redeem_invite(text) to authenticated;
