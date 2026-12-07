-- Each club keeps either its full legacy document or a compact base with authoritative side rows.
alter table public.clubs
  add column storage_mode text not null default 'legacy' check (storage_mode in ('legacy', 'normalized')),
  add column storage_write jsonb check (storage_write is null);
comment on column public.clubs.storage_write is 'Transient full input to the storage trigger. Always SQL NULL on disk.';

create table public.club_phase_c_authority (
  club_id uuid primary key references public.clubs(id) on delete cascade,
  source_version bigint not null check (source_version >= 1),
  document_digest bytea not null check (octet_length(document_digest) = 32)
);

create table public.club_phase_c_events (
  club_id uuid not null references public.clubs(id) on delete cascade,
  id bigint generated always as identity,
  operation text not null check (operation in ('activate', 'rollback')),
  source_version bigint not null,
  operator_session name not null default session_user,
  operator_role text not null default current_setting('role', true),
  created_at timestamptz not null default now(),
  primary key (club_id, id)
);

alter table public.club_phase_c_authority enable row level security;
alter table public.club_phase_c_events enable row level security;
revoke all on public.club_phase_c_authority, public.club_phase_c_events from public, anon, authenticated, service_role;
grant select on public.club_phase_c_events to service_role;

create function public.phase_c_document_digest(p_document jsonb)
returns bytea language sql immutable strict parallel safe set search_path = '' as $$
  select sha256(convert_to(p_document::text, 'UTF8'));
$$;

create function public.phase_c_base_state(p_document jsonb)
returns jsonb language sql immutable strict set search_path = '' as $$
  select public.phase_a_base_state(public.phase_b_base_state(p_document));
$$;

create function public.phase_c_restore_projections(p_club uuid, p_version bigint, p_base jsonb)
returns jsonb language sql stable strict set search_path = '' as $$
  select public.restore_club_phase_a(p_club, p_version, public.phase_b_restore_entities(p_club, p_base, p.collections))
  from public.club_phase_b_projection p
  where p.club_id = p_club and p.enabled and p.source_version = p_version;
$$;

-- Call with the version, base and mode from the same clubs row. Missing current-version projection metadata fails closed.
create function public.club_assembled_state(p_club uuid, p_version bigint, p_base jsonb, p_normalized boolean)
returns jsonb language sql stable strict security definer set search_path = '' as $$
  select case when not p_normalized then p_base else (
    select public.phase_c_restore_projections(p_club, p_version, p_base)
    from public.club_phase_c_authority a
    where a.club_id = p_club and a.source_version = p_version
  ) end;
$$;

-- Before changing modes, check the full document under the same club lock as an ordinary save.
create function public.phase_c_activation_holds(p_club uuid, p_version bigint, p_full jsonb)
returns text[] language sql stable strict set search_path = '' as $$
  select coalesce(array(select jsonb_array_elements_text(public.club_phase_b_status(p_club) -> 'holdReasons')), '{}')
    || case when public.restore_club_phase_a(p_club, p_version, public.phase_a_base_state(p_full)) is distinct from p_full
      then array['phase_a_shadow_mismatch'] else '{}'::text[] end;
$$;

-- Writes use a versioned full document from an authenticated business RPC. An unmarked
-- table update cannot reinterpret a compact base as a full snapshot or switch the mode.
create function public.sync_club_phase_c()
returns trigger language plpgsql security definer set search_path = '' as $$
declare
  full_state jsonb := new.storage_write;
  base jsonb;
  assembled jsonb;
  holds text[];
