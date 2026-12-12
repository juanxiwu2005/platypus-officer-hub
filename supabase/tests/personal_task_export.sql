-- Run on an isolated PostgreSQL database after all migrations.
begin;
do $$
declare
  active_account constant uuid := '9503b7fa-3e20-415b-82c3-000000000001';
  incoming_account constant uuid := '9503b7fa-3e20-415b-82c3-000000000002';
  former_account constant uuid := '9503b7fa-3e20-415b-82c3-000000000003';
  outsider_account constant uuid := '9503b7fa-3e20-415b-82c3-000000000004';
  club uuid;
  other_club uuid;
  fixture jsonb := '{
    "org":{"settings":{"permissions":{}}},
    "people":[{"id":"active","roleId":"pres"},{"id":"incoming","incomingFor":"ops"},{"id":"former","leftOn":"2026-12-04"}],
    "roles":[{"id":"pres","holderId":"active","fn":"president"}],
    "nodes":[{
      "id":"open","title":"Fictional open task","status":"accepted","ownerId":"active","dependsOn":[],
      "taskWork":{"version":2,"revision":48,"drafts":[
        {"authorId":"active","savedOn":"2026-12-03","details":"Active draft","attachmentIds":[]},
        {"authorId":"incoming","savedOn":"2026-12-05","details":"Incoming draft","attachmentIds":[]}
      ],"submissions":[
        {"id":"former-old","authorId":"former","savedOn":"2026-12-03","details":"Former result","ownerVersion":0,"attachmentIds":["old-bytes"]},
        {"id":"former-new","authorId":"former","savedOn":"2026-12-05","details":"Later result","ownerVersion":0,"attachmentIds":["blocked-bytes"]},
        {"id":"incoming-old","authorId":"incoming","savedOn":"2026-12-03","details":"Incoming result","ownerVersion":0,"attachmentIds":[]}
      ],"files":[
        {"id":"old-bytes","name":"former.txt","size":1,"dataUrl":"data:application/octet-stream;base64,YQ=="},
        {"id":"blocked-bytes","name":"later.txt","size":1,"dataUrl":"data:application/octet-stream;base64,Yg=="}
      ]}
    }],"events":[],"funding":[],"notifications":[]
  }';
  result jsonb;
  legacy jsonb;
  saved_payload jsonb;
  written_version bigint;
  rpc constant text := 'public.club_personal_task_export(uuid,uuid,bigint,bigint,bigint,text,text,boolean)';
