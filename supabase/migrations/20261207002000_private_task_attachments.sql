-- Shared task evidence is served only through an authenticated club API.
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('club-task-attachments', 'club-task-attachments', false, 2097152, array['application/octet-stream']);

create policy "Shared task files stay server-only" on storage.objects
  as restrictive for all to anon, authenticated
  using (bucket_id <> 'club-task-attachments')
  with check (bucket_id <> 'club-task-attachments');

create table public.task_attachments (
  club_id uuid not null references public.clubs (id),
  id uuid not null,
  node_id text not null check (char_length(node_id) between 1 and 200),
  actor_user_id uuid not null,
  person_id text not null check (char_length(person_id) between 1 and 100),
  owner_id text not null check (char_length(owner_id) between 1 and 100),
  owner_version integer not null check (owner_version >= 0),
  name text not null check (char_length(name) between 1 and 168),
  size integer not null check (size between 1 and 2097152),
  sha256 text not null check (sha256 ~ '^[0-9a-f]{64}$'),
  status text not null default 'uploading' check (status in ('uploading', 'ready', 'attached', 'expired')),
  created_at timestamptz not null default now(),
  expires_at timestamptz not null default now() + interval '1 day',
  cleanup_after timestamptz,
  primary key (club_id, id)
);
create index task_attachments_daily on public.task_attachments (club_id, created_at desc);
create index task_attachments_expiring on public.task_attachments (expires_at) where status <> 'attached';
alter table public.task_attachments enable row level security;
revoke all on public.task_attachments from public, anon, authenticated;
grant select, delete on public.task_attachments to service_role;

create function public.reserve_task_attachment(p_club uuid, p_from bigint, p_id uuid, p_node text,
  p_actor uuid, p_person text, p_owner text, p_owner_version integer, p_name text, p_size integer, p_sha text)
returns text language plpgsql security definer set search_path = '' as $$
declare
  v_state jsonb;
  v_file public.task_attachments%rowtype;
begin
  select c.state into v_state from public.clubs c where c.id = p_club and c.version = p_from for update;
  if not found then return 'busy'; end if;
  perform 1 from public.club_members m
   where m.club_id = p_club and m.user_id = p_actor and m.person_id = p_person for update;
  if not found then return 'busy'; end if;
  if not exists (
    select 1 from jsonb_array_elements(v_state -> 'people') person
    where person ->> 'id' = p_person and coalesce(person ->> 'leftOn', '') = ''
      and coalesce(person ->> 'incomingFor', '') = ''
  ) or not exists (
    select 1 from jsonb_array_elements(v_state -> 'nodes') node
    where node ->> 'id' = p_node and node ->> 'ownerId' = p_owner
      and coalesce(node ->> 'ownerVersion', '0') = p_owner_version::text
      and node ->> 'status' <> 'unclaimed'
  ) or (p_person <> p_owner and not exists (
    select 1 from jsonb_array_elements(v_state -> 'roles') role
    where role ->> 'holderId' = p_person and role ->> 'fn' = 'president'
  )) then return 'invalid'; end if;

  select * into v_file from public.task_attachments a where a.club_id = p_club and a.id = p_id for update;
  if found then
    if v_file.status = 'expired' or (v_file.status <> 'attached' and v_file.expires_at <= now())
      or (v_file.node_id, v_file.actor_user_id, v_file.person_id, v_file.owner_id, v_file.owner_version, v_file.name, v_file.size, v_file.sha256)
      is distinct from (p_node, p_actor, p_person, p_owner, p_owner_version, p_name, p_size, p_sha)
    then return 'invalid'; end if;
    return 'existing';
  end if;
  if (select count(*) from public.task_attachments a where a.club_id = p_club and a.created_at > now() - interval '1 day') >= 96
    or (select count(*) from public.task_attachments a where a.club_id = p_club and a.actor_user_id = p_actor and a.created_at > now() - interval '1 day') >= 12
    or (select count(*) from public.task_attachments a where a.club_id = p_club and a.status <> 'attached') >= 192
  then return 'quota'; end if;
  insert into public.task_attachments (club_id, id, node_id, actor_user_id, person_id, owner_id, owner_version, name, size, sha256)
  values (p_club, p_id, p_node, p_actor, p_person, p_owner, p_owner_version, p_name, p_size, p_sha);
  return 'reserved';
end;
$$;

create function public.ready_task_attachment(p_club uuid, p_id uuid, p_sha text)
returns boolean language plpgsql security definer set search_path = '' as $$
begin
  update public.task_attachments a set status = 'ready'
   where a.club_id = p_club and a.id = p_id and a.sha256 = p_sha
     and a.status in ('uploading', 'ready') and a.expires_at > now();
  return found;
end;
$$;

