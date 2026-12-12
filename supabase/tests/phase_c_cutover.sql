-- Run after repository migrations in an isolated database.
begin;

do $$
declare
  member_id constant uuid := 'bf162ca1-c000-4000-8000-000000000001';
  other_id constant uuid := 'bf162ca1-c000-4000-8000-000000000002';
  club uuid;
  other_club uuid;
  fixture jsonb := '{
    "org":{"name":"Fictional club","workflowTemplates":[
      {"id":"template","versions":[{"version":1,"steps":[]}],"draft":null}
    ]},
    "people":[{"id":"lead","calendarLink":"fictional-private","personalBufferDays":1,"interests":null}],
    "events":[{"id":"event","name":"Fictional event","workflowRun":{
      "id":"run","templateId":"template","templateVersion":1,"snapshot":{"version":1,"steps":[],"teams":[]}
    },"budgetItems":[{"id":"line","quantity":1,"pricePerUnit":2.50}],"fundingAllocation":null}],
    "nodes":[{"id":"retained","eventId":"event","ownerId":"lead","dependsOn":[]},
      {"id":"to-remove","eventId":"event","ownerId":"lead","dependsOn":["retained"]}],
    "notifications":[{"id":"legacy-notice","recipientId":"lead","nodeId":"to-remove","text":"Fictional reminder"}],
    "funding":[],
    "taskEmails":[],
    "handoffHistory":null,
    "actionReceipts":[{"id":"old"}],
    "deletedEvent":{"on":"2026-12-07","event":{"id":"archived","budgetItems":[]}},
    "extension":{"opaque":[2,1]}
  }';
  other_fixture jsonb;
  last_state jsonb;
  repaired_state jsonb;
  stored public.clubs%rowtype;
  corrupt_payload jsonb;
