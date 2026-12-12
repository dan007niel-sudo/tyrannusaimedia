-- Additive; the old project history and public buckets are intentionally untouched.
begin;
create table if not exists public.team_weekly_projects (
    id uuid primary key,
    week_start date not null check (extract(isodow from week_start) = 1),
    verse text not null,
    theme text not null,
    vision text not null default '',
    style text not null check (style in ('classic', 'modern')),
    motif jsonb,
    flyer jsonb,
    image_assets jsonb not null default '{}'::jsonb,
    revision integer not null check (revision >= 1),
    updated_at timestamptz not null default now()
);
create index if not exists team_weekly_projects_date_idx
on public.team_weekly_projects (week_start, updated_at desc);
alter table public.team_weekly_projects enable row level security;
revoke all on public.team_weekly_projects from public, anon, authenticated;
grant select,insert,update on public.team_weekly_projects to service_role;
insert into storage.buckets(id, name, public, file_size_limit, allowed_mime_types)
values('team-weekly-images','team-weekly-images',false,16777216,array['image/png','image/jpeg','image/webp'])
on conflict (id) do update set public=false, file_size_limit=16777216, allowed_mime_types=excluded.allowed_mime_types;
-- Restrictive policies block even if this Supabase project has broader legacy policies.
drop policy if exists team_weekly_block_direct_objects on storage.objects;
create policy team_weekly_block_direct_objects on storage.objects as restrictive
for all to anon,authenticated
using (bucket_id <> 'team-weekly-images') with check (bucket_id <> 'team-weekly-images');
commit;
