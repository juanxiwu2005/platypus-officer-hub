-- Usage tracking for the club pilot (owner decision, 2026-12-12 America/Phoenix; shared contract in src/server/usage/contract.ts).
-- Measures how clubs use Platypus during the pilot: sessions and active time, pages, features, task flow, and what happened to
-- each assignment email. Rows carry ids and fixed category names only; typed text of any kind, IP addresses, precise location
-- and file contents are never stored.
--   * platform_admins: the owner's own accounts. Their events are kept but marked is_internal and left out of every admin
--     number and export. Added by hand by the owner; no API adds or removes one. One line in the SQL editor, for example:
--       insert into public.platform_admins (user_id, note) select id, 'owner' from auth.users where email = 'owner@example.edu';
--   * usage_events: one row per browser event (/api/usage) or server task event (src/server/usage/taskEvents.ts).
--   * email_events: one row per assignment email event (sent by the mail queue, landed by /api/usage, the rest by the Resend
--     webhook). A retried webhook (same svix_id) and a second sent row for the same ref are stored once.
--   * record_usage_events / record_email_event: the only writers. PLATYPUS_USAGE_TRACKING decides what is kept: off keeps
--     nothing, test keeps only test clubs (clubs.is_test) and platform admins, on keeps every club.
--   * admin_usage_summary / admin_usage_export: what /api/admin/usage reads, after the endpoint has checked platform_admins.
--   * purge_usage_before: retention, called daily by netlify/functions/usage-retention.mts (PLATYPUS_USAGE_KEEP_DAYS, 395 by default).
-- Same rules as club_storage: row-level security on and denying by default; browsers get no table or function rights. The server
-- role may read the three tables (the webhook matches an event to its sent row) and run the functions; it writes only through them.
-- Not applied to any live database by the coding session: the owner applies it after a rolled-back dry run (begin; \i this file;
-- rollback;). supabase/tests/usage_tracking.sql checks it in a disposable database.

create table public.platform_admins (
  user_id uuid primary key references auth.users (id) on delete cascade,
  added_at timestamptz not null default now(),
  note text check (note is null or char_length(note) <= 200)
);

comment on table public.platform_admins is 'The owner''s own accounts: may read /api/admin/usage; their usage rows are marked is_internal. Added by hand.';

create table public.usage_events (
  id bigint generated always as identity primary key,
  occurred_at timestamptz not null,
  received_at timestamptz not null default now(),
  user_id uuid references auth.users (id) on delete cascade,
  club_id uuid references public.clubs (id) on delete cascade,
  person_id text check (char_length(person_id) <= 100),
  session_id text check (char_length(session_id) <= 64),
  event text not null check (event in (
    'session_start', 'session_ping', 'page_view', 'feature', 'email_link_opened', 'client_error',
    'task_created', 'task_assigned', 'task_claimed', 'task_status', 'task_target_changed', 'task_done', 'task_reopened', 'action'
  )),
  route text check (char_length(route) <= 200),
  task_id text check (char_length(task_id) <= 200),
  template_id text check (char_length(template_id) <= 200),
  step_key text check (char_length(step_key) <= 200),
  from_status text check (char_length(from_status) <= 60),
  to_status text check (char_length(to_status) <= 60),
  props jsonb not null default '{}'::jsonb check (jsonb_typeof(props) = 'object' and octet_length(props::text) <= 4000),
  device text check (device in ('mobile', 'tablet', 'desktop')),
  app_version text check (char_length(app_version) <= 60),
  is_test boolean not null default false,
  is_internal boolean not null default false
);

comment on table public.usage_events is 'Pilot usage: browser events and server task events. Ids and fixed category names only, never typed text.';
comment on column public.usage_events.is_test is 'The club was a test club (clubs.is_test) when the row was stored.';
comment on column public.usage_events.is_internal is 'The account was a platform admin when the row was stored; left out of admin numbers.';

create index usage_events_club_idx on public.usage_events (club_id, occurred_at);
create index usage_events_user_idx on public.usage_events (user_id, occurred_at);
create index usage_events_event_idx on public.usage_events (event, occurred_at);
create index usage_events_session_idx on public.usage_events (session_id);
create index usage_events_task_idx on public.usage_events (task_id) where task_id is not null;
create index usage_events_occurred_idx on public.usage_events (occurred_at);