begin
  new.storage_write := null;
  if tg_op = 'INSERT' then
    if new.storage_mode <> 'legacy' or full_state is not null then
      raise exception using errcode = '55000', message = 'Create the club in legacy storage before enabling normalization';
    end if;
    return new;
  end if;

  if old.storage_mode = 'legacy' and new.storage_mode = 'legacy' then
    if full_state is not null then raise exception using errcode = '55000', message = 'Unexpected normalized storage input'; end if;
    return new;
  end if;

  if full_state is null then
    if (new.storage_mode, new.version, new.state) is not distinct from (old.storage_mode, old.version, old.state) then return new; end if;
    raise exception using errcode = '55000', message = 'Use the versioned club API to change normalized storage';
  end if;
  if jsonb_typeof(full_state) is distinct from 'object' or new.state is distinct from old.state then
    raise exception using errcode = '22023', message = 'Normalized storage requires an assembled club document';
  end if;

  if new.storage_mode <> old.storage_mode then
    if new.version <> old.version then
      raise exception using errcode = '55000', message = 'Storage mode changes must keep the current business version';
    end if;

    if new.storage_mode = 'normalized' then
      base := public.phase_c_base_state(full_state);
      if full_state is distinct from old.state
        or cardinality(public.phase_c_activation_holds(old.id, old.version, full_state)) <> 0
        or public.phase_c_restore_projections(old.id, old.version, base) is distinct from full_state
      then raise exception using errcode = '55000', message = 'The current club version cannot be activated'; end if;

      insert into public.club_phase_c_authority(club_id, source_version, document_digest)
      values (old.id, old.version, public.phase_c_document_digest(full_state));
      new.state := base;
      insert into public.club_phase_c_events(club_id, operation, source_version) values (old.id, 'activate', old.version);
    else
      assembled := public.club_assembled_state(old.id, old.version, old.state, true);
      if assembled is null or full_state is distinct from assembled or not exists (
        select 1 from public.club_phase_c_authority a
        where a.club_id = old.id and a.source_version = old.version and a.document_digest = public.phase_c_document_digest(assembled)
      ) then raise exception using errcode = '55000', message = 'The current normalized club version cannot be restored'; end if;

      new.state := full_state;
      delete from public.club_phase_c_authority a where a.club_id = old.id;
      insert into public.club_phase_c_events(club_id, operation, source_version) values (old.id, 'rollback', old.version);
    end if;
    return new;
  end if;

  if new.version <> old.version + 1 or not exists (
    select 1 from public.club_phase_c_authority a where a.club_id = old.id and a.source_version = old.version
  ) then raise exception using errcode = '55000', message = 'The normalized club version is stale'; end if;

  -- An assembled document may clear a required collection with [], while a compact input omits it.
  if exists (
    select 1 from public.club_phase_b_projection p cross join lateral unnest(p.collections) f(key)
    where p.club_id = old.id and p.enabled and p.source_version = old.version
      and f.key in ('events', 'nodes', 'notifications') and jsonb_typeof(full_state -> f.key) is distinct from 'array'
  ) then raise exception using errcode = '22023', message = 'Required collections are missing from the assembled club document'; end if;

  perform public.project_club_phase_a(old.id, new.version, full_state);
  perform public.project_club_phase_b(old.id, new.version, full_state, 'sync');
  base := public.phase_c_base_state(full_state);

  select p.hold_reasons into holds from public.club_phase_b_projection p
  where p.club_id = old.id and p.enabled and p.source_version = new.version and p.checked_version = new.version;
  if not found or public.phase_c_restore_projections(old.id, new.version, base) is distinct from full_state then
    raise exception using errcode = '55000', message = 'The normalized write could not preserve the complete club document';
  end if;
  -- A historical relationship can legitimately outlive its target. Keep it verbatim.
  if exists (select 1 from unnest(holds) h(reason) where not starts_with(h.reason, 'unresolved_')) then
    raise exception using errcode = '22023', message = 'The normalized write produced an invalid club relationship or value';
  end if;

  update public.club_phase_c_authority a set source_version = new.version, document_digest = public.phase_c_document_digest(full_state)
  where a.club_id = old.id and a.source_version = old.version;
  new.state := base;
  return new;
end;
$$;

create trigger club_phase_c_storage_write
before insert or update of state, version, storage_mode, storage_write on public.clubs
for each row execute function public.sync_club_phase_c();

-- Internal to the server's authenticated RPCs. It retains the original update/CAS semantics.
create function public.write_club_document(p_club uuid, p_from bigint, p_state jsonb, p_name text)
returns bigint language sql volatile set search_path = '' as $$
  update public.clubs c set
    state = case when c.storage_mode = 'legacy' then p_state else c.state end,
    storage_write = case when c.storage_mode = 'normalized' then coalesce(p_state, 'null'::jsonb) end,
    name = left(p_name, 200), version = c.version + 1, updated_at = now()
  where c.id = p_club and c.version = p_from
  returning c.version;
$$;

-- Once side rows own the document, only the BEFORE trigger may update them.
create or replace function public.sync_club_phase_a()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if old.storage_mode <> 'legacy' or new.storage_mode <> 'legacy'
    or (old.state is not distinct from new.state and old.version = new.version) then return new; end if;
  if exists (select 1 from public.club_phase_a_projection a where a.club_id = new.id) then
    perform public.project_club_phase_a(new.id, new.version, new.state);
  end if;
  return new;
end;
$$;