begin
  fixture := jsonb_set(fixture, '{nodes,0,taskWork,submissions}',
    (fixture #> '{nodes,0,taskWork,submissions}') || (select jsonb_agg(jsonb_build_object(
      'id', 'active-' || n, 'authorId', 'active', 'savedOn', '2026-12-06', 'details', 'Fictional result', 'ownerVersion', 0,
      'attachmentIds', '[]'::jsonb) order by n) from generate_series(1, 30) n));
  fixture := jsonb_set(fixture, '{nodes}', (fixture->'nodes') ||
    ((fixture#>'{nodes,0}') || '{"id":"closed","status":"done"}'::jsonb));
  insert into auth.users(id) values (active_account), (incoming_account), (former_account), (outsider_account);
  select club_id into club from public.create_club(active_account, 'Fictional Export Club',
    '9503b7fa-3e20-415b-82c3-000000000010', 'active', fixture);
  select club_id into other_club from public.create_club(outsider_account, 'Fictional Neighbour',
    '9503b7fa-3e20-415b-82c3-000000000011', 'active', fixture);
  insert into public.club_members(club_id,user_id,person_id)
    values (club,incoming_account,'incoming'), (club,former_account,'former');
  legacy := public.club_personal_task_export(active_account, club, 1);
  if jsonb_array_length(legacy->'entries') is distinct from 25 or legacy#>>'{entries,0,kind}' is distinct from 'draft'
    or legacy#>>'{entries,1,record,id}' is distinct from 'active-1'
    or legacy#>>'{entries,23,cursor}' is distinct from '1.26'
    or jsonb_path_exists(legacy, '$.entries[*].record ? (@.authorId != "active")')
  then raise exception 'initial export page leaked, skipped or duplicated a record'; end if;
  if public.club_personal_task_export(active_account, club, 1, 1, 26)#>>'{entries,0,record,id}' is distinct from 'active-24'
    or public.club_personal_task_export(active_account, club, 1, 1, 33)#>>'{entries,0,cursor}' is distinct from '2.0'
  then raise exception 'the export cursor failed within or across task boundaries'; end if;
  result := public.club_personal_task_export(incoming_account, club, 1);
  if jsonb_array_length(result->'entries') is distinct from 2 or result#>>'{entries,1,record,id}' is distinct from 'incoming-old'
    or jsonb_path_exists(result, '$.entries[*] ? (@.nodeId == "closed")')
  then raise exception 'incoming export must omit completed tasks and peers'; end if;
  result := public.club_personal_task_export(former_account, club, 1);
  if jsonb_array_length(result->'entries') is distinct from 2 or result#>>'{entries,0,title}' is distinct from 'Past task'
    or result#>>'{entries,0,record,id}' is distinct from 'former-old' or result#>>'{entries,0,workRevision}' is distinct from '1'
    or result#>>'{entries,0,files,0,inline}' is distinct from 'true'
    or jsonb_path_exists(result, '$.entries[*].files[*].dataUrl')
  then raise exception 'former export leaked a title, later record or inline bytes'; end if;
  if public.club_personal_task_export(former_account, club, 1, p_node=>'open', p_file=>'old-bytes')#>>'{file,name}' is distinct from 'former.txt'
    or public.club_personal_task_export(former_account, club, 1, p_node=>'open', p_file=>'blocked-bytes')->'file' is distinct from 'null'::jsonb
    or public.club_personal_task_export(active_account, club, 1, p_node=>'open', p_file=>'old-bytes')->'file' is distinct from 'null'::jsonb
    or public.club_personal_task_export(active_account, other_club, 1) is not null
    or public.club_personal_task_export(active_account, club, 2)->'entries' is distinct from '[]'::jsonb
    or public.club_personal_task_export(active_account, club, 1, p_verify=>true)->'entries' is distinct from '[]'::jsonb
  then raise exception 'file, tenancy, stale version or verification guard failed'; end if;

  if not public.prepare_club_phase_c(club, 1) or not public.activate_club_phase_c(club, 1)
  then raise exception 'valid export fixture did not normalize'; end if;
  if public.club_personal_task_export(active_account, club, 1) is distinct from legacy
    or public.club_personal_task_export(former_account, club, 1) is distinct from result
    or public.club_personal_task_export(former_account, club, 1, p_node=>'open', p_file=>'old-bytes')#>>'{file,name}' is distinct from 'former.txt'
  then raise exception 'normalized export differs from the legacy scope or content'; end if;

  -- Normalized writes may preserve unresolved historical references. They do not invalidate owned task work.
  fixture := jsonb_set(fixture, '{notifications}', '[{"id":"historical-notice","recipientId":"former","nodeId":"removed-task"}]');
  written_version := public.save_club(club, 1, fixture, 'Fictional Export Club', active_account, 'active', array['saveClubProfile']);
  if written_version is distinct from 2::bigint
    or public.club_phase_c_status(club)->'holdReasons' is distinct from '["unresolved_notification_task"]'::jsonb
  then raise exception 'fixture did not preserve an unresolved historical relationship'; end if;
  if public.club_personal_task_export(active_account, club, 2)->'entries' is distinct from legacy->'entries'
    or public.club_personal_task_export(active_account, club, 2, p_verify=>true)->'readable' is distinct from 'true'::jsonb
  then raise exception 'a harmless historical reference blocked a normalized export'; end if;

  select payload into saved_payload from public.club_tasks where club_id=club and id='open';
  update public.club_tasks set payload = jsonb_set(payload, '{title}', '"Corrupted synthetic title"') where club_id=club and id='open';
  if public.club_personal_task_export(active_account, club, 2)->'readable' is distinct from 'true'::jsonb
    or public.club_personal_task_export(active_account, club, 2, p_verify=>true)->'readable' is distinct from 'false'::jsonb
  then raise exception 'final verification accepted same-version sidecar corruption'; end if;
  update public.club_tasks set payload = saved_payload where club_id=club and id='open';
  update public.club_phase_c_authority set source_version=1 where club_id=club;
  if public.club_personal_task_export(active_account, club, 2)->'readable' is distinct from 'false'::jsonb
    or public.club_personal_task_export(active_account, club, 2)->'entries' is distinct from '[]'::jsonb
  then raise exception 'export page accepted stale normalized authority'; end if;
  update public.club_phase_c_authority set source_version=2 where club_id=club;

  delete from public.club_members where club_id=club and user_id=former_account;
  if public.club_personal_task_export(former_account, club, 1) is not null
    or has_function_privilege('anon', rpc, 'execute') or has_function_privilege('authenticated', rpc, 'execute')
    or not has_function_privilege('service_role', rpc, 'execute')
  then raise exception 'export revocation or server-only privileges failed'; end if;
end;
$$;
rollback;
