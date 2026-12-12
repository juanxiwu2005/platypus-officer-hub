-- Server migration step 1b (docs/server-migration/PLAN.md, from the architecture review of PR #21):
--   * schools: the tenancy root the review names (a club belongs to a school; a school owns its time zone). Not wired to any screen yet.
--   * clubs.school_id (nullable) and clubs.timezone (an IANA name): the club's date follows its own time zone instead of a fixed one.
--   * audit_events: who changed which club and how, written in the same transaction as the change. Metadata only: action type
--     names and versions, never the content of a task, message or contact.
--   * save_club: the compare-and-swap write moves into a database function so the save and its audit row commit together.
-- Same rules as club_storage: browsers get no table or function rights; only the server key reaches these.

create table public.schools (
  id uuid primary key default gen_random_uuid(),
  name text not null check (char_length(name) between 1 and 200),
  slug text not null unique check (slug ~ '^[a-z0-9][a-z0-9-]{0,62}$'),
  timezone text not null default 'America/Phoenix' check (char_length(timezone) between 1 and 64),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

comment on table public.schools is 'Tenancy root: a school owns clubs and a default IANA time zone. Rows are created by the owner, never by a browser.';

alter table public.clubs
  add column school_id uuid references public.schools (id) on delete restrict,
  add column timezone text not null default 'America/Phoenix' check (char_length(timezone) between 1 and 64);

create index clubs_school_id_idx on public.clubs (school_id);

comment on column public.clubs.timezone is 'IANA time zone of the club; the server moves the club''s date forward by this zone''s calendar day.';

create table public.audit_events (
  id uuid primary key default gen_random_uuid(),
  club_id uuid not null references public.clubs (id) on delete cascade,
  actor_user_id uuid references auth.users (id) on delete set null,
  person_id text check (char_length(person_id) <= 100),
  kind text not null check (kind in ('club_created', 'member_joined', 'actions_saved')),
  detail jsonb not null default '{}'::jsonb check (jsonb_typeof(detail) = 'object'),
  created_at timestamptz not null default now()
);

comment on table public.audit_events is 'Change history of a club: who (account and seat), what kind, and the version range. Metadata only.';

create index audit_events_club_idx on public.audit_events (club_id, created_at desc, id);
create index audit_events_actor_idx on public.audit_events (actor_user_id) where actor_user_id is not null;

alter table public.schools enable row level security;
alter table public.audit_events enable row level security;
revoke all on table public.schools from anon, authenticated;
revoke all on table public.audit_events from anon, authenticated;

-- Create a club and make its creator the first (admin) member, in one transaction, with its first audit row.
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
  insert into public.audit_events (club_id, actor_user_id, person_id, kind)
  values (v_id, p_user, left(p_person, 100), 'club_created');
  return query select v_id, 1::bigint;
end;
$$;

-- Claim an officer seat (outcomes: joined, invalid, already_member, seat_taken); a successful join is audited.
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
  insert into public.audit_events (club_id, actor_user_id, person_id, kind)
  values (v_club, p_user, left(p_person, 100), 'member_joined');
  return query select v_club, 'joined'::text;
end;
$$;

-- Compare and swap: write the club only while its version is still p_from, then add the audit row in the same transaction.
-- Returns the new version, or null when somebody saved first. p_actions holds action type names only.
create or replace function public.save_club(p_club uuid, p_from bigint, p_state jsonb, p_name text, p_actor uuid, p_person text, p_actions text[])
returns bigint
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_version bigint;
begin
  update public.clubs c
     set state = p_state, name = left(p_name, 200), version = c.version + 1, updated_at = now()
   where c.id = p_club and c.version = p_from
  returning c.version into v_version;
  if v_version is null then
    return null;
  end if;
  insert into public.audit_events (club_id, actor_user_id, person_id, kind, detail)
  values (
    p_club, p_actor, left(p_person, 100), 'actions_saved',
    jsonb_build_object(
      'from', p_from,
      'to', v_version,
      'actions', (select coalesce(jsonb_agg(left(a, 60)), '[]'::jsonb) from unnest(p_actions[1:20]) as a)
    )
  );
  return v_version;
end;
$$;

revoke all on function public.create_club(uuid, text, uuid, text, jsonb) from public, anon, authenticated;
revoke all on function public.join_club(uuid, uuid, text) from public, anon, authenticated;
revoke all on function public.save_club(uuid, bigint, jsonb, text, uuid, text, text[]) from public, anon, authenticated;
grant execute on function public.create_club(uuid, text, uuid, text, jsonb) to service_role;
grant execute on function public.join_club(uuid, uuid, text) to service_role;
grant execute on function public.save_club(uuid, bigint, jsonb, text, uuid, text, text[]) to service_role;
