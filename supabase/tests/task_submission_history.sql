-- Run in an isolated database with all repository migrations applied.
begin;

do $$
declare
  active_account constant uuid := '87294c80-f362-48ab-a2f1-000000000001';
  incoming_account constant uuid := '87294c80-f362-48ab-a2f1-000000000002';
  former_account constant uuid := '87294c80-f362-48ab-a2f1-000000000003';
  other_account constant uuid := '87294c80-f362-48ab-a2f1-000000000004';
  club uuid;
  other_club uuid;
  fixture jsonb := '{
    "people": [{"id":"active"},{"id":"incoming","incomingFor":"programs"},{"id":"former","leftOn":"2026-12-04"}],
    "roles": [],
    "nodes": [{"id":"open","status":"accepted","taskWork":{
      "version":2,"revision":20,"drafts":[],
      "submissions":[
        {"id":"former-old","authorId":"former","savedOn":"2026-12-01","details":"Fictional old result","ownerVersion":0,"attachmentIds":["proof"]},
        {"id":"incoming-old","authorId":"incoming","savedOn":"2026-12-02","details":"Fictional earlier result","ownerVersion":0,"attachmentIds":[]},
        {"id":"departure-day","authorId":"former","savedOn":"2026-12-04","details":"Fictional departure result","ownerVersion":0,"attachmentIds":[]},
        {"id":"former-after","authorId":"former","savedOn":"2026-12-05","details":"Fictional later result","ownerVersion":0,"attachmentIds":["later"]},
        {"id":"incoming-latest","authorId":"incoming","savedOn":"2026-12-06","details":"Fictional incoming result","ownerVersion":0,"attachmentIds":[]},
        {"id":"active-latest","authorId":"active","savedOn":"2026-12-07","details":"Fictional club result","ownerVersion":0,"attachmentIds":[]}
      ],
      "files":[
        {"id":"proof","name":"original.txt","size":1,"dataUrl":"data:application/octet-stream;base64,YQ=="},
        {"id":"later","name":"later.txt","size":1,"dataUrl":"data:application/octet-stream;base64,Yg=="}
      ]
    }}]
  }';
  result jsonb;
  rpc constant text := 'public.club_task_submission_history(uuid,uuid,text,bigint,text,text,text,text)';
begin
  fixture := jsonb_set(fixture, '{nodes}', (fixture -> 'nodes') ||
    ((fixture #> '{nodes,0}') || '{"id":"done","status":"done"}'::jsonb));
  insert into auth.users(id) values (active_account), (incoming_account), (former_account), (other_account);
  select club_id into club from public.create_club(active_account, 'Fictional History Club',
    '87294c80-f362-48ab-a2f1-000000000010', 'active', fixture);
  select club_id into other_club from public.create_club(other_account, 'Fictional Parallel Club',
    '87294c80-f362-48ab-a2f1-000000000011', 'active',
    jsonb_set(fixture, '{nodes,0,taskWork,files,0,name}', '"other-club.txt"'));
  insert into public.club_members(club_id,user_id,person_id)
    values (club,incoming_account,'incoming'), (club,former_account,'former');

  result := public.club_task_submission_history(incoming_account, club, 'open', 20);
  if result->'revision' is distinct from '20'::jsonb
    or jsonb_path_query_array(result, '$.entries[*].id') is distinct from '["incoming-old"]'::jsonb
  then raise exception 'incoming history must include only the bound member on open tasks'; end if;
  result := public.club_task_submission_history(incoming_account, club, 'done', 20);
  if result->'revision' is distinct from 'null'::jsonb or result->'entries' is distinct from '[]'::jsonb
  then raise exception 'a closed task was visible to an incoming member'; end if;
  result := public.club_task_submission_history(active_account, club, 'open', 20, 'incoming');
  if result->'entries' is distinct from '[]'::jsonb
  then raise exception 'acting as an incoming seat exposed its evidence'; end if;

  result := public.club_task_submission_history(former_account, club, 'open', 2);
  if result->'revision' is distinct from '2'::jsonb
    or jsonb_path_query_array(result, '$.entries[*].id') is distinct from '["former-old"]'::jsonb
    or jsonb_path_exists(result, '$.entries[*].files[*].dataUrl')
    or result #>> '{authority,people,0,leftOn}' is distinct from '2026-12-04'
  then raise exception 'former history must count evidence through departure and redact inline file bytes'; end if;
  if public.club_task_submission_history(former_account, club, 'open', 20)->'entries' is distinct from '[]'::jsonb
    or public.club_task_submission_history(former_account, club, 'open', 2, p_after => 'former-after')->'anchorFound' is distinct from 'false'::jsonb
    or public.club_task_submission_history(former_account, club, 'open', 2, p_submission => 'former-after', p_file => 'later')->'file' is distinct from 'null'::jsonb
    or public.club_task_submission_history(former_account, club, 'open', 2, p_submission => 'former-old', p_file => 'proof') #>> '{file,name}' is distinct from 'original.txt'
  then raise exception 'former history accepted an unscoped revision, cursor, or file'; end if;

  update public.clubs set state = jsonb_set(jsonb_set(state, '{nodes,0,taskWork,revision}', '21'),
    '{nodes,0,taskWork,submissions}', (state #> '{nodes,0,taskWork,submissions}') ||
    '{"id":"later-edit","authorId":"former","savedOn":"2026-12-08","details":"Fictional late edit","ownerVersion":0,"attachmentIds":[]}'::jsonb)
    where id = club;
  if public.club_task_submission_history(former_account, club, 'open', 2) is distinct from result
  then raise exception 'later hidden writes must preserve the former history revision and page'; end if;

  if public.club_task_submission_history(active_account, other_club, 'open', 20) is not null
    or public.club_task_submission_history(active_account, club, 'open', 21, p_submission => 'former-old', p_file => 'proof') #>> '{file,name}' is distinct from 'original.txt'
    or public.club_task_submission_history(other_account, other_club, 'open', 20, p_submission => 'former-old', p_file => 'proof') #>> '{file,name}' is distinct from 'other-club.txt'
  then raise exception 'equal task and attachment IDs crossed club boundaries'; end if;

  delete from public.club_members where club_id = club and user_id = former_account;
  if public.club_task_submission_history(former_account, club, 'open', 2) is not null
    or has_function_privilege('authenticated', rpc, 'execute')
    or has_function_privilege('anon', rpc, 'execute')
    or not has_function_privilege('service_role', rpc, 'execute')
  then raise exception 'history membership checks or RPC grants failed'; end if;
end;
$$;

rollback;
