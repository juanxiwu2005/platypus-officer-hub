-- Assignment email copy names the people and the work (owner decision, 2026-12-11 America/Phoenix): club presidents asked for
-- warmer emails. The leased job now also reads the recipient's and assigner's display names, the task title, its club
-- deadline, the event name and the club name. Eligibility checks are unchanged; every added field is optional.
create or replace function public.assignment_mail_recipient(p_club uuid, p_intent text, p_lease uuid)
returns jsonb language sql stable security definer set search_path = '' as $$
  select jsonb_strip_nulls(jsonb_build_object('address', u.email, 'taskId', task.node ->> 'id', 'eventId', task.node ->> 'eventId',
    'recipientName', (select nullif(btrim(p.e ->> 'name'), '') from jsonb_array_elements(case when jsonb_typeof(ws.doc -> 'people') = 'array'
      then ws.doc -> 'people' else '[]'::jsonb end) p(e) where p.e ->> 'id' = o.recipient_id limit 1),
    'senderName', (select nullif(btrim(p.e ->> 'name'), '') from jsonb_array_elements(case when jsonb_typeof(ws.doc -> 'people') = 'array'
      then ws.doc -> 'people' else '[]'::jsonb end) p(e) where p.e ->> 'id' = o.payload ->> 'senderId'
      and o.payload ->> 'senderId' is distinct from o.recipient_id limit 1),
    'taskTitle', nullif(btrim(task.node ->> 'title'), ''),
    'deadline', nullif(coalesce(nullif(task.node ->> 'clubDeadlineOverride', ''), task.node ->> 'clubDeadline'), ''),
    'eventName', (select nullif(btrim(ev.e ->> 'name'), '') from jsonb_array_elements(case when jsonb_typeof(ws.doc -> 'events') = 'array'
      then ws.doc -> 'events' else '[]'::jsonb end) ev(e) where ev.e ->> 'id' = task.node ->> 'eventId' limit 1),
    'clubName', nullif(btrim(c.name), '')))
  from public.notification_outbox o join public.clubs c on c.id = o.club_id
  join public.club_members m on m.club_id = o.club_id and m.person_id = o.recipient_id
  join auth.users u on u.id = m.user_id and u.email_confirmed_at is not null and nullif(u.email, '') is not null
  cross join lateral (select public.club_storage_task(c.id,c.version,c.state,c.storage_mode='normalized',o.payload ->> 'nodeId') as node) task
  cross join lateral (select coalesce(public.club_assembled_state(c.id,c.version,c.state,c.storage_mode='normalized'), c.state) as doc) ws
  where o.club_id = p_club and o.kind = 'task_assigned' and o.intent_key = p_intent
    and o.status = 'processing' and o.lease_token = p_lease and o.lease_until > now() and not c.is_test
    and (c.storage_mode = 'legacy' or public.club_workspace_record(c) is not null)
    and task.node ->> 'id' = o.payload ->> 'nodeId' and task.node ->> 'ownerId' = o.recipient_id
    and coalesce(task.node ->> 'ownerVersion', '0') = o.payload ->> 'ownerVersion'
    and task.node ->> 'status' is distinct from 'done'
    and exists (select 1 from jsonb_array_elements(case when jsonb_typeof(c.state -> 'people') = 'array'
      then c.state -> 'people' else '[]'::jsonb end) person(entry) where person.entry ->> 'id' = o.recipient_id
      and nullif(person.entry ->> 'leftOn', '') is null and nullif(person.entry ->> 'incomingFor', '') is null)
  limit 1;
$$;

revoke all on function public.assignment_mail_recipient(uuid, text, uuid) from public, anon, authenticated;
grant execute on function public.assignment_mail_recipient(uuid, text, uuid) to service_role;
