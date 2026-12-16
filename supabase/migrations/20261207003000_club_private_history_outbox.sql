-- Phase A: split private profile fields and growing history into service-only rows.
-- Keep the existing snapshot authoritative while the per-club split is checked before cutover.

create table public.club_private_profiles (
  club_id uuid not null references public.clubs(id) on delete cascade,
  ordinal integer not null check (ordinal >= 1),
  person_id text not null,
  payload jsonb not null check (jsonb_typeof(payload) = 'object'),
  primary key (club_id, ordinal)
);
create index club_private_profiles_person on public.club_private_profiles(club_id, person_id);

create table public.club_history_sections (
  club_id uuid not null references public.clubs(id) on delete cascade,
  section text not null check (section in (
    'actionReceipts', 'activity', 'cheers', 'handoffHistory', 'learning',
    'nudges', 'presidentHandoffReviews', 'protocolLog', 'taskEmails'
  )),
  payload jsonb not null,
  primary key (club_id, section)
);

create table public.club_phase_a_projection (
  club_id uuid primary key references public.clubs(id) on delete cascade,
  source_version bigint not null check (source_version >= 1),
  updated_at timestamptz not null default now()
);

create table public.notification_outbox (
  club_id uuid not null references public.clubs(id) on delete cascade,
  kind text not null check (kind in ('task_assigned')),
  intent_key text not null,
  recipient_id text not null,
  payload jsonb not null check (jsonb_typeof(payload) = 'object'),
  source_version bigint not null check (source_version >= 1),
  status text not null default 'held' check (status in ('held', 'pending', 'processing', 'accepted', 'delivered', 'failed')),
  created_at timestamptz not null default now(),
  next_attempt_at timestamptz not null default now(),
  attempts integer not null default 0 check (attempts >= 0),
  primary key (club_id, kind, intent_key)
);
create index notification_outbox_ready on public.notification_outbox(next_attempt_at, club_id)
  where status = 'pending';
comment on table public.notification_outbox is 'Durable business notification intents. Held entries have no enabled external sender.';

alter table public.club_private_profiles enable row level security;
alter table public.club_history_sections enable row level security;
alter table public.club_phase_a_projection enable row level security;
alter table public.notification_outbox enable row level security;

revoke all on public.club_private_profiles, public.club_history_sections, public.club_phase_a_projection, public.notification_outbox
  from public, anon, authenticated;
grant select on public.club_private_profiles, public.club_history_sections, public.club_phase_a_projection, public.notification_outbox
  to service_role;

create function public.phase_a_private_fields()
returns text[] language sql immutable set search_path = '' as $$
  select array[
    'asuId', 'calendarLink', 'careerGoal', 'interests', 'expectations',
    'busyWeeks', 'personalBufferDays', 'personalBufferEnabled', 'latestStartReminderDelay',
    'retainBufferAtHandoff', 'bufferHistoryFrom', 'weeklyAvailabilityHistory'
  ]::text[];
$$;

create function public.phase_a_history_fields()
returns text[] language sql immutable set search_path = '' as $$
  select array[
    'actionReceipts', 'activity', 'cheers', 'handoffHistory', 'learning',
    'nudges', 'presidentHandoffReviews', 'protocolLog', 'taskEmails'
  ]::text[];
$$;

-- Keep unknown fields and the order of the people array for legacy reducer compatibility.
create function public.phase_a_base_state(p_state jsonb)
returns jsonb language sql immutable set search_path = '' as $$
  select case when jsonb_typeof(p_state -> 'people') = 'array' then
    jsonb_set(p_state - public.phase_a_history_fields(), '{people}', coalesce((
      select jsonb_agg(case when jsonb_typeof(p.person) = 'object' and nullif(p.person ->> 'id', '') is not null
        then p.person - public.phase_a_private_fields() else p.person end order by p.ordinal)
      from jsonb_array_elements(p_state -> 'people') with ordinality p(person, ordinal)
    ), '[]'::jsonb))
  else p_state - public.phase_a_history_fields() end;
$$;

