-- Representation-aware readers and transaction entry points. Activate normalized clubs only after deploying this adapter.
create function public.club_storage_task(p_club uuid, p_version bigint, p_base jsonb, p_normalized boolean, p_node text)
returns jsonb language sql stable set search_path = '' as $$
  select case when p_normalized then (
    select t.payload from public.club_tasks t join public.club_phase_b_projection b on b.club_id = t.club_id
    join public.club_phase_c_authority a on a.club_id = t.club_id and a.source_version = p_version
    where t.club_id = p_club and t.id = p_node and b.enabled and b.source_version = p_version
  ) else (
    select t.node from jsonb_array_elements(case when jsonb_typeof(p_base -> 'nodes') = 'array'
      then p_base -> 'nodes' else '[]'::jsonb end) t(node)
    where t.node ->> 'id' = p_node limit 1
  ) end;
$$;

create function public.club_workspace_record(p_club public.clubs)
returns jsonb language plpgsql stable set search_path = '' as $$
declare workspace jsonb;
begin
  workspace := public.club_assembled_state(p_club.id, p_club.version, p_club.state, p_club.storage_mode = 'normalized');
  if workspace is null then raise exception 'Club storage is out of sync' using errcode = 'PC002'; end if;
  return jsonb_build_object('id',p_club.id,'name',p_club.name,'invite_code',p_club.invite_code,
    'state',workspace,'version',p_club.version,'timezone',p_club.timezone,'is_test',p_club.is_test);
end;
$$;

create function public.club_workspace_for_member(p_user uuid)
returns jsonb language sql stable security definer set search_path = '' as $$
  select coalesce(jsonb_agg(jsonb_build_object('club_id',m.club_id,'person_id',m.person_id,'is_admin',m.is_admin,
    'club',public.club_workspace_record(c)) order by m.joined_at),'[]'::jsonb)
  from public.club_members m join public.clubs c on c.id=m.club_id
  where m.user_id=p_user;
$$;

create function public.club_workspace_by_id(p_club uuid)
returns jsonb language sql stable security definer set search_path = '' as $$
  select public.club_workspace_record(c) from public.clubs c where c.id=p_club;
$$;

create function public.club_workspace_by_invite(p_invite uuid)
returns jsonb language sql stable security definer set search_path = '' as $$
  select public.club_workspace_record(c) from public.clubs c where c.invite_code=p_invite;
$$;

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
  perform 1 from public.clubs c where c.id = p_club and c.version = p_from for update;
  if not found then return null; end if;
  perform 1 from public.club_members m
   where m.club_id = p_club and m.user_id = p_actor and m.person_id = p_person
     for update;
  if not found then return null; end if;

  if 'sendTaskEmail' = any(p_actions) then
    select jsonb_build_object('taskEmails', case when c.storage_mode = 'normalized' then h.payload
      else c.state -> 'taskEmails' end) into v_previous
    from public.clubs c left join public.club_history_sections h on h.club_id=c.id and h.section='taskEmails'
    where c.id=p_club;
  end if;
  v_version := public.write_club_document(p_club, p_from, p_state, p_name);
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

create or replace function public.save_club_test_change(p_club uuid, p_from bigint, p_state jsonb, p_name text, p_actor uuid, p_person text, p_tool text, p_date text default null)
returns bigint
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_current bigint;
  v_is_test boolean;
  v_backup uuid;
  v_version bigint;
  v_detail jsonb;
begin
  if p_tool is null or p_tool not in ('reset', 'fresh', 'clock') then
    raise exception 'unknown test tool';
  end if;
  select c.version, c.is_test into v_current, v_is_test
    from public.clubs c
   where c.id = p_club
     for update;
  if v_current is null or v_current <> p_from then
    return null;
  end if;
  if not v_is_test then
    raise exception 'not a test club';
  end if;
  perform 1 from public.club_members m
   where m.club_id = p_club and m.user_id = p_actor and m.person_id = p_person
     for update;
  if not found then return null; end if;

  insert into public.club_backups (club_id, version, name, state, reason, created_by)
  select c.id, c.version, c.name, public.club_assembled_state(c.id,c.version,c.state,c.storage_mode='normalized'), 'test_' || p_tool, p_actor
    from public.clubs c
   where c.id = p_club
  returning id into v_backup;
  v_version := public.write_club_document(p_club, p_from, p_state, p_name);
  if v_version is null then raise exception 'Club backup did not commit with its change'; end if;
  v_detail := jsonb_build_object('from', p_from, 'to', v_version, 'backup', v_backup);
  if p_tool = 'clock' and p_date is not null then
    v_detail := v_detail || jsonb_build_object('date', left(p_date, 10));
  end if;
  insert into public.audit_events (club_id, actor_user_id, person_id, kind, detail)
  values (p_club, p_actor, left(p_person, 100), 'test_' || p_tool, v_detail);
  return v_version;
