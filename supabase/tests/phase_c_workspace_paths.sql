-- The same production entry points work before, during and after a club's storage cutover.
begin;

do $$
declare
  lead constant uuid := '45df8505-6542-414b-ad85-7752dc00111e';
  owner_account constant uuid := '14c1c697-ba0f-4ebc-88ca-804236001ca4';
  outside_account constant uuid := '6f07ab16-d5c8-494f-9a9e-73dadbe79129';
  invite constant uuid := 'a5263ac0-5167-420a-b066-80a83a7cb68a';
  file_id constant uuid := '009447a1-0712-4a71-b623-12d408d2326d';
  import_id constant uuid := 'ba03a83c-9ad2-46e0-bca3-38384b1e329c';
  digest constant text := repeat('a',64);
  club uuid;
  expected jsonb := '{"today":"2026-12-07","org":{"name":"Sample club","settings":{"permissions":{}}},
    "people":[{"id":"lead","roleId":"r-lead","careerGoal":"Private fixture"},{"id":"owner","roleId":"r-owner"},
      {"id":"former","leftOn":"2026-12-06"},{"id":"incoming","incomingFor":"r-owner"}],
    "roles":[{"id":"r-lead","holderId":"lead","fn":"president"},{"id":"r-owner","holderId":"owner","fn":"programs"}],
    "events":[{"id":"event","date":"2027-01-10"}], "notifications":[],
    "nodes":[{"id":"task","eventId":"event","ownerId":"owner","status":"accepted","dependsOn":[],
      "taskWork":{"version":2,"revision":2,"drafts":[],"files":[],"submissions":[
        {"id":"old","authorId":"owner","details":"Earlier submission","savedOn":"2026-12-05","ownerVersion":0,"attachmentIds":[]},
        {"id":"latest","authorId":"owner","details":"Latest submission","savedOn":"2026-12-06","ownerVersion":0,"attachmentIds":[]}]}}]}'::jsonb;
  history jsonb;
  before_backup jsonb;
  mail record;
  version bigint := 1;
  task_payload jsonb;
  audit_count bigint;
