begin;

-- Keep this schema outside the Supabase Data API's exposed schemas.
create schema platypus_private;

create table platypus_private.schools (
  id uuid primary key default gen_random_uuid(),
  name text not null check (length(btrim(name)) between 1 and 160),
  slug text not null unique check (slug ~ '^[a-z0-9]+(-[a-z0-9]+)*$' and length(slug) <= 100)
);

create table platypus_private.clubs (
  id uuid primary key default gen_random_uuid(),
  school_id uuid not null references platypus_private.schools (id),
  name text not null check (length(btrim(name)) between 1 and 160),
  slug text not null check (slug ~ '^[a-z0-9]+(-[a-z0-9]+)*$' and length(slug) <= 100),
  unique (school_id, slug)
);

create table platypus_private.users (
  id uuid primary key default gen_random_uuid(),
  display_name text not null check (length(btrim(display_name)) between 1 and 120)
);

-- A platform user can keep all memberships when their login provider changes.
create table platypus_private.identities (
  issuer text not null check (length(issuer) between 1 and 512),
  subject text not null check (length(subject) between 1 and 255),
  user_id uuid not null references platypus_private.users (id),
  primary key (issuer, subject)
);

create table platypus_private.memberships (
  id uuid primary key default gen_random_uuid(),
  club_id uuid not null references platypus_private.clubs (id),
  user_id uuid not null references platypus_private.users (id),
  status text not null default 'active' check (status in ('active', 'inactive')),
  unique (club_id, user_id),
  unique (club_id, id)
);

create index pilot_active_memberships_by_user
  on platypus_private.memberships (user_id, club_id)
  where status = 'active';

-- Display names and work functions can change without modifying access or rewriting terms.
create table platypus_private.club_roles (
  id uuid primary key default gen_random_uuid(),
  club_id uuid not null references platypus_private.clubs (id),
  name text not null check (length(btrim(name)) between 1 and 120),
  permission_key text not null check (permission_key in ('president', 'vice_president', 'officer', 'member')),
  work_function text not null check (work_function ~ '^[a-z0-9]+(-[a-z0-9]+)*$' and length(work_function) <= 64),
  unique (club_id, id)
);

create table platypus_private.role_terms (
  id uuid primary key default gen_random_uuid(),
  club_id uuid not null,
  membership_id uuid not null,
  role_id uuid not null,
  started_at timestamptz not null default statement_timestamp(),
  ended_at timestamptz check (ended_at >= started_at),
  foreign key (club_id, membership_id) references platypus_private.memberships (club_id, id),
  foreign key (club_id, role_id) references platypus_private.club_roles (club_id, id)
);

-- Each role has one seat. Provisioners must ensure dated historical terms do not overlap.
create unique index pilot_open_role_terms
  on platypus_private.role_terms (club_id, role_id)
  where ended_at is null;

create index pilot_role_terms_by_membership
  on platypus_private.role_terms (club_id, membership_id, role_id);

create table platypus_private.user_preferences (
  user_id uuid primary key references platypus_private.users (id),
  locale text not null check (length(locale) <= 35 and locale ~ '^[A-Za-z]{2,8}(-[A-Za-z0-9]{1,8})*$'),
  theme text not null check (theme in ('system', 'light', 'dark')),
  time_zone text not null check (length(time_zone) between 1 and 64),
  version integer not null check (version > 0),
  updated_at timestamptz not null default statement_timestamp()
);

create table platypus_private.tasks (
  id uuid primary key default gen_random_uuid(),
  club_id uuid not null,
  title text not null check (length(btrim(title)) between 1 and 120),
  assignee_membership_id uuid,
  due_on date check (due_on between date '0001-01-01' and date '9999-12-31'),
  status text not null default 'todo' check (status in ('todo', 'done')),
  version integer not null default 1 check (version > 0),
  created_at timestamptz not null default statement_timestamp(),
  created_by_membership_id uuid not null,
  create_request_id uuid not null,
  foreign key (club_id, assignee_membership_id) references platypus_private.memberships (club_id, id),
  foreign key (club_id, created_by_membership_id) references platypus_private.memberships (club_id, id),
  unique (club_id, created_by_membership_id, create_request_id)
);

create index pilot_recent_tasks_by_club on platypus_private.tasks (club_id, created_at desc, id desc);

-- Deny raw rows to ordinary API roles, even if a later grant accidentally exposes a table.
-- Only the four RPCs below run with their migration owner's privileges, and each verifies the caller.
alter table platypus_private.schools enable row level security;
alter table platypus_private.clubs enable row level security;
alter table platypus_private.users enable row level security;
alter table platypus_private.identities enable row level security;
alter table platypus_private.memberships enable row level security;
alter table platypus_private.club_roles enable row level security;
alter table platypus_private.role_terms enable row level security;
alter table platypus_private.user_preferences enable row level security;
alter table platypus_private.tasks enable row level security;

