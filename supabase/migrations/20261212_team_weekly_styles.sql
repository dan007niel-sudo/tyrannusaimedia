-- Allow illustration on the additive team workspace; existing style values remain valid.
begin;
alter table public.team_weekly_projects drop constraint if exists team_weekly_projects_style_check;
alter table public.team_weekly_projects
add constraint team_weekly_projects_style_check check (style in ('classic','modern','illustrated'));
commit;
