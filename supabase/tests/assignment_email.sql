-- Run with the migrations in a disposable database. Everything is rolled back.
begin;

do $$
declare
  sender constant uuid := 'c633c6f5-2551-4f02-a2cf-99ad3051f2d7';
  receiver constant uuid := 'ceb79819-8a83-48ce-ad38-359214d0d6dd';
  club uuid;
  desired jsonb := '{"people":[{"id":"lead"},{"id":"owner","email":"display@example.test"}],
    "nodes":[{"id":"task","ownerId":"owner","status":"accepted"}],"taskEmails":[]}'::jsonb;
  job record;
  delivery jsonb;
  hash constant text := repeat('a', 64);
  count_jobs integer;
begin
  insert into auth.users(id, email, email_confirmed_at)
    values (sender, 'sender@example.test', now()), (receiver, 'verified@example.test', now());
  select club_id into club from public.create_club(sender, 'Fictional Mail Club', 'deb4e660-13f6-40e7-bab9-20ff01141461', 'lead', desired);
  insert into public.club_members(club_id,user_id,person_id) values(club,receiver,'owner');
  desired := jsonb_set(desired, '{taskEmails}', '[{"id":"simulation","nodeId":"task","fromId":"lead","toId":"owner"},
    {"id":"send","nodeId":"task","fromId":"lead","toId":"owner","deliveryRequested":true,"ownerVersion":0}]');
  if public.save_club(club,1,desired,'Fictional Mail Club',sender,'lead',array['sendTaskEmail']) is distinct from 2::bigint
  then raise exception 'assignment transaction failed'; end if;
  select count(*) into count_jobs from public.notification_outbox o where o.club_id = club and o.status = 'held';
  if count_jobs <> 1 then raise exception 'simulation should stay held'; end if;
  select * into strict job from public.claim_assignment_mail(4);
  if job.attempts <> 1 or exists(select 1 from public.claim_assignment_mail(4)) then raise exception 'duplicate active leases'; end if;
  if public.assignment_mail_recipient(club,job.intent_key,gen_random_uuid()) is not null then raise exception 'wrong lease resolved recipient'; end if;
  delivery := public.assignment_mail_recipient(club,job.intent_key,job.lease_token);
  if delivery ->> 'address' is distinct from 'verified@example.test' then raise exception 'verified address was not used'; end if;
  update public.clubs c set is_test = true where c.id = club;
  if public.assignment_mail_recipient(club,job.intent_key,job.lease_token) is not null then raise exception 'test club could send'; end if;
  update public.clubs c set is_test = false where c.id = club;
  update public.clubs c set state = jsonb_set(c.state,'{nodes,0,ownerVersion}','2') where c.id = club;
  if public.assignment_mail_recipient(club,job.intent_key,job.lease_token) is not null then raise exception 'older assignment could send'; end if;
  update public.clubs c set state = desired where c.id = club;
  update public.clubs c set state = jsonb_set(c.state,'{people,1,leftOn}','"2026-12-07"') where c.id = club;
  if public.assignment_mail_recipient(club,job.intent_key,job.lease_token) is not null then raise exception 'former member could receive assignment'; end if;
  update public.clubs c set state = desired where c.id = club;
  if not public.prepare_assignment_mail(club,job.intent_key,job.lease_token,hash)
    or public.prepare_assignment_mail(club,job.intent_key,job.lease_token,repeat('b',64))
    or public.finish_assignment_mail(club,job.intent_key,gen_random_uuid(),'accepted','unknown')
    or not public.finish_assignment_mail(club,job.intent_key,job.lease_token,'pending',null,'provider_retry',15)
  then raise exception 'lease/fingerprint guards failed'; end if;
  update public.notification_outbox o set next_attempt_at = now() where o.club_id = club and o.status = 'pending';
  select * into strict job from public.claim_assignment_mail(1);
  if job.attempts <> 2 or job.envelope_fingerprint is distinct from hash
    or not public.finish_assignment_mail(club,job.intent_key,job.lease_token,'accepted','fixture-provider')
    or exists(select 1 from public.claim_assignment_mail(4))
  then raise exception 'accepted mail was not durably recorded'; end if;
  if has_function_privilege('authenticated','public.assignment_mail_recipient(uuid,text,uuid)','execute')
    or has_function_privilege('anon','public.claim_assignment_mail(integer)','execute')
  then raise exception 'browser can resolve or send mail'; end if;
end;
$$;

rollback;