create table public.email_events (
  id bigint generated always as identity primary key,
  type text not null check (type in ('sent', 'delivered', 'delivery_delayed', 'opened', 'clicked', 'bounced', 'complained', 'landed')),
  ref text not null check (ref ~ '^[a-f0-9]{16}$'),
  provider_id text check (char_length(provider_id) <= 200),
  club_id uuid not null references public.clubs (id) on delete cascade,
  intent_key text not null check (char_length(intent_key) between 1 and 200),
  recipient_id text check (char_length(recipient_id) <= 100),
  task_id text check (char_length(task_id) <= 200),
  svix_id text unique check (char_length(svix_id) <= 200),
  link_kind text check (link_kind in ('task', 'other')),
  occurred_at timestamptz not null,
  received_at timestamptz not null default now(),
  is_test boolean not null default false,
  is_internal boolean not null default false
);

comment on table public.email_events is 'What happened to each assignment email (sent, delivered, opened, clicked, landed, ...). No address, URL, IP or user agent.';

create unique index email_events_one_sent_per_ref on public.email_events (ref) where type = 'sent';
create index email_events_provider_idx on public.email_events (provider_id) where provider_id is not null;
create index email_events_club_idx on public.email_events (club_id, occurred_at);
create index email_events_occurred_idx on public.email_events (occurred_at);

alter table public.platform_admins enable row level security;
alter table public.usage_events enable row level security;
alter table public.email_events enable row level security;
revoke all on table public.platform_admins from public, anon, authenticated, service_role;
revoke all on table public.usage_events from public, anon, authenticated, service_role;
revoke all on table public.email_events from public, anon, authenticated, service_role;
grant select on table public.platform_admins to service_role;
grant select on table public.usage_events to service_role;
grant select on table public.email_events to service_role;

-- Store a batch of usage rows (at most 100 per call). A row is skipped, not refused, when it is not an object, names an unknown
-- event, has props that are not an object, a value of the wrong type, an unknown user or club, or a value over a column limit.
-- Text values are cut to the column limits first; an unknown device becomes null. Returns the rows kept.
create or replace function public.record_usage_events(p_rows jsonb, p_mode text)
returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_row jsonb;
  v_user uuid;
  v_club uuid;
  v_is_test boolean;
  v_is_internal boolean;
  v_kept integer := 0;
begin
  if p_mode is null or p_mode not in ('test', 'on') or jsonb_typeof(p_rows) is distinct from 'array' then
    return 0;
  end if;
  for v_row in
    select r.value from jsonb_array_elements(p_rows) with ordinality as r(value, n) where r.n <= 100 order by r.n
  loop
    if jsonb_typeof(v_row) <> 'object' or coalesce(jsonb_typeof(v_row -> 'props'), 'null') not in ('object', 'null') then
      continue;
    end if;
    begin
      v_user := nullif(v_row ->> 'user_id', '')::uuid;
      v_club := nullif(v_row ->> 'club_id', '')::uuid;
      v_is_test := coalesce((select c.is_test from public.clubs c where c.id = v_club), false);
      v_is_internal := v_user is not null and exists (select 1 from public.platform_admins a where a.user_id = v_user);
      if p_mode = 'test' and not (v_is_test or v_is_internal) then
        continue;
      end if;
      insert into public.usage_events (
        occurred_at, user_id, club_id, person_id, session_id, event, route, task_id, template_id, step_key,
        from_status, to_status, props, device, app_version, is_test, is_internal
      ) values (
        (v_row ->> 'occurred_at')::timestamptz, v_user, v_club,
        left(nullif(v_row ->> 'person_id', ''), 100),
        left(nullif(v_row ->> 'session_id', ''), 64),
        v_row ->> 'event',
        left(nullif(v_row ->> 'route', ''), 200),
        left(nullif(v_row ->> 'task_id', ''), 200),
        left(nullif(v_row ->> 'template_id', ''), 200),
        left(nullif(v_row ->> 'step_key', ''), 200),
        left(nullif(v_row ->> 'from_status', ''), 60),
        left(nullif(v_row ->> 'to_status', ''), 60),
        case when jsonb_typeof(v_row -> 'props') = 'object' then v_row -> 'props' else '{}'::jsonb end,
        case when v_row ->> 'device' in ('mobile', 'tablet', 'desktop') then v_row ->> 'device' end,
        left(nullif(v_row ->> 'app_version', ''), 60),
        v_is_test, v_is_internal
      );
      v_kept := v_kept + 1;
    exception
      when invalid_text_representation or invalid_datetime_format or datetime_field_overflow or check_violation
        or not_null_violation or foreign_key_violation or string_data_right_truncation or numeric_value_out_of_range then
        null;
    end;
  end loop;
  return v_kept;
