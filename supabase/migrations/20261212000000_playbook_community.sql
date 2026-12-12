-- Playbook community library (Juanxi, 2026-12-11 and 2026-12-12): a President may submit one of the club's Playbook answers to
-- the ASU community library; a community admin approves or declines it; every signed-in club then reads the approved entries
-- next to the preset ASU Playbook (src/data/community.ts).
--   * community_admins: the accounts that review submissions. Added by hand by the owner; no API adds or removes one.
--   * playbook_community: one row per submitted answer, with its question, category and review status.
-- Same rules as club_storage: row-level security on and denying by default; browsers get no table rights. Every read and write
-- goes through /api/club/playbook-community (netlify/functions/playbook-community.mts), which checks the account, its seat, the
-- President role and the admin list before it uses the server role.
-- Applied to the hosted database on 2026-12-12 with Juanxi's approval, after the Dec 7 migrations.

create table public.community_admins (
  user_id uuid primary key references auth.users (id) on delete cascade,
  added_at timestamptz not null default now()
);

comment on table public.community_admins is 'Accounts that approve or decline Playbook community submissions. Added by hand.';

alter table public.community_admins enable row level security;
revoke all on table public.community_admins from public, anon, authenticated;
grant select on table public.community_admins to service_role;

create table public.playbook_community (
  id uuid primary key default gen_random_uuid(),
  club_id uuid references public.clubs (id) on delete set null,
  club_name text not null check (char_length(club_name) between 1 and 200),
  submitted_by uuid references auth.users (id) on delete set null,
  person_id text not null check (char_length(person_id) between 1 and 100),
  answer_id text not null check (char_length(answer_id) between 1 and 100),
  question_id text not null check (char_length(question_id) between 1 and 100),
  community_id text check (community_id ~ '^[a-z0-9][a-z0-9-]{0,63}$'),
  category text not null check (category in ('funding', 'venues', 'food', 'promotion', 'people', 'timeline', 'tools')),
  question text not null check (char_length(question) between 3 and 100),
  answer text not null check (char_length(answer) between 1 and 400),
  status text not null default 'pending' check (status in ('pending', 'approved', 'declined')),
  reviewed_by uuid references auth.users (id) on delete set null,
  reviewed_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

comment on table public.playbook_community is 'Playbook answers a club President submitted to the ASU community library, with their review status.';

-- A retried submission of the same answer finds the first row instead of adding a second one.
create unique index playbook_community_answer on public.playbook_community (club_id, answer_id);
create index playbook_community_status on public.playbook_community (status, created_at desc);
create index playbook_community_club on public.playbook_community (club_id, created_at desc);

alter table public.playbook_community enable row level security;
revoke all on table public.playbook_community from public, anon, authenticated;
grant select, insert, update on table public.playbook_community to service_role;

notify pgrst, 'reload schema';
