-- Run only against an isolated database containing all repository migrations. All fictional rows roll back.
begin;

do $$
declare
  club_id uuid := gen_random_uuid();
  participant uuid := gen_random_uuid();
  administrator uuid := gen_random_uuid();
  sample_id uuid := gen_random_uuid();
  status jsonb;
  report jsonb;
begin
  insert into auth.users(id, email, email_confirmed_at)
  values (participant, 'pilot-officer@example.test', now()), (administrator, 'pilot-admin@example.test', now());
  insert into public.clubs(id, name, invite_code, created_by, is_test, state)
  values (club_id, 'Fictional pilot club', gen_random_uuid(), participant, true,
    '{"people":[{"id":"member","setupCompletedOn":"2026-12-12"}]}'::jsonb);
  insert into public.club_members(club_id, user_id, person_id, is_admin) values (club_id, participant, 'member', true);

  status := public.pilot_status(participant, club_id);
  if status ->> 'eligible' <> 'false' then raise exception 'A test club is not automatically enrolled'; end if;
  insert into public.pilot_clubs(club_id) values (club_id);
  status := public.pilot_status(participant, club_id);
  if status ->> 'eligible' <> 'true' or status ->> 'optedIn' <> 'false' then raise exception 'Enrollment must not imply consent'; end if;
  if public.pilot_sample(participant, club_id, sample_id, 'tasks', 20::smallint, 10::smallint, true)
    then raise exception 'A sample was accepted without opt-in'; end if;

  status := public.pilot_consent(participant, club_id, true, 'product-pilot-1');
  if status ->> 'optedIn' <> 'true' then raise exception 'Opt-in did not take effect'; end if;
  if not public.pilot_sample(participant, club_id, sample_id, 'tasks', 20::smallint, 10::smallint, true)
    then raise exception 'A permitted sample was refused'; end if;
  perform public.pilot_sample(participant, club_id, sample_id, 'tasks', 20::smallint, 10::smallint, true);

  if public.pilot_report(participant, 'usage', null, null, 100) is not null then
    raise exception 'A club administrator read the operator report without the separate pilot grant';
  end if;
  insert into public.pilot_admins(user_id) values (administrator);
  report := public.pilot_report(administrator, 'usage', null, null, 100);
  if jsonb_array_length(report -> 'rows') <> 1 then raise exception 'Expected exactly one deduplicated row'; end if;

  status := public.pilot_consent(participant, club_id, false, 'product-pilot-1');
  report := public.pilot_report(administrator, 'usage', null, null, 100);
  if status ->> 'optedIn' <> 'false' or jsonb_array_length(report -> 'rows') <> 0 then
    raise exception 'Withdrawal did not remove the participant’s samples';
  end if;

  if has_table_privilege('authenticated', 'public.pilot_route_samples', 'SELECT')
    or has_function_privilege('authenticated', 'public.pilot_report(uuid, text, timestamptz, uuid, integer)', 'EXECUTE') then
    raise exception 'Pilot storage must not be directly accessible from a browser account';
  end if;
end;
$$;

rollback;
