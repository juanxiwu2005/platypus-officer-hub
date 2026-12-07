-- Run in an isolated database with the migrations applied. All fixture writes are rolled back.
begin;

do $$
declare
  member_id constant uuid := 'e84309dc-b94e-488b-b522-246cb84487a4';
  other_id constant uuid := '615ce70d-89d2-4d06-9918-77ccfaa46817';
  club uuid;
  other_club uuid;
  state jsonb := '{
    "today":"2026-12-07",
    "people":[{"id":"president","name":"Fixture Officer","calendarLink":"","personalBufferDays":3},
              {"id":"other","name":"Fixture Teammate","interests":null},{"legacy":true}],
    "handoffHistory":[], "learning":null,
    "taskEmails":[{"id":"old-email","nodeId":"old-task","toId":"other","fromId":"president","sentOn":"2026-11-20"}],
    "legacyExtension":{"preserve":true}
  }';
  next_state jsonb;
  version bigint;
begin
  insert into auth.users(id) values (member_id), (other_id);
  select club_id into club from public.create_club(member_id, 'Fixture Club',
    'a80c3339-b6be-4f5e-92ae-0e1f2d254298', 'president', state);

  if public.backfill_club_phase_a(club, 2)
  then raise exception 'backfill accepted a stale expected version'; end if;
  if not public.backfill_club_phase_a(club, 1)
  then raise exception 'backfill could not reconstruct the club'; end if;

  if public.restore_club_phase_a(club, 1, public.phase_a_base_state(state)) is distinct from state
    or public.phase_a_base_state(state) -> 'people' -> 0 ? 'calendarLink'
  then raise exception 'Phase A round trip or source version check failed'; end if;

  select club_id into other_club from public.create_club(other_id, 'Other Fixture Club',
    'fc847900-ae3b-4622-8152-46d2b1790bb1', 'president', jsonb_set(state, '{people,0,personalBufferDays}', '1'));
  if not public.backfill_club_phase_a(other_club, 1)
  then raise exception 'the other club could not build a shadow'; end if;
  if public.restore_club_phase_a(other_club, 1, public.phase_a_base_state(state)) #>> '{people,0,personalBufferDays}' <> '1'
    or public.restore_club_phase_a(club, 1, public.phase_a_base_state(state)) #>> '{people,0,personalBufferDays}' <> '3'
  then raise exception 'equal person IDs read private data across clubs'; end if;

  if exists(select 1 from public.notification_outbox where club_id in (club, other_club))
  then raise exception 'backfill scheduled historical mail'; end if;

  next_state := jsonb_set(state, '{taskEmails}', (state -> 'taskEmails') ||
    '{"id":"new-email","nodeId":"new-task","toId":"other","fromId":"president","sentOn":"2026-12-07"}'::jsonb);
  version := public.save_club(club, 1, next_state, 'Fixture Club', member_id, 'president', array['sendTaskEmail']);
  if version is distinct from 2::bigint
    or public.restore_club_phase_a(club, 1, public.phase_a_base_state(state)) is not null
    or public.restore_club_phase_a(club, version, public.phase_a_base_state(next_state)) is distinct from next_state
    or (select count(*) from public.notification_outbox where club_id = club and status = 'held' and recipient_id = 'other') <> 1
  then raise exception 'private projection and held outbox must follow the committed version'; end if;

  if public.save_club(club, 2, state, 'Wrong Account', other_id, 'president', array['saveClubProfile']) is not null
    or public.save_club(club, 2, state, 'Wrong Seat', member_id, 'other', array['saveClubProfile']) is not null
  then raise exception 'write succeeded with the wrong membership'; end if;

  delete from public.club_members where club_id = club and user_id = member_id;
  if public.save_club(club, 2, state, 'Removed Member', member_id, 'president', array['saveClubProfile']) is not null
    or (select count(*) from public.audit_events where club_id = club and kind = 'actions_saved') <> 1
  then raise exception 'removed membership affected state or audit'; end if;

  if has_table_privilege('authenticated', 'public.club_private_profiles', 'select')
    or has_table_privilege('anon', 'public.club_history_sections', 'select')
    or has_table_privilege('authenticated', 'public.notification_outbox', 'select')
  then raise exception 'private side tables were granted to browser roles'; end if;
end;
$$;

rollback;