end;
$$;

create or replace function public.club_task_submission_history(
  p_user uuid, p_club uuid, p_node text, p_revision bigint, p_actor text default null,
  p_after text default null, p_submission text default null, p_file text default null
)
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  with binding as (
    select m.person_id as owner_id, coalesce(p_actor, m.person_id) as actor_id, c.is_test, c.state, c.id, c.version, c.storage_mode
    from public.club_members m join public.clubs c on c.id = m.club_id
    where m.club_id = p_club and m.user_id = p_user
  ), scope_rows as (
    select b.*,
      (select person from jsonb_array_elements(b.state->'people') person where person->>'id' = b.actor_id limit 1) as actor,
      (select jsonb_agg(jsonb_build_object(
        'id', person->'id', 'roleId', person->'roleId', 'leftOn', person->'leftOn', 'incomingFor', person->'incomingFor'
      )) from jsonb_array_elements(b.state->'people') person where person->>'id' in (b.owner_id, b.actor_id)) as people,
      (select jsonb_agg(jsonb_build_object('id', role->'id', 'holderId', role->'holderId', 'fn', role->'fn'))
        from jsonb_array_elements(b.state->'roles') role
        where exists (select 1 from jsonb_array_elements(b.state->'people') person
            where person->>'id' in (b.owner_id, b.actor_id) and person->>'roleId' = role->>'id')) as roles
    from binding b
  ), task as (
    select s.*,
      public.club_storage_task(s.id, s.version, s.state, s.storage_mode = 'normalized', p_node) as node
    from scope_rows s
    where s.actor is not null
  ), work as (
    select t.*,
      nullif(t.actor->>'leftOn', '') as left_on,
      nullif(t.actor->>'incomingFor', '') is not null as incoming,
      case when t.node#>'{taskWork,version}' in ('1'::jsonb, '2'::jsonb)
        and t.node#>>'{taskWork,revision}' ~ '^[0-9]{1,16}$'
        then case when (t.node#>>'{taskWork,revision}')::bigint <= 9007199254740991
          then (t.node#>>'{taskWork,revision}')::bigint end end as raw_revision
    from task t
  ), visible as (
    select entry, position
    from work w cross join lateral jsonb_array_elements(
      case when jsonb_typeof(w.node#>'{taskWork,submissions}') = 'array'
        then w.node#>'{taskWork,submissions}' else '[]'::jsonb end
    ) with ordinality as a(entry, position)
    where w.raw_revision is not null and case
      when w.left_on is not null then w.owner_id = w.actor_id
        and entry->>'authorId' = w.actor_id and entry->>'savedOn' <= w.left_on
      when w.incoming then w.node->>'status' is distinct from 'done'
        and w.owner_id = w.actor_id and entry->>'authorId' = w.actor_id
      else true end
  ), scoped as (
    select w.node, case
      when w.left_on is not null then nullif((select count(*) from visible), 0)
      when w.incoming and w.node->>'status' = 'done' then null
      else w.raw_revision end as revision
    from work w
  ), matching as (
    select v.entry, v.position
    from visible v cross join scoped s
    where s.revision = p_revision
      and length(v.entry->>'id') between 1 and 200 and length(v.entry->>'details') <= 20000
      and case when jsonb_typeof(v.entry->'attachmentIds') = 'array'
        then jsonb_array_length(v.entry->'attachmentIds') <= 5 else false end
  ), anchor as (
    select max(v.position) as position from matching v where p_after is null or v.entry->>'id' = p_after
  ), page as (
    select v.entry, v.position
    from matching v cross join anchor a
    where v.position < a.position and p_file is null
    order by v.position desc limit 9
  ), history_files as (
    select f
    from scoped w cross join lateral jsonb_array_elements(
      case when jsonb_typeof(w.node#>'{taskWork,files}') = 'array'
        then w.node#>'{taskWork,files}' else '[]'::jsonb end
    ) f
    where w.revision = p_revision
  )
  select jsonb_build_object(
    'ownerId', b.owner_id,
    'is_test', b.is_test,
    'authority', jsonb_build_object(
      'people', coalesce(b.people, '[]'::jsonb),
      'roles', coalesce(b.roles, '[]'::jsonb),
      'permissions', b.state#>'{org,settings,permissions}'
    ),
    'revision', (select s.revision from scoped s),
    'anchorFound', p_after is null or exists (select 1 from anchor where position is not null),
    'entries', coalesce((
      select jsonb_agg(jsonb_build_object(
        'id', p.entry->'id', 'authorId', p.entry->'authorId', 'details', p.entry->'details',
        'savedOn', p.entry->'savedOn', 'ownerVersion', p.entry->'ownerVersion', 'attachmentIds', p.entry->'attachmentIds',
        'files', coalesce((
        select jsonb_agg(jsonb_strip_nulls(jsonb_build_object(
          'id', f.f->'id', 'name', f.f->'name', 'size', f.f->'size', 'blobKey', f.f->'blobKey', 'storage', f.f->'storage'
        ))) from history_files f where p.entry->'attachmentIds' ? (f.f->>'id')
      ), '[]'::jsonb)) order by p.position desc)
      from page p
    ), '[]'::jsonb),
    'file', (
      select jsonb_strip_nulls(jsonb_build_object(
        'id', f.f->'id', 'name', f.f->'name', 'size', f.f->'size',
        'blobKey', f.f->'blobKey', 'storage', f.f->'storage', 'dataUrl', f.f->'dataUrl'
      ))
      from history_files f
      where f.f->>'id' = p_file and coalesce(length(f.f->>'dataUrl'), 0) <= 2796304
        and exists (select 1 from matching v where v.entry->>'id' = p_submission and v.entry->'attachmentIds' ? p_file
          and v.position < (select max(position) from matching))
      limit 1
    )
  ) from scope_rows b;
$$;

create or replace function public.reserve_task_attachment(p_club uuid, p_from bigint, p_id uuid, p_node text,
  p_actor uuid, p_person text, p_owner text, p_owner_version integer, p_name text, p_size integer, p_sha text)
returns text language plpgsql security definer set search_path = '' as $$
declare
  v_state jsonb;
  v_node jsonb;
  v_file public.task_attachments%rowtype;
begin
  select c.state, public.club_storage_task(c.id,c.version,c.state,c.storage_mode='normalized',p_node)
  into v_state,v_node from public.clubs c where c.id = p_club and c.version = p_from for update;
  if not found then return 'busy'; end if;
  perform 1 from public.club_members m
   where m.club_id = p_club and m.user_id = p_actor and m.person_id = p_person for update;
  if not found then return 'busy'; end if;
  if not exists (
    select 1 from jsonb_array_elements(v_state -> 'people') person
    where person ->> 'id' = p_person and coalesce(person ->> 'leftOn', '') = ''
      and coalesce(person ->> 'incomingFor', '') = ''
  ) or not exists (
    select 1 where v_node ->> 'ownerId' = p_owner
      and coalesce(v_node ->> 'ownerVersion', '0') = p_owner_version::text
      and v_node ->> 'status' <> 'unclaimed'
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

create or replace function public.save_club_with_task_files(p_club uuid, p_from bigint, p_state jsonb, p_name text,
  p_actor uuid, p_person text, p_actions text[], p_files uuid[])
returns bigint language plpgsql security definer set search_path = '' as $$
declare
  v_old jsonb;
  v_node jsonb;
  v_normalized boolean;
  v_file public.task_attachments%rowtype;
  v_id uuid;
  v_version bigint;
begin
  if cardinality(p_files) is null or cardinality(p_files) not between 1 and 60 then return null; end if;
  select c.state, c.storage_mode='normalized' into v_old,v_normalized from public.clubs c where c.id = p_club and c.version = p_from for update;
  if not found then return null; end if;
  perform 1 from public.club_members m
   where m.club_id = p_club and m.user_id = p_actor and m.person_id = p_person for update;
  if not found then return null; end if;

  foreach v_id in array p_files loop
    select * into v_file from public.task_attachments a where a.club_id = p_club and a.id = v_id for update;
    if not found or v_file.status <> 'ready' or v_file.expires_at <= now()
      or v_file.actor_user_id <> p_actor or v_file.person_id <> p_person
    then return null; end if;
    v_node := public.club_storage_task(p_club,p_from,v_old,v_normalized,v_file.node_id);
    if not exists (
      select 1 from jsonb_array_elements(v_old -> 'people') person
       where person ->> 'id' = p_person and coalesce(person ->> 'leftOn', '') = '' and coalesce(person ->> 'incomingFor', '') = ''
    ) or (p_person <> v_file.owner_id and not exists (
      select 1 from jsonb_array_elements(v_old -> 'roles') role
       where role ->> 'holderId' = p_person and role ->> 'fn' = 'president'
    )) or not exists (
      select 1 where v_node ->> 'ownerId' = v_file.owner_id
         and coalesce(v_node ->> 'ownerVersion', '0') = v_file.owner_version::text
         and v_node ->> 'status' <> 'unclaimed'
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

create or replace function public.assignment_mail_recipient(p_club uuid, p_intent text, p_lease uuid)
returns jsonb language sql stable security definer set search_path = '' as $$
  select jsonb_build_object('address', u.email, 'taskId', task.node ->> 'id', 'eventId', task.node ->> 'eventId')
  from public.notification_outbox o join public.clubs c on c.id = o.club_id
  join public.club_members m on m.club_id = o.club_id and m.person_id = o.recipient_id
  join auth.users u on u.id = m.user_id and u.email_confirmed_at is not null and nullif(u.email, '') is not null
  cross join lateral (select public.club_storage_task(c.id,c.version,c.state,c.storage_mode='normalized',o.payload ->> 'nodeId') as node) task
  where o.club_id = p_club and o.kind = 'task_assigned' and o.intent_key = p_intent
    and o.status = 'processing' and o.lease_token = p_lease and o.lease_until > now() and not c.is_test
    and (c.storage_mode = 'legacy' or public.club_assembled_state(c.id,c.version,c.state,true) is not null)
    and task.node ->> 'id' = o.payload ->> 'nodeId' and task.node ->> 'ownerId' = o.recipient_id
    and coalesce(task.node ->> 'ownerVersion', '0') = o.payload ->> 'ownerVersion'
    and task.node ->> 'status' is distinct from 'done'
    and exists (select 1 from jsonb_array_elements(case when jsonb_typeof(c.state -> 'people') = 'array'
      then c.state -> 'people' else '[]'::jsonb end) person(entry) where person.entry ->> 'id' = o.recipient_id
      and nullif(person.entry ->> 'leftOn', '') is null and nullif(person.entry ->> 'incomingFor', '') is null)
  limit 1;
$$;

create or replace function public.join_club(p_user uuid, p_invite uuid, p_person text)
returns table (club_id uuid, outcome text)
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_club uuid;
  v_people jsonb;
  v_constraint text;
begin
  -- Use the same club lock as writes and mode transitions before checking seat eligibility.
  select c.id, c.state -> 'people' into v_club,v_people from public.clubs c where c.invite_code = p_invite for update;
  if v_club is null then
    return query select null::uuid, 'invalid'::text;
    return;
  end if;
  if exists (select 1 from public.club_members m where m.club_id = v_club and m.user_id = p_user) then
    return query select v_club, 'already_member'::text;
    return;
  end if;
  if exists (select 1 from public.club_members m where m.user_id = p_user) then
    return query select v_club, 'already_in_other_club'::text;
    return;
  end if;
  if not exists (
    select 1 from jsonb_array_elements(case when jsonb_typeof(v_people) = 'array' then v_people else '[]'::jsonb end) p(person)
    where p.person ->> 'id' = p_person and coalesce(p.person ->> 'leftOn','') = ''
      and coalesce(p.person ->> 'incomingFor','') = ''
  ) then
    return query select v_club, 'invalid'::text;
    return;
  end if;
  begin
    insert into public.club_members (club_id, user_id, person_id) values (v_club, p_user, p_person);
  exception when unique_violation then
    -- A concurrent request may have committed first: tell the three unique rules apart.
    get stacked diagnostics v_constraint = constraint_name;
    if v_constraint = 'club_members_one_club_per_account' then
      return query select v_club, 'already_in_other_club'::text;
    elsif v_constraint = 'club_members_pkey' then
      return query select v_club, 'already_member'::text;
    else
      return query select v_club, 'seat_taken'::text;
    end if;
    return;
  end;
  insert into public.audit_events (club_id, actor_user_id, person_id, kind)
  values (v_club, p_user, left(p_person, 100), 'member_joined');
  return query select v_club, 'joined'::text;
end;
$$;

revoke all on function public.club_storage_task(uuid,bigint,jsonb,boolean,text), public.club_workspace_record(public.clubs),
  public.club_workspace_for_member(uuid), public.club_workspace_by_id(uuid), public.club_workspace_by_invite(uuid)
  from public, anon, authenticated;
grant execute on function public.club_workspace_for_member(uuid), public.club_workspace_by_id(uuid), public.club_workspace_by_invite(uuid)
  to service_role;
notify pgrst, 'reload schema';
