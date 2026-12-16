-- Server migration step 1 (docs/server-migration/PLAN.md): shared club storage and memberships.
-- Browsers never read or write clubs directly: the Netlify functions do, with the server key, after checking the
-- signed-in account's membership and running the app's own rules as that person. Row-level security is on for every
-- table and denies by default; the only browser-visible rows are an account's own memberships.

create table public.clubs (
  id uuid primary key default gen_random_uuid(),
  name text not null check (char_length(name) between 1 and 200),
  invite_code uuid not null unique,
  state jsonb not null check (jsonb_typeof(state) = 'object'),
  version bigint not null default 1 check (version >= 1),
  created_by uuid not null references auth.users (id) on delete restrict,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

comment on table public.clubs is 'One row per club: the whole club record (the app''s DemoState) and a version for compare-and-swap writes.';

create table public.club_members (
  club_id uuid not null references public.clubs (id) on delete cascade,
  user_id uuid not null references auth.users (id) on delete cascade,
  person_id text not null check (char_length(person_id) between 1 and 100),
  is_admin boolean not null default false,
  joined_at timestamptz not null default now(),
  primary key (club_id, user_id),
  unique (club_id, person_id)
);

comment on table public.club_members is 'Which signed-in account holds which person (officer seat) in which club.';

create index club_members_user_id_idx on public.club_members (user_id);
create index clubs_created_by_idx on public.clubs (created_by);

alter table public.clubs enable row level security;
alter table public.club_members enable row level security;

-- Defense in depth: browser roles get no table rights beyond reading their own memberships.
revoke all on table public.clubs from anon, authenticated;
revoke all on table public.club_members from anon, authenticated;
grant select on table public.club_members to authenticated;

create policy "Members read their own memberships"
  on public.club_members for select to authenticated
  using (user_id = (select auth.uid()));

-- Create a club and make its creator the first (admin) member, in one transaction.
create or replace function public.create_club(p_user uuid, p_name text, p_invite uuid, p_person text, p_state jsonb)
returns table (club_id uuid, club_version bigint)
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_id uuid;
begin
  insert into public.clubs (name, invite_code, state, created_by)
  values (p_name, p_invite, p_state, p_user)
  returning id into v_id;
  insert into public.club_members (club_id, user_id, person_id, is_admin)
  values (v_id, p_user, p_person, true);
  return query select v_id, 1::bigint;
end;
$$;

-- Claim an officer seat. The Netlify function has already checked that the seat is an officer in the club's record.
-- Outcomes: joined, invalid (no such club), already_member, seat_taken.
create or replace function public.join_club(p_user uuid, p_invite uuid, p_person text)
returns table (club_id uuid, outcome text)
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_club uuid;
begin
  select c.id into v_club from public.clubs c where c.invite_code = p_invite;
  if v_club is null then
    return query select null::uuid, 'invalid'::text;
    return;
  end if;
  if exists (select 1 from public.club_members m where m.club_id = v_club and m.user_id = p_user) then
    return query select v_club, 'already_member'::text;
    return;
  end if;
  begin
    insert into public.club_members (club_id, user_id, person_id) values (v_club, p_user, p_person);
  exception when unique_violation then
    return query select v_club, 'seat_taken'::text;
    return;
  end;
  return query select v_club, 'joined'::text;
end;
$$;

revoke all on function public.create_club(uuid, text, uuid, text, jsonb) from public, anon, authenticated;
revoke all on function public.join_club(uuid, uuid, text) from public, anon, authenticated;
grant execute on function public.create_club(uuid, text, uuid, text, jsonb) to service_role;
grant execute on function public.join_club(uuid, uuid, text) to service_role;