create or replace function public.sync_club_phase_b()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if old.storage_mode <> 'legacy' or new.storage_mode <> 'legacy'
    or not exists (select 1 from public.club_phase_b_projection p where p.club_id = new.id and p.enabled)
    or (old.state is not distinct from new.state and old.version = new.version)
  then return new; end if;

  if (old.state -> 'people', old.state -> 'events', old.state -> 'nodes', old.state -> 'funding',
      old.state -> 'notifications', old.state #> '{org,workflowTemplates}')
    is not distinct from
     (new.state -> 'people', new.state -> 'events', new.state -> 'nodes', new.state -> 'funding',
      new.state -> 'notifications', new.state #> '{org,workflowTemplates}') then
    update public.club_phase_b_projection p
    set checked_version = new.version, source_version = new.version, checked_at = now()
    where p.club_id = new.id and p.source_version = old.version and p.checked_version = old.version and cardinality(p.hold_reasons) = 0;
    if found then return new; end if;
  end if;

  perform public.project_club_phase_b(new.id, new.version, new.state, 'sync');
  return new;
end;
$$;

-- Older maintenance entry points operate only on the original full document.
create or replace function public.backfill_club_phase_a(p_club uuid, p_expected_version bigint)
returns boolean language plpgsql security definer set search_path = '' as $$
declare current_state jsonb;
begin
  select c.state into current_state from public.clubs c
  where c.id = p_club and c.version = p_expected_version and c.storage_mode = 'legacy' for update;
  if not found then return false; end if;
  perform public.project_club_phase_a(p_club, p_expected_version, current_state);
  return public.restore_club_phase_a(p_club, p_expected_version, public.phase_a_base_state(current_state))
    is not distinct from current_state;
end;
$$;

create or replace function public.enable_club_phase_b(p_club uuid, p_expected_version bigint)
returns boolean language plpgsql security definer set search_path = '' as $$
declare current_state jsonb;
begin
  select c.state into current_state from public.clubs c
  where c.id = p_club and c.version = p_expected_version and c.storage_mode = 'legacy' for update;
  if not found then return false; end if;
  insert into public.club_phase_b_projection(club_id) values (p_club)
  on conflict (club_id) do update set enabled = true;
  return public.project_club_phase_b(p_club, p_expected_version, current_state, 'enable');
end;
$$;

create or replace function public.disable_club_phase_b(p_club uuid, p_expected_version bigint)
returns boolean language plpgsql security definer set search_path = '' as $$
begin
  perform 1 from public.clubs c where c.id = p_club and c.version = p_expected_version and c.storage_mode = 'legacy' for update;
  if not found then return false; end if;
  update public.club_phase_b_projection set enabled = false where club_id = p_club and enabled;
  if found then
    insert into public.club_phase_b_checks(club_id, checked_version, operation, hold_reasons)
    values (p_club, p_expected_version, 'disable', '{}');
  end if;
  return true;
end;
$$;

create or replace function public.club_phase_b_status(p_club uuid)
returns jsonb language sql stable security definer set search_path = '' as $$
  select jsonb_build_object(
    'enabled', coalesce(p.enabled, false), 'currentVersion', c.version,
    'sourceVersion', p.source_version, 'checkedVersion', p.checked_version, 'checkedAt', p.checked_at,
    'ready', cardinality(checks.reasons) = 0, 'holdReasons', checks.reasons
  )
  from public.clubs c left join public.club_phase_b_projection p on p.club_id = c.id
  cross join lateral (select case
    when p.enabled is not true then array['disabled']
    when p.checked_version is distinct from c.version then array['unchecked_version']
    when cardinality(p.hold_reasons) > 0 then p.hold_reasons
    when p.source_version is distinct from c.version then array['stale_shadow']
    when c.storage_mode = 'legacy'
      and public.phase_b_restore_entities(c.id, public.phase_b_base_state(c.state), p.collections) is distinct from c.state
      then array['shadow_mismatch']
    else '{}'::text[]
    end as reasons) checks
  where c.id = p_club;
$$;

create function public.club_phase_c_status(p_club uuid)
returns jsonb language sql stable security definer set search_path = '' as $$
  select jsonb_build_object(
    'storageMode', c.storage_mode, 'currentVersion', c.version,
    'readyToActivate', c.storage_mode = 'legacy' and cardinality(checks.reasons) = 0,
    'canRestore', c.storage_mode = 'normalized' and not ('normalized_state_mismatch' = any(checks.reasons)),
    'holdReasons', checks.reasons
  )
  from public.clubs c left join public.club_phase_c_authority a on a.club_id = c.id
  cross join lateral (select case when c.storage_mode = 'legacy'
    then public.phase_c_activation_holds(c.id, c.version, c.state)
    else coalesce(array(select jsonb_array_elements_text(public.club_phase_b_status(c.id) -> 'holdReasons')), '{}')
      || case when a.source_version is distinct from c.version or a.document_digest is distinct from
        public.phase_c_document_digest(public.club_assembled_state(c.id, c.version, c.state, true))
        then array['normalized_state_mismatch'] else '{}'::text[] end
    end as reasons) checks
  where c.id = p_club;
$$;

-- Repeat preparation safely at the current source version. Existing holds stay visible.
create function public.prepare_club_phase_c(p_club uuid, p_expected_version bigint)
returns boolean language plpgsql security definer set search_path = '' as $$
declare
  stored public.clubs%rowtype;
  phase_b jsonb;
begin
  select * into stored from public.clubs c where c.id = p_club and c.version = p_expected_version for update;
  if not found or stored.storage_mode <> 'legacy' then return false; end if;

  if public.restore_club_phase_a(p_club, p_expected_version, public.phase_a_base_state(stored.state)) is distinct from stored.state
  then perform public.backfill_club_phase_a(p_club, p_expected_version); end if;

  phase_b := public.club_phase_b_status(p_club);
  if phase_b -> 'holdReasons' ?| array['disabled', 'unchecked_version', 'stale_shadow', 'shadow_mismatch']
    then perform public.enable_club_phase_b(p_club, p_expected_version); end if;

  return cardinality(public.phase_c_activation_holds(p_club, p_expected_version, stored.state)) = 0
    and public.phase_c_restore_projections(p_club, p_expected_version, public.phase_c_base_state(stored.state)) is not distinct from stored.state;
end;
$$;

create function public.activate_club_phase_c(p_club uuid, p_expected_version bigint)
returns boolean language plpgsql security definer set search_path = '' as $$
declare stored public.clubs%rowtype;
begin
  select * into stored from public.clubs c where c.id = p_club and c.version = p_expected_version for update;
  if not found then return false; end if;
  if stored.storage_mode = 'normalized'
    then return coalesce((public.club_phase_c_status(p_club) ->> 'canRestore')::boolean, false); end if;
  if cardinality(public.phase_c_activation_holds(p_club, p_expected_version, stored.state)) <> 0
    or public.phase_c_restore_projections(p_club, p_expected_version, public.phase_c_base_state(stored.state)) is distinct from stored.state
  then return false; end if;
  update public.clubs c set storage_mode = 'normalized', storage_write = stored.state where c.id = p_club;
  return true;
end;
$$;

create function public.rollback_club_phase_c(p_club uuid, p_expected_version bigint)
returns boolean language plpgsql security definer set search_path = '' as $$
declare
  stored public.clubs%rowtype;
  assembled jsonb;
begin
  select * into stored from public.clubs c where c.id = p_club and c.version = p_expected_version for update;
  if not found then return false; end if;
  if stored.storage_mode = 'legacy' then return true; end if;
  assembled := public.club_assembled_state(p_club, p_expected_version, stored.state, true);
  if assembled is null or not exists (
    select 1 from public.club_phase_c_authority a
    where a.club_id = p_club and a.source_version = p_expected_version
      and a.document_digest = public.phase_c_document_digest(assembled)
  ) then return false; end if;
  update public.clubs c set storage_mode = 'legacy', storage_write = assembled where c.id = p_club;
  return true;
end;
$$;

revoke all on function public.phase_c_document_digest(jsonb), public.phase_c_base_state(jsonb),
  public.phase_c_restore_projections(uuid,bigint,jsonb), public.phase_c_activation_holds(uuid,bigint,jsonb),
  public.sync_club_phase_c(), public.write_club_document(uuid,bigint,jsonb,text),
  public.club_assembled_state(uuid,bigint,jsonb,boolean), public.club_phase_c_status(uuid),
  public.prepare_club_phase_c(uuid,bigint), public.activate_club_phase_c(uuid,bigint), public.rollback_club_phase_c(uuid,bigint)
from public, anon, authenticated, service_role;

grant execute on function public.club_assembled_state(uuid,bigint,jsonb,boolean), public.club_phase_c_status(uuid),
  public.prepare_club_phase_c(uuid,bigint), public.activate_club_phase_c(uuid,bigint), public.rollback_club_phase_c(uuid,bigint)
to service_role;

notify pgrst, 'reload schema';