-- Lock the club and membership first, then reservations. The normal CAS
-- writes the business record and audit row, and the same transaction binds
-- the immutable objects to that write.
create function public.save_club_with_task_files(p_club uuid, p_from bigint, p_state jsonb, p_name text,
  p_actor uuid, p_person text, p_actions text[], p_files uuid[])
returns bigint language plpgsql security definer set search_path = '' as $$
declare
  v_old jsonb;
  v_file public.task_attachments%rowtype;
  v_id uuid;
  v_version bigint;
begin
  if cardinality(p_files) is null or cardinality(p_files) not between 1 and 60 then return null; end if;
  select c.state into v_old from public.clubs c where c.id = p_club and c.version = p_from for update;
  if not found then return null; end if;
  perform 1 from public.club_members m
   where m.club_id = p_club and m.user_id = p_actor and m.person_id = p_person for update;
  if not found then return null; end if;

  foreach v_id in array p_files loop
    select * into v_file from public.task_attachments a where a.club_id = p_club and a.id = v_id for update;
    if not found or v_file.status <> 'ready' or v_file.expires_at <= now()
      or v_file.actor_user_id <> p_actor or v_file.person_id <> p_person
    then return null; end if;
    if not exists (
      select 1 from jsonb_array_elements(v_old -> 'people') person
       where person ->> 'id' = p_person and coalesce(person ->> 'leftOn', '') = '' and coalesce(person ->> 'incomingFor', '') = ''
    ) or (p_person <> v_file.owner_id and not exists (
      select 1 from jsonb_array_elements(v_old -> 'roles') role
       where role ->> 'holderId' = p_person and role ->> 'fn' = 'president'
    )) or not exists (
      select 1 from jsonb_array_elements(v_old -> 'nodes') node
       where node ->> 'id' = v_file.node_id and node ->> 'ownerId' = v_file.owner_id
         and coalesce(node ->> 'ownerVersion', '0') = v_file.owner_version::text
         and node ->> 'status' <> 'unclaimed'
    ) or not exists (
      select 1 from jsonb_array_elements(p_state -> 'nodes') node
       where node ->> 'id' = v_file.node_id and node ->> 'ownerId' = v_file.owner_id
         and coalesce(node ->> 'ownerVersion', '0') = v_file.owner_version::text
         and (node -> 'taskWork' -> 'files') @> jsonb_build_array(jsonb_build_object(
           'id', v_id::text, 'name', v_file.name, 'size', v_file.size, 'storage', 'club'))
         and exists (select 1 from jsonb_array_elements(node -> 'taskWork' -> 'submissions') submission
           where submission ->> 'authorId' = p_person and (submission -> 'attachmentIds') ? v_id::text)
    ) then return null; end if;
  end loop;

  v_version := public.save_club(p_club, p_from, p_state, p_name, p_actor, p_person, p_actions);
  if v_version is null then return null; end if;
  update public.task_attachments a set status = 'attached'
   where a.club_id = p_club and a.id = any(p_files);
  return v_version;
end;
$$;

-- Lease expired staging rows in bounded groups. Attached records never enter this path.
-- Leave a grace period for any already running request before the object is removed.
create function public.claim_expired_task_attachments()
returns table (club_id uuid, id uuid) language sql security definer set search_path = '' as $$
  with candidates as (
    select a.club_id, a.id from public.task_attachments a
    where a.status <> 'attached' and a.expires_at < now() - interval '15 minutes'
      and coalesce(a.cleanup_after, a.expires_at) <= now()
    order by a.expires_at, a.club_id, a.id limit 48 for update skip locked
  )
  update public.task_attachments a set status = 'expired', cleanup_after = now() + interval '15 minutes'
    from candidates c where a.club_id = c.club_id and a.id = c.id
  returning a.club_id, a.id;
$$;

revoke all on function public.reserve_task_attachment(uuid, bigint, uuid, text, uuid, text, text, integer, text, integer, text) from public, anon, authenticated;
revoke all on function public.ready_task_attachment(uuid, uuid, text) from public, anon, authenticated;
revoke all on function public.save_club_with_task_files(uuid, bigint, jsonb, text, uuid, text, text[], uuid[]) from public, anon, authenticated;
revoke all on function public.claim_expired_task_attachments() from public, anon, authenticated;
grant execute on function public.reserve_task_attachment(uuid, bigint, uuid, text, uuid, text, text, integer, text, integer, text) to service_role;
grant execute on function public.ready_task_attachment(uuid, uuid, text) to service_role;
grant execute on function public.save_club_with_task_files(uuid, bigint, jsonb, text, uuid, text, text[], uuid[]) to service_role;
grant execute on function public.claim_expired_task_attachments() to service_role;

notify pgrst, 'reload schema';
