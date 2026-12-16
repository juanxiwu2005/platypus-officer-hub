-- Explicit self-export reads a bounded page of authored work for the current bound seat.
-- Normalized clubs read only their task projection, with no whole-club reconstruction.
create or replace function public.club_personal_task_export(
  p_user uuid, p_club uuid, p_revision bigint,
  p_after_node bigint default null, p_after_record bigint default null,
  p_node text default null, p_file text default null, p_verify boolean default false
)
returns jsonb language sql stable security definer set search_path = ''
as $$
  with binding as (
    select c.id, c.version, c.state, c.is_test, c.storage_mode = 'normalized' as normalized, m.person_id as owner_id,
      case when c.storage_mode = 'legacy' then true else exists (
        select 1 from public.club_phase_b_projection b
        where b.club_id = c.id and b.enabled and b.source_version = c.version
          and b.checked_version = c.version and 'nodes' = any(b.collections)
          and not exists (select 1 from unnest(b.hold_reasons) h(reason) where not starts_with(h.reason, 'unresolved_'))
      ) and exists (
        select 1 from public.club_phase_c_authority a where a.club_id = c.id and a.source_version = c.version
      ) and case when p_verify then public.club_assembled_state(c.id, c.version, c.state, true) is not null else true end
      end as readable
    from public.club_members m join public.clubs c on c.id = m.club_id
    where m.club_id = p_club and m.user_id = p_user
  ), seat as (
    select b.*, person.actor, nullif(person.actor->>'leftOn', '') as left_on,
      nullif(person.actor->>'incomingFor', '') is not null as incoming
    from binding b cross join lateral (
      select actor from jsonb_array_elements(b.state->'people') actor where actor->>'id' = b.owner_id limit 1
    ) person
  ), permitted as (
    select * from seat where readable and version = p_revision and not p_verify
  ), nodes as (
    select t.ordinal, t.payload as node, b.owner_id, b.left_on, b.incoming
    from permitted b join public.club_tasks t on t.club_id = b.id
    where b.normalized and (p_node is null or t.id = p_node) and t.ordinal >= coalesce(p_after_node, 0)
    union all
    select n.ordinal, n.node, b.owner_id, b.left_on, b.incoming
    from permitted b cross join lateral jsonb_array_elements(
      case when not b.normalized and jsonb_typeof(b.state->'nodes') = 'array' then b.state->'nodes' else '[]'::jsonb end
    ) with ordinality n(node, ordinal)
    where not b.normalized and (p_node is null or n.node->>'id' = p_node) and n.ordinal >= coalesce(p_after_node, 0)
  ), work as (
    select n.*, n.node->'taskWork' as data
    from nodes n
    where (n.left_on is not null or not n.incoming or n.node->>'status' is distinct from 'done')
      and n.node#>'{taskWork,version}' in ('1'::jsonb, '2'::jsonb)
      and n.node#>>'{taskWork,revision}' ~ '^[0-9]{1,16}$'
      and jsonb_typeof(n.node#>'{taskWork,files}') = 'array'
  ), records as (
    select w.ordinal, s.position, w.node, w.data, w.left_on, 'submission'::text as kind, s.record
    from work w cross join lateral jsonb_array_elements(
      case when jsonb_typeof(w.data->'submissions') = 'array' then w.data->'submissions' else '[]'::jsonb end
    ) with ordinality s(record, position)
    where s.record->>'authorId' = w.owner_id and (w.left_on is null or s.record->>'savedOn' <= w.left_on)
      and length(s.record->>'id') between 1 and 200 and s.record->>'ownerVersion' ~ '^[0-9]{1,16}$'
    union all
    select w.ordinal, 0::bigint, w.node, w.data, w.left_on, 'draft', d.record
    from work w cross join lateral (
      select record from jsonb_array_elements(
        case when jsonb_typeof(w.data->'drafts') = 'array' then w.data->'drafts' else '[]'::jsonb end
      ) record where record->>'authorId' = w.owner_id limit 1
    ) d
    where w.left_on is null
  ), valid as (
    select r.* from records r where length(r.record->>'details') <= 20000
      and jsonb_typeof(r.record->'savedOn') = 'string'
      and case when jsonb_typeof(r.record->'attachmentIds') = 'array'
        then jsonb_array_length(r.record->'attachmentIds') <= 5 else false end
  ), page as (
    select v.*
    from valid v
    where p_file is null and (v.ordinal, v.position) > (coalesce(p_after_node, 0), coalesce(p_after_record, 0))
    order by v.ordinal, v.position limit 25
  )
  select jsonb_build_object(
    'ownerId', b.owner_id, 'revision', b.version, 'is_test', b.is_test, 'readable', b.readable,
    'authority', jsonb_build_object(
      'people', jsonb_build_array(jsonb_build_object('id', b.actor->'id', 'roleId', b.actor->'roleId',
        'leftOn', b.actor->'leftOn', 'incomingFor', b.actor->'incomingFor')),
      'roles', coalesce((select jsonb_agg(jsonb_build_object('id', role->'id', 'holderId', role->'holderId', 'fn', role->'fn'))
        from jsonb_array_elements(b.state->'roles') role where role->>'id' = b.actor->>'roleId'), '[]'::jsonb),
      'permissions', b.state#>'{org,settings,permissions}'
    ),
    'entries', coalesce((
      select jsonb_agg(jsonb_build_object(
        'nodeId', p.node->'id', 'title', case when p.left_on is not null then 'Past task' else p.node->>'title' end,
        'workVersion', p.data->'version', 'workRevision', case when p.left_on is null then p.data->'revision'
          else to_jsonb((select count(*) from valid owned where owned.ordinal = p.ordinal)) end,
        'cursor', p.ordinal::text || '.' || p.position::text, 'kind', p.kind,
        'record', jsonb_build_object('authorId', p.record->'authorId', 'details', p.record->'details',
          'savedOn', p.record->'savedOn', 'attachmentIds', p.record->'attachmentIds')
          || case when p.kind = 'submission' then jsonb_build_object('id', p.record->'id', 'ownerVersion', p.record->'ownerVersion')
            else '{}'::jsonb end,
        'files', coalesce((
          select jsonb_agg(jsonb_strip_nulls(jsonb_build_object(
            'id', f->'id', 'name', f->'name', 'size', f->'size', 'blobKey', f->'blobKey', 'storage', f->'storage',
            'inline', case when jsonb_typeof(f->'dataUrl') = 'string' then true end
          ))) from jsonb_array_elements(p.data->'files') f where p.record->'attachmentIds' ? (f->>'id')
        ), '[]'::jsonb)
      ) order by p.ordinal, p.position) from page p
    ), '[]'::jsonb),
    'file', (
      select jsonb_build_object('id', f->'id', 'name', f->'name', 'size', f->'size', 'dataUrl', f->'dataUrl')
      from work w cross join lateral jsonb_array_elements(w.data->'files') f
      where p_node is not null and f->>'id' = p_file
        and length(f->>'dataUrl') between 1 and 2796304
        and exists (select 1 from valid v where v.ordinal = w.ordinal and v.record->'attachmentIds' ? p_file)
      limit 1
    )
  ) from seat b;
$$;

revoke all on function public.club_personal_task_export(uuid, uuid, bigint, bigint, bigint, text, text, boolean) from public, anon, authenticated;
grant execute on function public.club_personal_task_export(uuid, uuid, bigint, bigint, bigint, text, text, boolean) to service_role;
notify pgrst, 'reload schema';
