-- Optional product pilot measurement. No rows are collected by the migration.
-- The app requires a separately enrolled test club, a current verified account and optional individual consent.
create table public.pilot_clubs (
  club_id uuid primary key references public.clubs(id) on delete cascade,
  enrolled_at timestamptz not null default now()
);

create table public.pilot_admins (
  user_id uuid primary key references auth.users(id) on delete cascade
);

create table public.pilot_member_consents (
  club_id uuid not null references public.pilot_clubs(club_id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  version text not null check (version = 'product-pilot-1'),
  enabled_at timestamptz not null default now(),
  primary key (club_id, user_id)
);

create table public.pilot_route_samples (
  club_id uuid not null,
  user_id uuid not null,
  id uuid not null,
  recorded_at timestamptz not null default now(),
  area text not null check (area in ('reminders', 'plan', 'tasks', 'team', 'playbook', 'handoff', 'rules', 'settings')),
  visible_seconds smallint not null check (visible_seconds between 1 and 30),
  active_seconds smallint not null check (active_seconds between 0 and visible_seconds),
  opened boolean not null,
  primary key (club_id, user_id, id),
  foreign key (club_id, user_id) references public.pilot_member_consents(club_id, user_id) on delete cascade
);

create index pilot_samples_time on public.pilot_route_samples (recorded_at desc, id desc);
create index pilot_samples_member_time on public.pilot_route_samples (club_id, user_id, recorded_at desc);
create index pilot_audit_actor_time on public.audit_events (actor_user_id, club_id, created_at desc)
  where kind = 'actions_saved';

alter table public.pilot_clubs enable row level security;
alter table public.pilot_admins enable row level security;
alter table public.pilot_member_consents enable row level security;
alter table public.pilot_route_samples enable row level security;
revoke all on public.pilot_clubs, public.pilot_admins, public.pilot_member_consents, public.pilot_route_samples from public, anon, authenticated;
grant select, insert, delete on public.pilot_clubs, public.pilot_admins to service_role;

create function public.pilot_member_allowed(p_user uuid, p_club uuid)
returns boolean language sql stable security definer set search_path = '' as $$
  select exists (
    select 1
    from public.pilot_clubs e
    join public.clubs c on c.id = e.club_id
    join public.club_members m on m.club_id = c.id and m.user_id = p_user
    join auth.users u on u.id = m.user_id and u.email_confirmed_at is not null
    where c.id = p_club and c.is_test
      and exists (
        select 1 from jsonb_array_elements(c.state -> 'people') person
        where person ->> 'id' = m.person_id
          and nullif(person ->> 'leftOn', '') is null and nullif(person ->> 'incomingFor', '') is null
          and nullif(person ->> 'accountSetup', '') is null and nullif(person ->> 'setupCompletedOn', '') is not null
      )
  );
$$;

create function public.pilot_status(p_user uuid, p_club uuid)
returns jsonb language sql stable security definer set search_path = '' as $$
  select jsonb_build_object(
    'eligible', public.pilot_member_allowed(p_user, p_club),
    'optedIn', public.pilot_member_allowed(p_user, p_club) and exists (
      select 1 from public.pilot_member_consents x where x.club_id = p_club and x.user_id = p_user
    )
  );
$$;

create function public.pilot_consent(p_user uuid, p_club uuid, p_enabled boolean, p_version text)
returns jsonb language plpgsql security definer set search_path = '' as $$
begin
  -- Serialize with sample insertion, and allow withdrawal even after membership was removed.
  perform pg_advisory_xact_lock(hashtextextended(p_club::text || ':' || p_user::text, 0));
  if p_enabled then
    if p_version <> 'product-pilot-1' or not public.pilot_member_allowed(p_user, p_club) then
      return public.pilot_status(p_user, p_club);
    end if;
    insert into public.pilot_member_consents(club_id, user_id, version)
      values (p_club, p_user, p_version) on conflict do nothing;
  else
    delete from public.pilot_member_consents where club_id = p_club and user_id = p_user;
  end if;
  return public.pilot_status(p_user, p_club);
end;
$$;

create function public.pilot_sample(p_user uuid, p_club uuid, p_id uuid, p_area text, p_visible smallint, p_active smallint, p_opened boolean)
returns boolean language plpgsql security definer set search_path = '' as $$
declare
  v_used integer;
  v_start timestamptz := date_trunc('minute', now());
  v_visible integer;
begin
  perform pg_advisory_xact_lock(hashtextextended(p_club::text || ':' || p_user::text, 0));
  if not public.pilot_member_allowed(p_user, p_club) or not exists (
    select 1 from public.pilot_member_consents where club_id = p_club and user_id = p_user
  ) then return false; end if;
  if exists (select 1 from public.pilot_route_samples where club_id = p_club and user_id = p_user and id = p_id)
    then return true; end if;
  if p_visible not between 1 and 30 or p_active not between 0 and p_visible then return false; end if;
  select coalesce(sum(visible_seconds), 0) into v_used from public.pilot_route_samples
    where club_id = p_club and user_id = p_user and recorded_at >= v_start;
  -- Cap overlapping tabs or devices at one minute of visible time per account per UTC minute.
  v_visible := least(p_visible, 60 - v_used);
  if v_visible <= 0 then return true; end if;
  insert into public.pilot_route_samples(club_id, user_id, id, area, visible_seconds, active_seconds, opened)
    values (p_club, p_user, p_id, p_area, v_visible, least(v_visible, p_active), p_opened);
  return true;
end;
$$;

create function public.pilot_report(p_user uuid, p_view text, p_before timestamptz, p_id uuid, p_limit integer)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
begin
  if not exists (select 1 from public.pilot_admins a join auth.users u on u.id = a.user_id and u.email_confirmed_at is not null
    where a.user_id = p_user) or p_view not in ('usage', 'operations') then return null;
  end if;
  return (
    with enrolled as materialized (
      select x.club_id, x.user_id, greatest(x.enabled_at, e.enrolled_at, now() - interval '90 days') as started_at
      from public.pilot_member_consents x join public.pilot_clubs e on e.club_id = x.club_id
      where public.pilot_member_allowed(x.user_id, x.club_id)
    ), data as materialized (
      select s.recorded_at, s.id, s.club_id, s.user_id, s.area as category, s.visible_seconds::integer as visible,
        s.active_seconds::integer as active, s.opened::integer as amount
      from enrolled e join public.pilot_route_samples s on s.club_id = e.club_id and s.user_id = e.user_id
      where p_view = 'usage' and s.recorded_at >= e.started_at
      union all
      select a.created_at, a.id, a.club_id, a.actor_user_id, 'task-related action', 0, 0, t.amount::integer
      from enrolled e join public.audit_events a on a.club_id = e.club_id and a.actor_user_id = e.user_id
      cross join lateral (
        select count(*) as amount from jsonb_array_elements_text(a.detail -> 'actions') act
        where act in ('createTasks', 'assignTeamTask', 'saveTaskWork', 'replyTask', 'updateTaskTarget')
      ) t
      where p_view = 'operations' and a.kind = 'actions_saved' and not (a.detail ? 'acting_as')
        and a.created_at >= e.started_at and t.amount > 0
    ), page as (
      select * from data
      where p_before is null or (recorded_at, id) < (p_before, p_id)
      order by recorded_at desc, id desc limit least(greatest(p_limit, 1), 101)
    ), totals as (
      select category, count(distinct user_id) as participants, sum(visible) as visible, sum(active) as active, sum(amount) as amount
      from data group by category
    )
    select jsonb_build_object(
      'rows', coalesce((select jsonb_agg(to_jsonb(p) order by p.recorded_at desc, p.id desc) from page p), '[]'::jsonb),
      'summary', coalesce((select jsonb_agg(to_jsonb(t) order by t.amount desc, t.category) from totals t), '[]'::jsonb)
    )
  );
end;
$$;

create function public.pilot_expire_samples()
returns void language sql security definer set search_path = '' as $$
  delete from public.pilot_route_samples where recorded_at < now() - interval '90 days';
$$;

revoke execute on function public.pilot_member_allowed(uuid, uuid), public.pilot_status(uuid, uuid),
  public.pilot_consent(uuid, uuid, boolean, text), public.pilot_sample(uuid, uuid, uuid, text, smallint, smallint, boolean),
  public.pilot_report(uuid, text, timestamptz, uuid, integer), public.pilot_expire_samples() from public, anon, authenticated;
grant execute on function public.pilot_status(uuid, uuid), public.pilot_consent(uuid, uuid, boolean, text),
  public.pilot_sample(uuid, uuid, uuid, text, smallint, smallint, boolean),
  public.pilot_report(uuid, text, timestamptz, uuid, integer), public.pilot_expire_samples() to service_role;