end;
$$;

-- Store one email event. ok: stored; duplicate: its svix_id is already stored, or a sent row for its ref already exists;
-- skipped: the mode does not keep it, its club is gone, or a value is invalid.
create or replace function public.record_email_event(p_row jsonb, p_mode text)
returns text
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_club uuid;
  v_is_test boolean;
  v_id bigint;
begin
  if p_mode is null or p_mode not in ('test', 'on') or jsonb_typeof(p_row) is distinct from 'object' then
    return 'skipped';
  end if;
  begin
    v_club := (p_row ->> 'club_id')::uuid;
    select c.is_test into v_is_test from public.clubs c where c.id = v_club;
    if v_is_test is null or (p_mode = 'test' and not v_is_test) then
      return 'skipped';
    end if;
    insert into public.email_events (
      type, ref, provider_id, club_id, intent_key, recipient_id, task_id, svix_id, link_kind, occurred_at, is_test, is_internal
    ) values (
      p_row ->> 'type', p_row ->> 'ref',
      left(nullif(p_row ->> 'provider_id', ''), 200), v_club,
      left(p_row ->> 'intent_key', 200),
      left(nullif(p_row ->> 'recipient_id', ''), 100),
      left(nullif(p_row ->> 'task_id', ''), 200),
      left(nullif(p_row ->> 'svix_id', ''), 200),
      case when p_row ->> 'link_kind' in ('task', 'other') then p_row ->> 'link_kind' end,
      (p_row ->> 'occurred_at')::timestamptz, v_is_test, false
    )
    on conflict do nothing
    returning id into v_id;
  exception
    when invalid_text_representation or invalid_datetime_format or datetime_field_overflow or check_violation
      or not_null_violation or foreign_key_violation or string_data_right_truncation then
      return 'skipped';
  end;
  return case when v_id is null then 'duplicate' else 'ok' end;
end;
$$;

-- Helpers for the admin functions; no role but the functions' owner may run them.
create or replace function public.usage_events_in_range(p_from timestamptz, p_to timestamptz, p_include_test boolean, p_club uuid)
returns setof public.usage_events
language sql
stable
rows 20000
set search_path = ''
as $$
  select e.* from public.usage_events e
   where e.occurred_at >= p_from and e.occurred_at < p_to and not e.is_internal
     and (p_include_test or not e.is_test) and (p_club is null or e.club_id = p_club)
$$;

