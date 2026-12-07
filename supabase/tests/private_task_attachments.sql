-- Run against a fresh isolated PostgreSQL database after repository migrations.
begin;
do $$
declare
  v_club uuid := 'af123400-0000-4000-8000-000000000001';
  v_user uuid := 'af123400-0000-4000-8000-000000000002';
  v_other uuid := 'af123400-0000-4000-8000-000000000003';
  v_file uuid := 'af123400-0000-4000-8000-000000000004';
  v_expiring uuid := 'af123400-0000-4000-8000-000000000005';
  v_sha text := repeat('a', 64);
  v_old jsonb := '{"today":"2026-12-07","org":{"name":"Fictional club"},"people":[{"id":"owner"},{"id":"teammate"}],"roles":[],"nodes":[{"id":"task","ownerId":"owner","ownerVersion":2,"status":"accepted"}]}';
  v_next jsonb;
  v_version bigint;
begin
  insert into auth.users (id) values (v_user), (v_other);
  insert into public.clubs(id, name, invite_code, state, created_by) values (v_club, 'Fictional club', 'af123400-0000-4000-8000-000000000006', v_old, v_user);
  insert into public.club_members(club_id, user_id, person_id) values (v_club, v_user, 'owner'), (v_club, v_other, 'teammate');

  if has_table_privilege('authenticated', 'public.task_attachments', 'select') then raise exception 'metadata visible'; end if;
  if has_function_privilege('anon', 'public.ready_task_attachment(uuid,uuid,text)', 'execute') then raise exception 'staging exposed'; end if;
  if (select public from storage.buckets where id = 'club-task-attachments') then raise exception 'bucket is public'; end if;
  if public.reserve_task_attachment(v_club, 1, v_file, 'task', v_other, 'teammate', 'owner', 2, 'evidence.txt', 7, v_sha) <> 'invalid'
    or public.reserve_task_attachment(v_club, 1, v_file, 'task', v_user, 'owner', 'owner', 1, 'evidence.txt', 7, v_sha) <> 'invalid'
    or public.reserve_task_attachment(v_club, 1, v_file, 'task', v_user, 'owner', 'owner', 2, 'evidence.txt', 7, v_sha) <> 'reserved'
    or public.reserve_task_attachment(v_club, 1, v_file, 'task', v_user, 'owner', 'owner', 2, 'evidence.txt', 7, v_sha) <> 'existing'
    or public.reserve_task_attachment(v_club, 1, v_file, 'task', v_user, 'owner', 'owner', 2, 'renamed.txt', 7, v_sha) <> 'invalid'
  then raise exception 'unexpected reservation outcome'; end if;

  v_next := jsonb_set(v_old, '{nodes,0,taskWork}', jsonb_build_object(
    'files', jsonb_build_array(jsonb_build_object('id', v_file::text, 'name', 'evidence.txt', 'size', 7, 'storage', 'club')),
    'submissions', jsonb_build_array(jsonb_build_object('authorId', 'owner', 'attachmentIds', jsonb_build_array(v_file::text)))
  ));
  if public.save_club_with_task_files(v_club, 1, v_next, 'Fictional club', v_user, 'owner', array['saveTaskWork'], array[v_file]) is not null
  then raise exception 'unready file included'; end if;
  if not public.ready_task_attachment(v_club, v_file, v_sha) then raise exception 'could not mark ready'; end if;
  if public.save_club_with_task_files(v_club, 1, v_old, 'Fictional club', v_user, 'owner', array['saveTaskWork'], array[v_file]) is not null
    or public.save_club_with_task_files(v_club, 0, v_next, 'Fictional club', v_user, 'owner', array['saveTaskWork'], array[v_file]) is not null
    or public.save_club_with_task_files(v_club, 1, v_next, 'Fictional club', v_other, 'teammate', array['saveTaskWork'], array[v_file]) is not null
  then raise exception 'scope or version mismatch accepted'; end if;

  v_version := public.save_club_with_task_files(v_club, 1, v_next, 'Fictional club', v_user, 'owner', array['saveTaskWork'], array[v_file]);
  if v_version is distinct from 2 or (select status from public.task_attachments where id = v_file) <> 'attached'
    or (select count(*) from public.audit_events where club_id = v_club and kind = 'actions_saved') <> 1
  then raise exception 'submission failed to commit together with the ready file'; end if;
  if public.reserve_task_attachment(v_club, 2, v_expiring, 'task', v_user, 'owner', 'owner', 2, 'abandoned.txt', 7, v_sha) <> 'reserved'
  then raise exception 'second task upload was not reserved'; end if;
  update public.task_attachments set expires_at = now() - interval '1 hour' where id = v_expiring or id = v_file;
  if (select array_agg(id) from public.claim_expired_task_attachments()) is distinct from array[v_expiring]
    or exists (select 1 from public.claim_expired_task_attachments())
    or (select status from public.task_attachments where id = v_file) <> 'attached'
  then raise exception 'expired lease claimed the wrong files'; end if;
end;
$$;
rollback;