create function public.project_club_phase_a(p_club uuid, p_version bigint, p_state jsonb)
returns void language plpgsql set search_path = '' as $$
declare
  v_private text[] := public.phase_a_private_fields();
  v_history text[] := public.phase_a_history_fields();
  v_people jsonb := case when jsonb_typeof(p_state -> 'people') = 'array' then p_state -> 'people' else '[]'::jsonb end;
begin
  insert into public.club_private_profiles as existing (club_id, ordinal, person_id, payload)
  select p_club, p.ordinal, p.person ->> 'id', data.payload
  from jsonb_array_elements(v_people) with ordinality p(person, ordinal)
  cross join lateral (
    select coalesce(jsonb_object_agg(f.key, f.value), '{}'::jsonb) as payload
    from jsonb_each(case when jsonb_typeof(p.person) = 'object' then p.person else '{}'::jsonb end) f
    where f.key = any(v_private)
  ) data
  where nullif(p.person ->> 'id', '') is not null and data.payload <> '{}'::jsonb
  on conflict (club_id, ordinal) do update set person_id = excluded.person_id, payload = excluded.payload
    where (existing.person_id, existing.payload) is distinct from (excluded.person_id, excluded.payload);

  delete from public.club_private_profiles existing
  where existing.club_id = p_club and not exists (
    select 1 from jsonb_array_elements(v_people) with ordinality p(person, ordinal)
    where p.ordinal = existing.ordinal and p.person ->> 'id' = existing.person_id and p.person ?| v_private
  );

  insert into public.club_history_sections as existing (club_id, section, payload)
  select p_club, f.key, f.value from jsonb_each(p_state) f where f.key = any(v_history)
  on conflict (club_id, section) do update set payload = excluded.payload
    where existing.payload is distinct from excluded.payload;

  delete from public.club_history_sections existing
  where existing.club_id = p_club and not (p_state ? existing.section);

  insert into public.club_phase_a_projection(club_id, source_version) values (p_club, p_version)
  on conflict (club_id) do update set source_version = excluded.source_version, updated_at = now();
end;
$$;

create function public.restore_club_phase_a(p_club uuid, p_version bigint, p_base jsonb)
returns jsonb language plpgsql stable set search_path = '' as $$
declare result jsonb;
begin
  if not exists (select 1 from public.club_phase_a_projection a where a.club_id = p_club and a.source_version = p_version)
  then return null; end if;

  result := p_base || coalesce((
    select jsonb_object_agg(h.section, h.payload) from public.club_history_sections h where h.club_id = p_club
  ), '{}'::jsonb);
  if jsonb_typeof(p_base -> 'people') <> 'array' or not (p_base ? 'people') then return result; end if;
  return jsonb_set(result, '{people}', coalesce((
    select jsonb_agg(case when a.payload is null then p.person else p.person || a.payload end order by p.ordinal)
    from jsonb_array_elements(p_base -> 'people') with ordinality p(person, ordinal)
    left join public.club_private_profiles a
      on a.club_id = p_club and a.ordinal = p.ordinal and a.person_id = p.person ->> 'id'
  ), '[]'::jsonb));
end;
$$;

-- Only an opted-in shadow receives the extra writes. The backfill below starts it in
-- one locked transaction, so normal writes and the seed cannot race.
create function public.sync_club_phase_a()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if old.state is not distinct from new.state and old.version = new.version then return new; end if;
  if exists (select 1 from public.club_phase_a_projection a where a.club_id = new.id) then
    perform public.project_club_phase_a(new.id, new.version, new.state);
  end if;
  return new;
end;
$$;

create trigger club_phase_a_projection_write after update of state, version on public.clubs
for each row execute function public.sync_club_phase_a();

