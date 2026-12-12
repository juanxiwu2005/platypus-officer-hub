-- Read an authorized member's history from the current club row without moving every submission
-- and its inline attachment bytes from PostgreSQL into the function. Clients never call this RPC.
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
    select m.person_id as owner_id, coalesce(p_actor, m.person_id) as actor_id, c.is_test, c.state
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
      (select node from jsonb_array_elements(s.state->'nodes') node where node->>'id' = p_node limit 1) as node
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

revoke all on function public.club_task_submission_history(uuid, uuid, text, bigint, text, text, text, text) from public, anon, authenticated;
grant execute on function public.club_task_submission_history(uuid, uuid, text, bigint, text, text, text, text) to service_role;
notify pgrst, 'reload schema';
