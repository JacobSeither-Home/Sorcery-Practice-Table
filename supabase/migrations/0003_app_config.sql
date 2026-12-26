-- Settings the table's owner keeps on the server and only members can read, such as the Google OAuth client ID
-- for the Google Drive pictures route (kept out of the public site build).
-- To undo: drop table public.app_config;
create table public.app_config (key text primary key, value text not null, updated_at timestamptz not null default now());
alter table public.app_config enable row level security;
create policy "members read config" on public.app_config for select to authenticated using (private.is_member());
create policy "admins add config" on public.app_config for insert to authenticated with check (private.is_admin());
create policy "admins change config" on public.app_config for update to authenticated using (private.is_admin()) with check (private.is_admin());
create policy "admins remove config" on public.app_config for delete to authenticated using (private.is_admin());
