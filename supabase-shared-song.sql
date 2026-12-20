-- Shared permanent soundtrack for the Galaxy Surprise site.
-- The first upload fills the single id=1 row; RLS allows only read + first insert,
-- so later visitors can hear the song but cannot overwrite or delete it.

create table if not exists public.site_song (
  id smallint primary key check (id = 1),
  name text not null,
  storage_path text not null,
  mime_type text not null,
  created_at timestamptz not null default now()
);

alter table public.site_song enable row level security;

drop policy if exists "galaxy public read active song" on public.site_song;
create policy "galaxy public read active song"
  on public.site_song for select
  using (true);

drop policy if exists "galaxy public insert song once" on public.site_song;
create policy "galaxy public insert song once"
  on public.site_song for insert
  with check (id = 1);

revoke update, delete, truncate on table public.site_song from anon, authenticated;
grant select, insert on table public.site_song to anon, authenticated;
grant usage on schema public to anon, authenticated;

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values (
  'songs',
  'songs',
  true,
  26214400,
  array['audio/mpeg', 'audio/mp4', 'audio/x-m4a', 'audio/wav', 'audio/x-wav', 'audio/ogg', 'audio/flac', 'audio/webm']
)
on conflict (id) do update
  set public = excluded.public,
      file_size_limit = excluded.file_size_limit,
      allowed_mime_types = excluded.allowed_mime_types;

drop policy if exists "galaxy public read songs" on storage.objects;
create policy "galaxy public read songs"
  on storage.objects for select
  using (bucket_id = 'songs');

drop policy if exists "galaxy public upload songs" on storage.objects;
create policy "galaxy public upload songs"
  on storage.objects for insert
  with check (bucket_id = 'songs');