revoke all on schema platypus_private from public, anon, authenticated, service_role;
revoke all on all tables in schema platypus_private from public, anon, authenticated, service_role;

-- Supabase's verified JWT is the only provider-specific part of the identity lookup.
create function platypus_private.caller_user_id()
returns uuid
language plpgsql
stable
set search_path = ''
as $function$
declare
  claims jsonb := auth.jwt();
  actor_id uuid;
begin
  select i.user_id into actor_id
  from platypus_private.identities i
  where i.issuer = claims ->> 'iss' and i.subject = claims ->> 'sub';

  if actor_id is null then
    raise exception using errcode = '42501', message = 'Pilot access is unavailable.';
  end if;
  return actor_id;
end;
$function$;

create function platypus_private.task_response(task platypus_private.tasks)
returns jsonb
language sql
stable
set search_path = ''
as $function$
  select jsonb_build_object(
    'id', task.id,
    'title', task.title,
    'assigneeId', task.assignee_membership_id,
    'dueOn', task.due_on,
    'status', task.status,
    'version', task.version
  );
$function$;

revoke all on all functions in schema platypus_private from public, anon, authenticated, service_role;

-- Keep these v1 response contracts stable when adding pilot capabilities.
create function public.platypus_pilot_bootstrap()
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $function$
declare
  actor_id uuid := platypus_private.caller_user_id();
  clubs_json jsonb;
  preferences_json jsonb;
begin
  select coalesce(jsonb_agg(jsonb_build_object(
    'id', c.id,
    'name', c.name,
    'schoolName', s.name,
    'canCreateTask', exists (
      select 1 from platypus_private.role_terms t
      join platypus_private.club_roles r on (r.club_id, r.id) = (t.club_id, t.role_id)
      where t.club_id = m.club_id and t.membership_id = m.id
        and r.permission_key in ('president', 'vice_president')
        and t.started_at <= statement_timestamp()
        and (t.ended_at is null or t.ended_at > statement_timestamp())
    )
  ) order by lower(s.name), lower(c.name), c.id), '[]'::jsonb) into clubs_json
  from platypus_private.memberships m
  join platypus_private.clubs c on c.id = m.club_id
  join platypus_private.schools s on s.id = c.school_id
  where m.user_id = actor_id and m.status = 'active';

  select jsonb_build_object('locale', p.locale, 'theme', p.theme, 'timeZone', p.time_zone, 'version', p.version)
    into preferences_json
  from platypus_private.user_preferences p where p.user_id = actor_id;

  return jsonb_build_object(
    'clubs', clubs_json,
    'preferences', coalesce(preferences_json, '{"locale":"en","theme":"system","timeZone":"UTC","version":0}'::jsonb)
  );
end;
$function$;