begin
  insert into auth.users(id) values (member_id), (other_id);
  select club_id into club from public.create_club(member_id, 'Fictional club',
    'bf162ca1-c000-4000-8000-000000000010', 'lead', fixture);
  other_fixture := jsonb_set(fixture, '{nodes,0,dependsOn}', '["historical-cross-club-id"]');
  select club_id into other_club from public.create_club(other_id, 'Fictional neighbouring club',
    'bf162ca1-c000-4000-8000-000000000011', 'lead', other_fixture);

  if public.prepare_club_phase_c(club, 2) or public.activate_club_phase_c(club, 1)
    or exists(select 1 from public.club_phase_c_authority a where a.club_id = club)
  then raise exception 'stale preparation or unprepared activation changed the default mode'; end if;

  if not public.prepare_club_phase_c(club, 1) then raise exception 'lossless preparation failed'; end if;
  if not public.prepare_club_phase_c(club, 1) then raise exception 'repeating preparation changed readiness'; end if;
  if public.club_phase_c_status(club) -> 'readyToActivate' is distinct from 'true'::jsonb
    or (select count(*) from public.club_phase_b_checks p where p.club_id = club and p.operation = 'enable') <> 1
  then raise exception 'idempotent current-version backfill repeated work or failed readiness'; end if;

  update public.club_private_profiles p set payload = p.payload || '{"personalBufferDays":9}' where p.club_id = club;
  if public.activate_club_phase_c(club, 1)
    or public.club_phase_c_status(club) -> 'holdReasons' is distinct from '["phase_a_shadow_mismatch"]'::jsonb
  then raise exception 'activation ignored a mismatched private shadow'; end if;
  if not public.prepare_club_phase_c(club, 1) then raise exception 'a retry could not repair the legacy shadow'; end if;

  if public.prepare_club_phase_c(other_club, 1) or public.activate_club_phase_c(other_club, 1)
    or (select state from public.clubs c where c.id = other_club) is distinct from other_fixture
  then raise exception 'unsafe links activated another club or replaced its original'; end if;

  if not public.activate_club_phase_c(club, 1) then raise exception 'lossless activation refused'; end if;
  if not public.activate_club_phase_c(club, 1) then raise exception 'repeating activation refused'; end if;
  select * into strict stored from public.clubs c where c.id = club;
  if stored.storage_mode <> 'normalized' or stored.version <> 1 or stored.storage_write is not null
    or stored.state is distinct from public.phase_c_base_state(fixture)
    or stored.state ?| array['events', 'nodes', 'funding', 'notifications', 'taskEmails', 'actionReceipts']
    or stored.state #> '{org,workflowTemplates}' is not null or stored.state #> '{people,0,calendarLink}' is not null
    or public.club_assembled_state(club, stored.version, stored.state, true) is distinct from fixture
    or public.club_assembled_state(club, 2, stored.state, true) is not null
    or (select count(*) from public.club_phase_c_events a where a.club_id = club and a.operation = 'activate') <> 1
  then raise exception 'activation failed to persist one compact authority at the current business version'; end if;

  begin
    update public.clubs c set state = fixture, version = 2 where c.id = club;
    raise exception 'raw SQL replaced the normalized base';
  exception when object_not_in_prerequisite_state then null;
  end;
  begin
    update public.clubs c set storage_mode = 'legacy' where c.id = club;
    raise exception 'raw SQL switched to the wrong authority';
  exception when object_not_in_prerequisite_state then null;
  end;
  begin
    perform public.write_club_document(club, 1, stored.state || '{"extension":null}', 'Fictional club');
    raise exception 'the normalized writer interpreted a compact base as a full document';
  exception when invalid_parameter_value then null;
  end;
  begin
    perform public.write_club_document(club, 1, jsonb_set(fixture, '{nodes}', (fixture -> 'nodes') || (fixture -> 'nodes')), 'Fictional club');
    raise exception 'duplicate task IDs did not receive a terminal data refusal';
  exception when invalid_parameter_value then null;
  end;
  if public.prepare_club_phase_c(club, 1) or public.backfill_club_phase_a(club, 1)
    or public.enable_club_phase_b(club, 1) or public.disable_club_phase_b(club, 1)
  then raise exception 'legacy maintenance could replace the live side rows'; end if;

  last_state := jsonb_set(jsonb_set((fixture - 'taskEmails') || '{
    "taskEmails":[{"id":"new","nodeId":"retained","toId":"lead","sentOn":"2026-12-08"}],
    "actionReceipts":[{"id":"old"},{"id":"new"}]
  }'::jsonb, '{people,0,calendarLink}', '"new-fictional-private"'), '{nodes}', (fixture -> 'nodes') - 1);
  if public.write_club_document(club, 0, fixture, 'Stale club') is not null
    or public.write_club_document(club, 1, last_state, 'Saved fiction') is distinct from 2::bigint
  then raise exception 'normalized writes no longer obey the existing compare-and-swap'; end if;
  select * into strict stored from public.clubs c where c.id = club;
  if stored.storage_mode <> 'normalized' or stored.version <> 2 or stored.storage_write is not null
    or stored.state is distinct from public.phase_c_base_state(last_state)
    or public.club_assembled_state(club, 2, stored.state, true) is distinct from last_state
    or public.club_phase_c_status(club) -> 'canRestore' is distinct from 'true'::jsonb
    or public.club_phase_c_status(club) -> 'holdReasons' is distinct from '["unresolved_notification_task"]'::jsonb
  then raise exception 'a valid normalized save lost recent history or an orphaned legacy reference'; end if;

  begin
    perform public.write_club_document(club, 2, last_state || '{"activity":[{"id":"rolled-back"}]}', 'Transaction rollback');
    raise exception using errcode = 'PC001', message = 'Rollback this fictional write';
  exception when sqlstate 'PC001' then null;
  end;
  if (select version from public.clubs c where c.id = club) <> 2
    or public.club_assembled_state(club, 2, stored.state, true) is distinct from last_state
  then raise exception 'rollback of a transaction left the side rows advanced'; end if;

  if public.rollback_club_phase_c(club, 1) then raise exception 'stale rollback restored an old shadow'; end if;
  select payload into strict corrupt_payload from public.club_tasks t where t.club_id = club and t.id = 'retained';
  update public.club_tasks t set payload = t.payload || '{"fixtureDamage":true}' where t.club_id = club and t.id = 'retained';
  if public.club_phase_c_status(club) -> 'canRestore' is distinct from 'false'::jsonb
    or public.rollback_club_phase_c(club, 2)
    or (select storage_mode from public.clubs c where c.id = club) <> 'normalized'
  then raise exception 'a checksum mismatch replaced the live authority'; end if;
  update public.club_tasks t set payload = corrupt_payload where t.club_id = club and t.id = 'retained';

  if not public.rollback_club_phase_c(club, 2) then raise exception 'latest normalized state would not roll back'; end if;
  if not public.rollback_club_phase_c(club, 2) then raise exception 'repeated rollback was refused'; end if;
  select * into strict stored from public.clubs c where c.id = club;
  if stored.version <> 2 or stored.storage_mode <> 'legacy' or stored.state is distinct from last_state
    or public.club_assembled_state(club, 2, stored.state, false) is distinct from last_state
    or exists(select 1 from public.club_phase_c_authority a where a.club_id = club)
    or (select count(*) from public.club_phase_c_events a where a.club_id = club and a.operation = 'rollback') <> 1
  then raise exception 'rollback did not restore the full latest state and record one switch'; end if;

  repaired_state := jsonb_set(last_state, '{notifications,0,nodeId}', '""');
  if public.write_club_document(club, 2, repaired_state, 'Legacy still writable') is distinct from 3::bigint
  then raise exception 'normal legacy writes did not resume after rollback'; end if;
  if not public.activate_club_phase_c(club, 3) then raise exception 'corrected legacy state could not reactivate'; end if;
  if public.club_phase_c_status(club) -> 'canRestore' is distinct from 'true'::jsonb
    or public.club_phase_c_status(club) -> 'holdReasons' is distinct from '[]'::jsonb
    or (select storage_mode from public.clubs c where c.id = other_club) <> 'legacy'
    or (select state from public.clubs c where c.id = other_club) is distinct from other_fixture
    or has_function_privilege('anon', 'public.club_assembled_state(uuid,bigint,jsonb,boolean)', 'execute')
    or has_function_privilege('authenticated', 'public.activate_club_phase_c(uuid,bigint)', 'execute')
    or has_function_privilege('service_role', 'public.write_club_document(uuid,bigint,jsonb,text)', 'execute')
    or not has_function_privilege('service_role', 'public.rollback_club_phase_c(uuid,bigint)', 'execute')
  then raise exception 'a later activation crossed club scope or changed the authorization contract'; end if;
end;
$$;

set constraints all immediate;
rollback;