-- Milliseconds from a session_ping prop: a number clamped to [0, 1 hour], otherwise 0.
create or replace function public.usage_ms(p_value jsonb)
returns numeric
language sql
immutable
set search_path = ''
as $$
  select case when jsonb_typeof(p_value) = 'number' then least(greatest((p_value #>> '{}')::numeric, 0), 3600000) else 0 end
$$;

-- A task_done row's deadline (YYYY-MM-DD) and whether it was done on time. The done day is props.doneOn, or else the row's
-- day in America/Phoenix. Null when the row has no deadline.
create or replace function public.usage_done_on_time(p_props jsonb, p_at timestamptz)
returns boolean
language sql
stable
set search_path = ''
as $$
  select case when p_props ->> 'deadline' ~ '^\d{4}-\d{2}-\d{2}$' then
    (case when p_props ->> 'doneOn' ~ '^\d{4}-\d{2}-\d{2}$' then p_props ->> 'doneOn'
          else to_char(p_at at time zone 'America/Phoenix', 'YYYY-MM-DD') end) <= p_props ->> 'deadline'
  end
$$;

create or replace function public.usage_iso(p_at timestamptz)
returns text
language sql
stable
set search_path = ''
as $$
  select to_char(p_at at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"')
$$;

-- The admin summary (src/server/usage/contract.ts, AdminSummary). Rows of platform admins are always left out; rows of test
-- clubs unless p_include_test. The range is [p_from, p_to). Days, weeks and hours are counted in America/Phoenix.
create or replace function public.admin_usage_summary(p_from timestamptz, p_to timestamptz, p_include_test boolean, p_club uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_test boolean := coalesce(p_include_test, false);
  v_totals jsonb;
  v_weekly jsonb;
  v_clubs jsonb;
  v_pages jsonb;
  v_features jsonb;
  v_actions jsonb;
  v_flow jsonb;
  v_steps jsonb;
  v_email jsonb;
  v_retention jsonb;
  v_hours jsonb;
  v_devices jsonb;
  v_onboarding jsonb;
begin
  if p_from is null or p_to is null then
    raise exception 'from and to are required' using errcode = '22023';
  end if;

  with e as (select * from public.usage_events_in_range(p_from, p_to, v_test, p_club)),
  session_minutes as (
    select e.session_id, sum(public.usage_ms(e.props -> 'activeMs')) / 60000.0 as minutes
      from e where e.event = 'session_ping' and e.session_id is not null group by e.session_id
  ),
  done as (select public.usage_done_on_time(e.props, e.occurred_at) as on_time from e where e.event = 'task_done')
  select jsonb_build_object(
    'clubs', (select count(distinct e.club_id) from e),
    'activeUsers', (select count(distinct e.user_id) from e),
    'sessions', (select count(distinct e.session_id) from e),
    'activeMinutes', (select round(coalesce(sum(public.usage_ms(e.props -> 'activeMs')), 0) / 60000.0, 1) from e where e.event = 'session_ping'),
    'medianSessionActiveMinutes', (select round((percentile_cont(0.5) within group (order by s.minutes))::numeric, 1) from session_minutes s),
    'tasksDone', (select count(*) from done),
    'tasksDoneWithDeadline', (select count(*) from done d where d.on_time is not null),
    'tasksDoneOnTime', (select count(*) from done d where d.on_time)
  ) into v_totals;

  select coalesce(jsonb_agg(w.row order by w.week), '[]'::jsonb) into v_weekly
    from (
      select x.week, jsonb_build_object(
        'week', to_char(x.week, 'YYYY-MM-DD'),
        'activeUsers', count(distinct x.user_id),
        'sessions', count(distinct x.session_id),
        'activeMinutes', round(coalesce(sum(public.usage_ms(x.props -> 'activeMs')) filter (where x.event = 'session_ping'), 0) / 60000.0, 1),
        'tasksDone', count(*) filter (where x.event = 'task_done')
      ) as row
        from (
          select date_trunc('week', e.occurred_at at time zone 'America/Phoenix')::date as week, e.*
            from public.usage_events_in_range(p_from, p_to, v_test, p_club) e
        ) x
       group by x.week
    ) w;

  with e as (select * from public.usage_events_in_range(p_from, p_to, v_test, p_club) where club_id is not null),
  per as (
    select e.club_id,
           count(distinct e.user_id) as active_users,
           count(distinct e.session_id) as sessions,
           round(coalesce(sum(public.usage_ms(e.props -> 'activeMs')) filter (where e.event = 'session_ping'), 0) / 60000.0, 1) as minutes,
           count(*) filter (where e.event = 'task_done') as done,
           count(*) filter (where e.event = 'task_done' and public.usage_done_on_time(e.props, e.occurred_at)) as on_time,
           count(*) filter (where e.event = 'task_done' and public.usage_done_on_time(e.props, e.occurred_at) is not null) as with_deadline,
           max(e.occurred_at) as last_seen
      from e group by e.club_id
  )
  select coalesce(jsonb_agg(r.row order by r.active_users desc, r.name, r.club_id), '[]'::jsonb) into v_clubs
    from (
      select c.id as club_id, c.name, coalesce(p.active_users, 0) as active_users, jsonb_build_object(
        'clubId', c.id, 'name', c.name, 'isTest', c.is_test,
        'members', (select count(*) from public.club_members m where m.club_id = c.id),
        'activeUsers', coalesce(p.active_users, 0), 'sessions', coalesce(p.sessions, 0), 'activeMinutes', coalesce(p.minutes, 0),
        'tasksDone', coalesce(p.done, 0), 'tasksDoneOnTime', coalesce(p.on_time, 0), 'tasksDoneWithDeadline', coalesce(p.with_deadline, 0),
        'lastSeen', public.usage_iso(p.last_seen)
      ) as row
        from public.clubs c left join per p on p.club_id = c.id
       where (v_test or not c.is_test) and (p_club is null or c.id = p_club) and (p.club_id is not null or c.created_at < p_to)
       order by coalesce(p.active_users, 0) desc, c.name, c.id
       limit 500
    ) r;

  with e as (select * from public.usage_events_in_range(p_from, p_to, v_test, p_club))
  select
    (select coalesce(jsonb_agg(jsonb_build_object('route', g.route, 'views', g.views, 'users', g.users) order by g.views desc, g.route), '[]'::jsonb)
       from (select e.route, count(*) as views, count(distinct e.user_id) as users from e
              where e.event = 'page_view' and e.route is not null group by e.route order by count(*) desc, e.route limit 100) g),
    (select coalesce(jsonb_agg(jsonb_build_object('name', g.name, 'uses', g.uses, 'users', g.users) order by g.uses desc, g.name), '[]'::jsonb)
       from (select e.props ->> 'name' as name, count(*) as uses, count(distinct e.user_id) as users from e
              where e.event = 'feature' and e.props ->> 'name' is not null group by e.props ->> 'name' order by count(*) desc limit 100) g),
    (select coalesce(jsonb_agg(jsonb_build_object('type', g.type, 'count', g.count, 'users', g.users) order by g.count desc, g.type), '[]'::jsonb)
       from (select e.props ->> 'type' as type, count(*) as count, count(distinct e.user_id) as users from e
              where e.event = 'action' and e.props ->> 'type' is not null group by e.props ->> 'type' order by count(*) desc limit 100) g)
  into v_pages, v_features, v_actions;

  -- Task flow: per task, its first assignment to the first claim after it, and its first claim to the first completion after it.
  -- The gap between actions counts each distinct moment once per account, so one save with several actions is one moment.
  with e as (select * from public.usage_events_in_range(p_from, p_to, v_test, p_club)),
  t as (
    select e.club_id, e.task_id, e.event, e.occurred_at from e
     where e.club_id is not null and e.task_id is not null and e.event in ('task_assigned', 'task_claimed', 'task_done')
  ),
  firsts as (
    select t.*,
           min(t.occurred_at) filter (where t.event = 'task_assigned') over (partition by t.club_id, t.task_id) as first_assigned,
           min(t.occurred_at) filter (where t.event = 'task_claimed') over (partition by t.club_id, t.task_id) as first_claimed
      from t
  ),
  per_task as (
    select min(f.occurred_at) filter (where f.event = 'task_claimed' and f.occurred_at >= f.first_assigned) - min(f.first_assigned) as to_claim,
           min(f.occurred_at) filter (where f.event = 'task_done' and f.occurred_at >= f.first_claimed) - min(f.first_claimed) as to_done
      from firsts f group by f.club_id, f.task_id
  ),
  moments as (
    select distinct e.user_id, e.occurred_at from e
     where e.user_id is not null and e.event in ('task_created', 'task_assigned', 'task_claimed', 'task_status', 'task_target_changed',
       'task_done', 'task_reopened', 'action')
  ),
  gaps as (select m.occurred_at - lag(m.occurred_at) over (partition by m.user_id order by m.occurred_at) as gap from moments m)
  select jsonb_build_object(
    'assignToClaimHoursMedian', (select round((percentile_cont(0.5) within group (order by extract(epoch from p.to_claim) / 3600))::numeric, 2)
                                   from per_task p where p.to_claim is not null),
    'claimToDoneHoursMedian', (select round((percentile_cont(0.5) within group (order by extract(epoch from p.to_done) / 3600))::numeric, 2)
                                 from per_task p where p.to_done is not null),
    'gapBetweenActionsMinutesMedian', (select round((percentile_cont(0.5) within group (order by extract(epoch from g.gap) / 60))::numeric, 2)
                                         from gaps g where g.gap is not null and g.gap <= interval '7 days')
  ) into v_flow;

  -- Steps: completions in range by template and step, and the median time from the task's first assignment (or, without one,
  -- its creation) to that completion. The start may lie before the range.
  with d as (
    select e.club_id, e.task_id, e.template_id, e.step_key, e.occurred_at
      from public.usage_events_in_range(p_from, p_to, v_test, p_club) e where e.event = 'task_done'
  ),
  starts as (
    select u.club_id, u.task_id,
           coalesce(min(u.occurred_at) filter (where u.event = 'task_assigned'), min(u.occurred_at) filter (where u.event = 'task_created')) as at
      from public.usage_events u
     where u.event in ('task_assigned', 'task_created') and u.task_id is not null
       and exists (select 1 from d where d.club_id = u.club_id and d.task_id = u.task_id)
     group by u.club_id, u.task_id
  ),
  grouped as (
    select d.template_id, d.step_key, count(*) as done,
           percentile_cont(0.5) within group (order by extract(epoch from d.occurred_at - s.at) / 3600)
             filter (where s.at is not null and s.at <= d.occurred_at) as hours
      from d left join starts s on s.club_id = d.club_id and s.task_id = d.task_id
     group by d.template_id, d.step_key
     order by count(*) desc, d.template_id nulls last, d.step_key nulls last
     limit 30
  )
  select coalesce(jsonb_agg(jsonb_build_object('templateId', g.template_id, 'stepKey', g.step_key, 'done', g.done,
           'medianHoursToDone', round(g.hours::numeric, 2)) order by g.done desc, g.template_id nulls last, g.step_key nulls last), '[]'::jsonb)
    into v_steps from grouped g;

  -- Email: distinct emails (refs) per event type in range. Acted within 48 h: a sent email whose task then had a task event by
  -- its club other than its creation or assignment (which come from the sender) within 48 hours of sending.
  with m as (
    select x.* from public.email_events x
     where x.occurred_at >= p_from and x.occurred_at < p_to and not x.is_internal
       and (v_test or not x.is_test) and (p_club is null or x.club_id = p_club)
  )
  select jsonb_build_object(
    'sent', count(distinct m.ref) filter (where m.type = 'sent'),
    'delivered', count(distinct m.ref) filter (where m.type = 'delivered'),
    'opened', count(distinct m.ref) filter (where m.type = 'opened'),
    'clicked', count(distinct m.ref) filter (where m.type = 'clicked'),
    'landed', count(distinct m.ref) filter (where m.type = 'landed'),
    'actedWithin48h', count(distinct m.ref) filter (where m.type = 'sent' and m.task_id is not null and exists (
      select 1 from public.usage_events u
       where u.club_id = m.club_id and u.task_id = m.task_id and not u.is_internal
         and u.event in ('task_claimed', 'task_status', 'task_target_changed', 'task_done', 'task_reopened')
         and u.occurred_at >= m.occurred_at and u.occurred_at <= m.occurred_at + interval '48 hours')),
    'bounced', count(distinct m.ref) filter (where m.type = 'bounced'),
    'complained', count(distinct m.ref) filter (where m.type = 'complained')
  ) into v_email from m;

  -- Retention: accounts whose first event ever (same test and club filters) falls in range, and how many came back a day,
  -- a week or two weeks later (any event at or after first + 1, 7 or 14 days, also after the range).
  with u as (
    select x.user_id, min(x.occurred_at) as first_at, max(x.occurred_at) as last_at from public.usage_events x
     where x.user_id is not null and not x.is_internal and (v_test or not x.is_test) and (p_club is null or x.club_id = p_club)
     group by x.user_id
  )
  select jsonb_build_object(
    'cohortUsers', count(*),
    'day1', count(*) filter (where u.last_at >= u.first_at + interval '1 day'),
    'day7', count(*) filter (where u.last_at >= u.first_at + interval '7 days'),
    'day14', count(*) filter (where u.last_at >= u.first_at + interval '14 days')
  ) into v_retention from u where u.first_at >= p_from and u.first_at < p_to;

  -- Hours: events by weekday (0 = Sunday) and hour in America/Phoenix. Session pings are left out: they arrive every 30 seconds
  -- and would outweigh every other event.
  select coalesce(jsonb_agg(jsonb_build_object('dow', h.dow, 'hour', h.hour, 'events', h.events) order by h.dow, h.hour), '[]'::jsonb)
    into v_hours
    from (
      select extract(dow from e.occurred_at at time zone 'America/Phoenix')::integer as dow,
             extract(hour from e.occurred_at at time zone 'America/Phoenix')::integer as hour, count(*) as events
        from public.usage_events_in_range(p_from, p_to, v_test, p_club) e
       where e.event <> 'session_ping'
       group by 1, 2
    ) h;

  select coalesce(jsonb_agg(jsonb_build_object('device', d.device, 'users', d.users) order by d.users desc, d.device), '[]'::jsonb)
    into v_devices
    from (
      select coalesce(nullif(e.props ->> 'device', ''), e.device, 'unknown') as device, count(distinct e.user_id) as users
        from public.usage_events_in_range(p_from, p_to, v_test, p_club) e
       where e.event = 'session_start'
       group by 1
    ) d;

  -- Onboarding, from the club audit trail: clubs created and seats joined in range (not by platform admins), and how many of
  -- those who joined later claimed or finished a task in that club.
  with j as (
    select a.club_id, a.person_id, a.kind, a.created_at
      from public.audit_events a join public.clubs c on c.id = a.club_id
     where a.kind in ('club_created', 'member_joined') and a.created_at >= p_from and a.created_at < p_to
       and (v_test or not c.is_test) and (p_club is null or a.club_id = p_club)
       and not exists (select 1 from public.platform_admins pa where pa.user_id = a.actor_user_id)
  ),
  joined as (
    select j.club_id, j.person_id, min(j.created_at) as at from j where j.kind = 'member_joined' and j.person_id is not null
     group by j.club_id, j.person_id
  )
  select jsonb_build_object(
    'clubsCreated', (select count(distinct j.club_id) from j where j.kind = 'club_created'),
    'membersJoined', (select count(*) from joined),
    'joinedAndClaimed', (select count(*) from joined s where exists (
      select 1 from public.usage_events u where u.club_id = s.club_id and u.person_id = s.person_id
         and u.event = 'task_claimed' and u.occurred_at >= s.at)),
    'joinedAndDone', (select count(*) from joined s where exists (
      select 1 from public.usage_events u where u.club_id = s.club_id and u.person_id = s.person_id
         and u.event = 'task_done' and u.occurred_at >= s.at))
  ) into v_onboarding;

  return jsonb_build_object(
    'range', jsonb_build_object('from', public.usage_iso(p_from), 'to', public.usage_iso(p_to)),
    'totals', v_totals,
    'weekly', v_weekly,
    'clubs', v_clubs,
    'pages', v_pages,
    'features', v_features,
    'actions', v_actions,
    'taskFlow', v_flow || jsonb_build_object('steps', v_steps),
    'email', v_email,
    'retention', v_retention,
    'hours', v_hours,
    'devices', v_devices,
    'onboarding', v_onboarding
  );
end;
$$;

-- One page of an export: {rows, next}. events and emails page by id, sessions by session id; next is the key to pass as p_after,
-- or null on the last page. Rows of platform admins are left out; is_test is kept as a column. At most 5000 rows a page.
create or replace function public.admin_usage_export(p_kind text, p_from timestamptz, p_to timestamptz, p_include_test boolean,
  p_club uuid, p_after text, p_limit integer)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_test boolean := coalesce(p_include_test, false);
  v_limit integer := greatest(1, least(coalesce(p_limit, 1000), 5000));
  v_after_id bigint := case when p_after ~ '^[0-9]{1,18}$' then p_after::bigint else 0 end;
  v_rows jsonb;
  v_next text;
begin
  if p_from is null or p_to is null then
    raise exception 'from and to are required' using errcode = '22023';
  end if;
  if p_kind = 'events' then
    select coalesce(jsonb_agg(r.row order by r.id), '[]'::jsonb) into v_rows
      from (
        select e.id, jsonb_build_object(
          'id', e.id, 'occurred_at', public.usage_iso(e.occurred_at), 'user_id', e.user_id, 'club_id', e.club_id,
          'person_id', e.person_id, 'session_id', e.session_id, 'event', e.event, 'route', e.route, 'task_id', e.task_id,
          'template_id', e.template_id, 'step_key', e.step_key, 'from_status', e.from_status, 'to_status', e.to_status,
          'props', e.props::text, 'device', e.device, 'app_version', e.app_version, 'is_test', e.is_test
        ) as row
          from public.usage_events e
         where e.id > v_after_id and e.occurred_at >= p_from and e.occurred_at < p_to and not e.is_internal
           and (v_test or not e.is_test) and (p_club is null or e.club_id = p_club)
         order by e.id
         limit v_limit + 1
      ) r;
  elsif p_kind = 'emails' then
    select coalesce(jsonb_agg(r.row order by r.id), '[]'::jsonb) into v_rows
      from (
        select x.id, jsonb_build_object(
          'id', x.id, 'type', x.type, 'ref', x.ref, 'provider_id', x.provider_id, 'club_id', x.club_id, 'intent_key', x.intent_key,
          'recipient_id', x.recipient_id, 'task_id', x.task_id, 'link_kind', x.link_kind,
          'occurred_at', public.usage_iso(x.occurred_at), 'is_test', x.is_test
        ) as row
          from public.email_events x
         where x.id > v_after_id and x.occurred_at >= p_from and x.occurred_at < p_to and not x.is_internal
           and (v_test or not x.is_test) and (p_club is null or x.club_id = p_club)
         order by x.id
         limit v_limit + 1
      ) r;
  elsif p_kind = 'sessions' then
    select coalesce(jsonb_agg(r.row order by r.session_id collate "C"), '[]'::jsonb) into v_rows
      from (
        select s.session_id, jsonb_build_object(
          'session_id', s.session_id, 'user_id', s.user_id, 'club_id', s.club_id,
          'started_at', public.usage_iso(s.started_at), 'ended_at', public.usage_iso(s.ended_at),
          'active_ms', s.active_ms, 'visible_ms', s.visible_ms, 'pings', s.pings, 'pages', s.pages, 'device', s.device, 'is_test', s.is_test
        ) as row
          from (
            select e.session_id,
                   (array_agg(e.user_id order by e.occurred_at) filter (where e.user_id is not null))[1] as user_id,
                   (array_agg(e.club_id order by e.occurred_at) filter (where e.club_id is not null))[1] as club_id,
                   min(e.occurred_at) as started_at, max(e.occurred_at) as ended_at,
                   coalesce(sum(public.usage_ms(e.props -> 'activeMs')) filter (where e.event = 'session_ping'), 0) as active_ms,
                   coalesce(sum(public.usage_ms(e.props -> 'visibleMs')) filter (where e.event = 'session_ping'), 0) as visible_ms,
                   count(*) filter (where e.event = 'session_ping') as pings,
                   count(*) filter (where e.event = 'page_view') as pages,
                   coalesce((array_agg(coalesce(nullif(e.props ->> 'device', ''), e.device) order by e.occurred_at)
                     filter (where e.event = 'session_start'))[1], max(e.device)) as device,
                   bool_or(e.is_test) as is_test
              from public.usage_events_in_range(p_from, p_to, v_test, p_club) e
             where e.session_id is not null and (p_after is null or e.session_id collate "C" > p_after collate "C")
             group by e.session_id
          ) s
         order by s.session_id collate "C"
         limit v_limit + 1
      ) r;
  else
    raise exception 'unknown export kind' using errcode = '22023';
  end if;

  if jsonb_array_length(v_rows) > v_limit then
    v_rows := v_rows - v_limit;
    v_next := case when p_kind = 'sessions' then v_rows -> (v_limit - 1) ->> 'session_id' else v_rows -> (v_limit - 1) ->> 'id' end;
  end if;
  return jsonb_build_object('rows', v_rows, 'next', v_next);
end;
$$;

-- Retention: delete usage and email rows that happened before p_before. Returns the rows deleted.
create or replace function public.purge_usage_before(p_before timestamptz)
returns bigint
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_usage bigint;
  v_email bigint;
begin
  if p_before is null then
    raise exception 'a cut-off time is required' using errcode = '22023';
  end if;
  delete from public.usage_events e where e.occurred_at < p_before;
  get diagnostics v_usage = row_count;
  delete from public.email_events x where x.occurred_at < p_before;
  get diagnostics v_email = row_count;
  return v_usage + v_email;
end;
$$;

revoke all on function public.record_usage_events(jsonb, text) from public, anon, authenticated;
revoke all on function public.record_email_event(jsonb, text) from public, anon, authenticated;
revoke all on function public.usage_events_in_range(timestamptz, timestamptz, boolean, uuid) from public, anon, authenticated, service_role;
revoke all on function public.usage_ms(jsonb) from public, anon, authenticated, service_role;
revoke all on function public.usage_done_on_time(jsonb, timestamptz) from public, anon, authenticated, service_role;
revoke all on function public.usage_iso(timestamptz) from public, anon, authenticated, service_role;
revoke all on function public.admin_usage_summary(timestamptz, timestamptz, boolean, uuid) from public, anon, authenticated;
revoke all on function public.admin_usage_export(text, timestamptz, timestamptz, boolean, uuid, text, integer) from public, anon, authenticated;
revoke all on function public.purge_usage_before(timestamptz) from public, anon, authenticated;
grant execute on function public.record_usage_events(jsonb, text) to service_role;
grant execute on function public.record_email_event(jsonb, text) to service_role;
grant execute on function public.admin_usage_summary(timestamptz, timestamptz, boolean, uuid) to service_role;
grant execute on function public.admin_usage_export(text, timestamptz, timestamptz, boolean, uuid, text, integer) to service_role;
grant execute on function public.purge_usage_before(timestamptz) to service_role;

notify pgrst, 'reload schema';