-- Only new task-email actions create a held intent. Historical snapshots, research simulators,
-- backup restores and database backfills do not produce new externally deliverable work.
create function public.record_task_outbox(p_club uuid, p_version bigint, p_before jsonb, p_after jsonb)
returns void language sql set search_path = '' as $$
  insert into public.notification_outbox(club_id, kind, intent_key, recipient_id, payload, source_version)
  select p_club, 'task_assigned', md5(entry.email::text), entry.email ->> 'toId',
    jsonb_build_object('emailId', entry.email ->> 'id', 'nodeId', entry.email ->> 'nodeId',
                       'senderId', entry.email ->> 'fromId', 'recordedOn', entry.email ->> 'sentOn'), p_version
  from jsonb_array_elements(case when jsonb_typeof(p_after -> 'taskEmails') = 'array'
    then p_after -> 'taskEmails' else '[]'::jsonb end) entry(email)
  where nullif(entry.email ->> 'id', '') is not null and nullif(entry.email ->> 'toId', '') is not null
    and nullif(entry.email ->> 'nodeId', '') is not null
    and not exists (
      select 1 from jsonb_array_elements(case when jsonb_typeof(p_before -> 'taskEmails') = 'array'
        then p_before -> 'taskEmails' else '[]'::jsonb end) past(email)
      where past.email ->> 'id' = entry.email ->> 'id'
    )
  on conflict (club_id, kind, intent_key) do nothing;
$$;

-- Backfill a single consistent version while holding the same club lock as a normal write.
create function public.backfill_club_phase_a(p_club uuid, p_expected_version bigint)
returns boolean language plpgsql security definer set search_path = '' as $$
declare current_state jsonb;
begin
  select c.state into current_state from public.clubs c where c.id = p_club and c.version = p_expected_version for update;
  if not found then return false; end if;
  perform public.project_club_phase_a(p_club, p_expected_version, current_state);
  return public.restore_club_phase_a(p_club, p_expected_version, public.phase_a_base_state(current_state))
    is not distinct from current_state;
end;
$$;

revoke all on function public.phase_a_private_fields(), public.phase_a_history_fields(), public.phase_a_base_state(jsonb),
  public.project_club_phase_a(uuid,bigint,jsonb), public.restore_club_phase_a(uuid,bigint,jsonb),
  public.sync_club_phase_a(), public.record_task_outbox(uuid,bigint,jsonb,jsonb),
  public.backfill_club_phase_a(uuid,bigint) from public, anon, authenticated;
grant execute on function public.phase_a_private_fields(), public.phase_a_history_fields(), public.phase_a_base_state(jsonb),
  public.restore_club_phase_a(uuid,bigint,jsonb), public.backfill_club_phase_a(uuid,bigint) to service_role;
create or replace function public.save_club(p_club uuid, p_from bigint, p_state jsonb, p_name text, p_actor uuid, p_person text, p_actions text[], p_acting_as text default null)
returns bigint
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_version bigint;
  v_detail jsonb;
  v_previous jsonb;
begin
  -- All write paths lock the club before its membership to match Playbook publication.
  select c.state into v_previous from public.clubs c where c.id = p_club and c.version = p_from for update;
  if not found then return null; end if;
  perform 1 from public.club_members m
   where m.club_id = p_club and m.user_id = p_actor and m.person_id = p_person
     for update;
  if not found then return null; end if;

  update public.clubs c
     set state = p_state, name = left(p_name, 200), version = c.version + 1, updated_at = now()
   where c.id = p_club and c.version = p_from
  returning c.version into v_version;
  if v_version is null then
    return null;
  end if;
  v_detail := jsonb_build_object(
    'from', p_from,
    'to', v_version,
    'actions', (select coalesce(jsonb_agg(left(a, 60)), '[]'::jsonb) from unnest(p_actions[1:20]) as a)
  );
  if p_acting_as is not null then
    v_detail := v_detail || jsonb_build_object('acting_as', left(p_acting_as, 100));
  end if;
  insert into public.audit_events (club_id, actor_user_id, person_id, kind, detail)
  values (p_club, p_actor, left(p_person, 100), 'actions_saved', v_detail);
  if 'sendTaskEmail' = any(p_actions) then
    perform public.record_task_outbox(p_club, v_version, v_previous, p_state);
  end if;
  return v_version;
end;
$$;

revoke all on function public.save_club(uuid, bigint, jsonb, text, uuid, text, text[], text) from public, anon, authenticated;
grant execute on function public.save_club(uuid, bigint, jsonb, text, uuid, text, text[], text) to service_role;

notify pgrst, 'reload schema';
