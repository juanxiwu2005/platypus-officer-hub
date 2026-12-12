-- Run with migrations in a disposable database. All account names are fixtures.
begin;

do $$
declare
  lead constant uuid := '4a875778-f97a-46bf-a532-c8019ceb9d96';
  nominee constant uuid := '0b7dbf3e-4344-467f-9d35-c8e063a9bc1a';
  other_person constant uuid := '6ad7b728-6f59-48f9-95eb-09afe016dde1';
  shared_link constant uuid := 'ba5ca14c-61bb-41d1-9bc0-db18ccbc03bc';
  private_link constant uuid := '80a0b74f-8fcc-44a8-9a24-e3df22ed327c';
  club uuid;
  lease uuid;
  result text;
  workspace jsonb := jsonb_build_object(
    'people', '[{"id":"lead"},{"id":"pending","name":"Fixture Candidate","incomingFor":"finance","email":"candidate@example.test"}]'::jsonb,
    'roles', '[{"id":"finance","displayName":"Finance"}]'::jsonb,
    'handoffRoles', jsonb_build_array(jsonb_build_object(
      'roleId', 'finance', 'incomingId', 'pending', 'completed', false, 'inviteCode', private_link
    ))
  );
begin
  insert into auth.users(id, email, email_confirmed_at)
    values (lead,'lead@example.test',now()), (nominee,'Candidate@Example.Test',null), (other_person,'other@example.test',now());
  select club_id into club from public.create_club(lead,'Fixture Club',shared_link,'lead',workspace);
  if not exists (select 1 from public.handover_invite_seat(private_link) seat where seat.club_id = club and seat.person_id = 'pending')
    or exists (select 1 from public.handover_invite_seat(shared_link)) then raise exception 'targeted seat lookup failed'; end if;
  select outcome into result from public.join_club(nominee,shared_link,'pending');
  if result <> 'invalid' then raise exception 'generic link claimed the pending seat'; end if;
  select outcome into result from public.join_club(other_person,private_link,'pending');
  if result <> 'invalid' then raise exception 'wrong account claimed the pending seat'; end if;
  select outcome into result from public.join_club(nominee,private_link,'pending');
  if result <> 'invalid' then raise exception 'unverified account claimed the pending seat'; end if;

  lease := public.reserve_handover_invite_mail(club,1,lead,'lead',private_link,'pending','fixture-intent','fixture-fingerprint');
  if lease is null then raise exception 'explicit invitation was not reserved'; end if;
  if public.reserve_handover_invite_mail(club,1,lead,'lead',private_link,'pending','fixture-intent','fixture-fingerprint') is not null
    or not public.finish_handover_invite_mail(club,'fixture-intent',lease,'accepted','fixture-provider',null,null)
    or public.reserve_handover_invite_mail(club,1,lead,'lead',private_link,'pending','fixture-intent','fixture-fingerprint') is not null
  then raise exception 'the same invitation could be sent twice'; end if;

  update auth.users set email_confirmed_at = now() where id = nominee;
  select outcome into result from public.join_club(nominee,private_link,'pending');
  if result <> 'joined' or not exists (
    select 1 from public.club_members m where m.club_id = club and m.person_id = 'pending' and m.user_id = nominee
  ) then raise exception 'verified invitation claim failed'; end if;
  if exists (select 1 from public.handover_invite_seat(private_link))
    or exists (select 1 from public.handover_invite_seat(private_link,other_person))
    or not exists (select 1 from public.handover_invite_seat(private_link,nominee))
    then raise exception 'claimed invitation retry did not stay scoped to the original account'; end if;
  update public.clubs set state = jsonb_set(workspace, '{handoffRoles}', '[]'::jsonb) where id = club;
  if exists (select 1 from public.club_members m where m.club_id = club and m.user_id = nominee)
    then raise exception 'withdrawn nomination retained membership'; end if;
  if has_function_privilege('authenticated','public.handover_invite_seat(uuid,uuid)','execute')
    or has_function_privilege('anon','public.join_club(uuid,uuid,text)','execute')
    then raise exception 'clients can bypass the club API'; end if;
end;
$$;

rollback;