begin
  insert into auth.users(id,email,email_confirmed_at) values (lead,'lead@example.test',now()),
    (owner_account,'owner@example.test',now()),(outside_account,'outsider@example.test',now());
  select club_id into club from public.create_club(lead,'Sample club',invite,'lead',expected);
  insert into public.club_members(club_id,user_id,person_id) values(club,owner_account,'owner');
  if public.club_workspace_by_invite(invite) -> 'state' is distinct from expected
    or public.club_workspace_for_member(outside_account) is distinct from '[]'::jsonb
  then raise exception 'legacy reads or tenancy differ'; end if;
  if not public.prepare_club_phase_c(club,version) or not public.activate_club_phase_c(club,version)
  then raise exception 'fixture could not activate normalized storage'; end if;
  if (select state ? 'nodes' or state #> '{people,0}' ? 'careerGoal' from public.clubs where id=club)
    or public.club_workspace_by_id(club) -> 'state' is distinct from expected
    or public.club_workspace_for_member(owner_account) #> '{0,club,state}' is distinct from expected
    or public.club_workspace_by_invite(invite) -> 'state' is distinct from expected
  then raise exception 'normalized workspace was not assembled exactly'; end if;
  if (select outcome from public.join_club(outside_account,invite,'former')) <> 'invalid'
    or (select outcome from public.join_club(outside_account,invite,'incoming')) <> 'invalid'
    or (select outcome from public.join_club(outside_account,invite,'missing')) <> 'invalid'
    or exists(select 1 from public.club_members where club_id=club and user_id=outside_account)
  then raise exception 'normalized invite accepted an ineligible seat'; end if;

  select payload into task_payload from public.club_tasks where club_id=club and id='task';
  select count(*) into audit_count from public.audit_events where club_id=club;
  update public.club_tasks set payload=payload || '{"title":"Damaged fixture"}'::jsonb where club_id=club and id='task';
  begin
    perform public.club_workspace_by_id(club);
    raise exception 'a damaged normalized club could still be read';
  exception when sqlstate 'PC002' then null;
  end;
  begin
    perform public.save_club(club,version,expected,'Sample club',lead,'lead',array['sendTaskEmail']);
    raise exception 'a damaged normalized club could overwrite its authority';
  exception when sqlstate 'PC002' then null;
  end;
  if (select c.version from public.clubs c where c.id=club) is distinct from version
    or (select count(*) from public.audit_events where club_id=club) is distinct from audit_count
    or exists(select 1 from public.notification_outbox where club_id=club)
    or public.rollback_club_phase_c(club,version)
  then raise exception 'damaged storage changed the version, audit trail, outbox or rollback'; end if;
  update public.club_tasks set payload=task_payload where club_id=club and id='task';
  if public.club_workspace_by_id(club) -> 'state' is distinct from expected
  then raise exception 'restoring the side row did not recover the club'; end if;

  history := public.club_task_submission_history(owner_account,club,'task',2);
  if history #>> '{entries,0,id}' is distinct from 'old'
    or public.club_task_submission_history(outside_account,club,'task',2) is not null
  then raise exception 'normalized submission history failed member scoping'; end if;

  if public.reserve_task_attachment(club,version,file_id,'task',owner_account,'owner','owner',0,'fixture.txt',5,digest) <> 'reserved'
    or not public.ready_task_attachment(club,file_id,digest)
  then raise exception 'norm storage task attachment could not be staged'; end if;
  expected := jsonb_set(expected,'{nodes,0,taskWork,files}',jsonb_build_array(jsonb_build_object('id',file_id,'name','fixture.txt','size',5,'storage','club')));
  expected := jsonb_set(expected,'{nodes,0,taskWork,submissions,1,attachmentIds}',jsonb_build_array(file_id));
  version := public.save_club_with_task_files(club,version,expected,'Sample club',owner_account,'owner',array['saveTaskWork'],array[file_id]);
  if version is distinct from 2::bigint or (select status from public.task_attachments where club_id=club and id=file_id) <> 'attached'
    or public.club_workspace_by_id(club) -> 'state' is distinct from expected
  then raise exception 'norm storage task attachment did not commit atomically'; end if;

  expected := jsonb_set(expected,'{taskEmails}','[{"id":"send","nodeId":"task","fromId":"lead","toId":"owner","deliveryRequested":true,"ownerVersion":0}]');
  version := public.save_club(club,version,expected,'Sample club',lead,'lead',array['sendTaskEmail']);
  select * into strict mail from public.claim_assignment_mail(1);
  if version is distinct from 3::bigint or mail.club_id is distinct from club
    or public.assignment_mail_recipient(club,mail.intent_key,mail.lease_token) ->> 'address' is distinct from 'owner@example.test'
  then raise exception 'norm storage assignment recipient validation failed'; end if;
  select payload into task_payload from public.club_tasks where club_id=club and id='task';
  update public.club_tasks set payload=payload || '{"title":"Damaged delivery fixture"}'::jsonb where club_id=club and id='task';
  begin
    perform public.assignment_mail_recipient(club,mail.intent_key,mail.lease_token);
    raise exception 'a damaged normalized club was treated as an unavailable recipient';
  exception when sqlstate 'PC002' then null;
  end;
  update public.club_tasks set payload=task_payload where club_id=club and id='task';
  if public.assignment_mail_recipient(club,mail.intent_key,mail.lease_token) ->> 'address' is distinct from 'owner@example.test'
  then raise exception 'the same mail lease did not recover after storage repair'; end if;

  if public.reserve_playbook_import(club,import_id,'lead','fictional.txt','text/plain',digest,lead,version) <> 'ok'
  then raise exception 'norm storage Playbook intake failed'; end if;
  update public.playbook_imports set status='review', archive_ready=true where club_id=club and id=import_id;
  expected := expected || '{"playbook":{"publishedFixture":true}}'::jsonb;
  if not public.commit_playbook_import(club,import_id,1,'published','{}',version,expected,'Sample club',lead,'lead')
  then raise exception 'norm storage Playbook publication failed'; end if;
  if public.club_workspace_by_id(club) -> 'state' is distinct from expected
  then raise exception 'norm storage did not reconstruct the published Playbook'; end if;

  version := 4;
  update public.clubs set is_test=true where id=club;
  before_backup := expected;
  expected := jsonb_set(expected,'{today}','"2026-12-08"');
  version := public.save_club_test_change(club,version,expected,'Sample club',lead,'lead','clock','2026-12-08');
  if version is distinct from 5::bigint or (select state from public.club_backups where club_id=club and reason='test_clock') is distinct from before_backup
    or public.club_workspace_by_id(club) -> 'state' is distinct from expected
  then raise exception 'test tool backup omitted assembled data'; end if;
  if not public.rollback_club_phase_c(club,version) then raise exception 'normalized club could not roll back'; end if;
  if (select state from public.clubs where id=club) is distinct from expected
  then raise exception 'rollback did not restore the latest fully assembled record'; end if;

  if has_function_privilege('authenticated','public.club_workspace_by_id(uuid)','execute')
    or has_function_privilege('anon','public.club_workspace_for_member(uuid)','execute')
    or has_function_privilege('authenticated','public.club_storage_task(uuid,bigint,jsonb,boolean,text)','execute')
  then raise exception 'browser role can read internal club storage'; end if;
end;
$$;

rollback;