create function public.platypus_pilot_get_club(p_club_id uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $function$
declare
  actor_id uuid := platypus_private.caller_user_id();
  members_json jsonb;
  tasks_json jsonb;
begin
  if not exists (
    select 1 from platypus_private.memberships m
    where m.club_id = p_club_id and m.user_id = actor_id and m.status = 'active'
  ) then
    raise exception using errcode = '42501', message = 'Club access is unavailable.';
  end if;

  select coalesce(jsonb_agg(jsonb_build_object('id', m.id, 'displayName', u.display_name)
    order by lower(u.display_name), m.id), '[]'::jsonb) into members_json
  from platypus_private.memberships m
  join platypus_private.users u on u.id = m.user_id
  where m.club_id = p_club_id and m.status = 'active';

  select coalesce(jsonb_agg(platypus_private.task_response(t) order by t.created_at desc, t.id desc), '[]'::jsonb)
    into tasks_json
  from (
    select *
    from platypus_private.tasks
    where club_id = p_club_id
    order by created_at desc, id desc
    limit 100
  ) t;

  return jsonb_build_object('members', members_json, 'tasks', tasks_json);
end;
$function$;

create function public.platypus_pilot_create_task(
  p_club_id uuid, p_title text, p_assignee_id uuid, p_due_on date, p_request_id uuid
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $function$
declare
  actor_id uuid := platypus_private.caller_user_id();
  actor_membership_id uuid;
  clean_title text := regexp_replace(p_title, '^[[:space:]]+|[[:space:]]+$', '', 'g');
  task_row platypus_private.tasks;
begin
  -- Hold these records through the write so concurrent revocations cannot race the check.
  select m.id into actor_membership_id
  from platypus_private.memberships m
  where m.club_id = p_club_id and m.user_id = actor_id and m.status = 'active'
  for share;

  perform 1 from platypus_private.role_terms t
  join platypus_private.club_roles r on (r.club_id, r.id) = (t.club_id, t.role_id)
  where t.club_id = p_club_id and t.membership_id = actor_membership_id
    and r.permission_key in ('president', 'vice_president')
    and t.started_at <= statement_timestamp()
    and (t.ended_at is null or t.ended_at > statement_timestamp())
  for share of t, r;
  if not found then
    raise exception using errcode = '42501', message = 'Current club leadership is required to create tasks.';
  end if;

  if p_request_id is null or clean_title is null or length(clean_title) not between 1 and 120
     or (p_due_on is not null and p_due_on not between date '0001-01-01' and date '9999-12-31') then
    raise exception using errcode = '22023', message = 'The task details are invalid.';
  end if;

  select * into task_row
  from platypus_private.tasks
  where club_id = p_club_id and created_by_membership_id = actor_membership_id and create_request_id = p_request_id;

  if not found then
    if p_assignee_id is not null then
      perform 1 from platypus_private.memberships m
      where m.club_id = p_club_id and m.id = p_assignee_id and m.status = 'active'
      for share;
      if not found then
        raise exception using errcode = '22023', message = 'Choose an active member of this club.';
      end if;
    end if;

    insert into platypus_private.tasks (club_id, title, assignee_membership_id, due_on, created_by_membership_id, create_request_id)
    values (p_club_id, clean_title, p_assignee_id, p_due_on, actor_membership_id, p_request_id)
    on conflict (club_id, created_by_membership_id, create_request_id) do nothing
    returning * into task_row;

    if not found then
      select * into strict task_row
      from platypus_private.tasks
      where club_id = p_club_id and created_by_membership_id = actor_membership_id and create_request_id = p_request_id;
    end if;
  end if;

  if task_row.title is distinct from clean_title or task_row.assignee_membership_id is distinct from p_assignee_id
     or task_row.due_on is distinct from p_due_on then
    raise exception using errcode = '22023', message = 'This request ID already belongs to a different task.';
  end if;
  return platypus_private.task_response(task_row);
end;
$function$;

create function public.platypus_pilot_save_preferences(
  p_locale text, p_theme text, p_time_zone text, p_expected_version integer
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $function$
declare
  actor_id uuid := platypus_private.caller_user_id();
  saved platypus_private.user_preferences;
begin
  if p_locale is null or length(p_locale) > 35 or p_locale !~ '^[A-Za-z]{2,8}(-[A-Za-z0-9]{1,8})*$'
     or p_theme is null or p_theme not in ('system', 'light', 'dark')
     or p_time_zone is null or length(p_time_zone) > 64
     or not exists (select 1 from pg_catalog.pg_timezone_names where name = p_time_zone)
     or p_expected_version is null or p_expected_version < 0 then
    raise exception using errcode = '22023', message = 'The preferences are invalid.';
  end if;

  if p_expected_version = 0 then
    insert into platypus_private.user_preferences (user_id, locale, theme, time_zone, version)
    values (actor_id, p_locale, p_theme, p_time_zone, 1)
    on conflict (user_id) do nothing
    returning * into saved;
  else
    update platypus_private.user_preferences
    set locale = p_locale, theme = p_theme, time_zone = p_time_zone,
        version = version + 1, updated_at = statement_timestamp()
    where user_id = actor_id and version = p_expected_version
    returning * into saved;
  end if;

  if not found then
    raise exception using errcode = '40001', message = 'Preferences changed. Reload before saving again.';
  end if;
  return jsonb_build_object('locale', saved.locale, 'theme', saved.theme, 'timeZone', saved.time_zone, 'version', saved.version);
end;
$function$;

revoke all on function public.platypus_pilot_bootstrap() from public, anon, authenticated, service_role;
revoke all on function public.platypus_pilot_get_club(uuid) from public, anon, authenticated, service_role;
revoke all on function public.platypus_pilot_create_task(uuid, text, uuid, date, uuid) from public, anon, authenticated, service_role;
revoke all on function public.platypus_pilot_save_preferences(text, text, text, integer) from public, anon, authenticated, service_role;

grant execute on function public.platypus_pilot_bootstrap() to authenticated;
grant execute on function public.platypus_pilot_get_club(uuid) to authenticated;
grant execute on function public.platypus_pilot_create_task(uuid, text, uuid, date, uuid) to authenticated;
grant execute on function public.platypus_pilot_save_preferences(text, text, text, integer) to authenticated;

commit;
