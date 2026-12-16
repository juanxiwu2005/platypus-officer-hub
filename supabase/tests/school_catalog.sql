-- Run in an isolated database with the migrations applied. All fixture writes are rolled back.
begin;

do $$
declare
  owner_a constant uuid := '41c679ff-8331-4a05-99cf-dcd52c4894a2';
  owner_b constant uuid := 'f04c8c64-889b-4afd-a173-96dc058b2333';
  incoming_user constant uuid := 'e52681b4-2554-4b53-b2b3-4c25833d0ff7';
  former_user constant uuid := 'f5467ba5-c891-420a-98ab-cc2ecd21554d';
  missing_seat_user constant uuid := 'a33e5a0a-03e1-4ac1-b2db-37be2ca4d406';
  club_a uuid;
  club_b uuid;
  school_a uuid;
  school_b uuid;
  campus_a uuid;
  campus_other uuid;
  campus_b uuid;
  calendar_a uuid;
  calendar_other uuid;
  calendar_b uuid;
  calendar_next uuid;
  pack_a uuid;
  pack_b uuid;
  first_binding uuid;
  next_binding uuid;
  catalog jsonb;
  fixture_state constant jsonb := '{
    "org":{"school":"ASU Tempe"}, "today":"2026-12-07",
    "people":[{"id":"lead"},{"id":"incoming","incomingFor":"officer"},{"id":"former","leftOn":"2026-12-01"}]
  }';
  provenance constant jsonb := '{"reference":"fictional fixture"}';
  sources constant jsonb := '[{"url":"https://example.org/catalog","label":"Fictional source"}]';
  calendar_data constant jsonb := '{"terms":[],"finals":[],"breaks":[],"holidays":{}}';
begin
  insert into auth.users(id) values (owner_a), (owner_b), (incoming_user), (former_user), (missing_seat_user);
  select club_id into club_a from public.create_club(owner_a, 'Fixture Catalog Club A',
    '970a8613-5257-4575-abc0-3a0fb53fbcba', 'lead', fixture_state);
  select club_id into club_b from public.create_club(owner_b, 'Fixture Catalog Club B',
    '48b8555f-64f8-4259-8ca6-7c2d341a2f45', 'lead', fixture_state);
  insert into public.club_members (club_id, user_id, person_id) values
    (club_a, incoming_user, 'incoming'), (club_a, former_user, 'former'), (club_a, missing_seat_user, 'missing');

  if public.read_club_school_catalog(owner_a, club_a) is distinct from '{"status":"unbound"}'::jsonb
    or exists (select 1 from public.clubs where id in (club_a, club_b) and (school_id is not null or school_catalog_binding_id is not null))
  then raise exception 'a display name or create club default selected a catalog'; end if;

  insert into public.schools (slug, name) values ('fixture-school-a', 'Fixture School A') returning id into school_a;
  insert into public.schools (slug, name) values ('fixture-school-b', 'Fixture School B') returning id into school_b;
  insert into public.school_campuses(school_id, slug, name, timezone, source_url)
    values (school_a, 'main-campus', 'Fixture Campus A', 'America/Phoenix', 'https://example.org/campus-a') returning id into campus_a;
  insert into public.school_campuses(school_id, slug, name, timezone, source_url)
    values (school_a, 'other-campus', 'Other Fixture Campus', 'America/Phoenix', 'https://example.org/campus-other') returning id into campus_other;
  insert into public.school_campuses(school_id, slug, name, timezone, source_url)
    values (school_b, 'main-campus', 'Fixture Campus B', 'America/Chicago', 'https://example.org/campus-b') returning id into campus_b;

  insert into public.academic_calendar_revisions
    (school_id, campus_id, revision, checked_on, covered_from, covered_through, provenance, sources, calendar)
    values (school_a, campus_a, 'review-v1', '2026-12-01', '2026-12-01', '2027-05-01', provenance, sources, calendar_data)
    returning id into calendar_a;
  insert into public.academic_calendar_revisions
    (school_id, campus_id, revision, checked_on, covered_from, covered_through, provenance, sources, calendar)
    values (school_a, campus_other, 'review-v1', '2026-12-01', '2026-12-01', '2027-05-01', provenance, sources, calendar_data)
    returning id into calendar_other;
  insert into public.academic_calendar_revisions
    (school_id, campus_id, revision, checked_on, covered_from, covered_through, provenance, sources, calendar)
    values (school_b, campus_b, 'review-v1', '2026-12-01', '2026-12-01', '2027-06-01', provenance, sources, calendar_data)
    returning id into calendar_b;
  insert into public.academic_calendar_revisions
    (school_id, campus_id, revision, checked_on, covered_from, covered_through, provenance, sources, calendar)
    values (school_a, campus_a, 'review-v2', '2026-12-07', '2026-12-01', '2027-07-01', provenance, sources, calendar_data)
    returning id into calendar_next;

  insert into public.school_rule_pack_revisions(school_id, campus_id, revision, checked_on, provenance, sources, rules)
    values (school_a, campus_a, 'review-v1', '2026-12-01', provenance, sources, '[{"id":"R01","text":"Fixture A"}]')
    returning id into pack_a;
  insert into public.school_rule_pack_revisions(school_id, campus_id, revision, checked_on, provenance, sources, rules)
    values (school_b, campus_b, 'review-v1', '2026-12-01', provenance, sources, '[{"id":"R01","text":"Fixture B"}]')
    returning id into pack_b;

  begin
    perform public.bind_club_school_catalog(club_a, school_a, campus_a, calendar_a, pack_a, '  ');
    raise exception 'missing binding evidence was accepted';
  exception when invalid_parameter_value then null;
  end;
  begin
    perform public.bind_club_school_catalog(club_a, school_a, campus_a, calendar_a, pack_b, 'Fixture pairing');
    raise exception 'cross-school rule pack was accepted';
  exception when foreign_key_violation then null;
  end;
  begin
    perform public.bind_club_school_catalog(club_a, school_a, campus_a, calendar_other, pack_a, 'Fixture pairing');
    raise exception 'wrong campus calendar was accepted';
  exception when foreign_key_violation then null;
  end;

  first_binding := public.bind_club_school_catalog(club_a, school_a, campus_a, calendar_a, pack_a, 'Fictional record A');
  if public.bind_club_school_catalog(club_a, school_a, campus_a, calendar_a, pack_a, 'Repeated request') is distinct from first_binding
  then raise exception 'repeated binding created a new history row'; end if;
  perform public.bind_club_school_catalog(club_b, school_b, campus_b, calendar_b, pack_b, 'Fictional record B');
  begin
    perform public.bind_club_school_catalog(club_a, school_b, campus_b, calendar_b, pack_b, 'Wrong tenant');
    raise exception 'binding reassigned an existing club to another school';
  exception when check_violation then null;
  end;
  begin
    update public.clubs set school_catalog_binding_id = first_binding where id = club_b;
    raise exception 'club accepted the binding of another club';
  exception when foreign_key_violation then null;
  end;

  catalog := public.read_club_school_catalog(owner_a, club_a);
  if catalog #>> '{rulePack,rules,0,text}' is distinct from 'Fixture A' or
    catalog #>> '{calendar,coveredThrough}' is distinct from '2027-05-01'
    or catalog::text like '%Fictional record A%'
    or public.read_club_school_catalog(incoming_user, club_a) is distinct from catalog
    or public.read_club_school_catalog(former_user, club_a) is not null
    or public.read_club_school_catalog(missing_seat_user, club_a) is not null
    or public.read_club_school_catalog(owner_a, club_b) is not null
    or public.read_club_school_catalog(owner_b, club_a) is not null
    or public.read_club_school_catalog(owner_b, club_b) #>> '{rulePack,rules,0,text}' is distinct from 'Fixture B'
    or public.read_club_school_catalog(owner_b, club_b) #>> '{calendar,coveredThrough}' is distinct from '2027-06-01'
  then raise exception 'catalog reader mixed identically labelled revisions or disclosed an ineligible club'; end if;

  next_binding := public.bind_club_school_catalog(club_a, school_a, campus_a, calendar_next, pack_a, 'Fictional revision review');
  if next_binding = first_binding
    or public.read_club_school_catalog(owner_a, club_a) #>> '{calendar,revision}' is distinct from 'review-v2'
    or not exists (select 1 from public.club_school_catalog_bindings where id = first_binding and calendar_revision_id = calendar_a)
    or exists(select 1 from public.clubs where id = club_a and (clubs.state is distinct from fixture_state or version <> 1 or timezone <> 'America/Phoenix'))
  then raise exception 'binding discarded history or rewrote existing club dates and state'; end if;

  begin
    update public.academic_calendar_revisions set covered_through = '2028-01-01' where id = calendar_a;
    raise exception 'an immutable calendar revision was edited';
  exception when object_not_in_prerequisite_state then null;
  end;
  begin
    delete from public.school_rule_pack_revisions where id = pack_a;
    raise exception 'an immutable rule revision was deleted';
  exception when object_not_in_prerequisite_state then null;
  end;

  if has_table_privilege('authenticated', 'public.school_campuses', 'select')
    or has_table_privilege('anon', 'public.school_rule_pack_revisions', 'select')
    or has_table_privilege('authenticated', 'public.academic_calendar_revisions', 'insert')
    or has_table_privilege('authenticated', 'public.club_school_catalog_bindings', 'select')
    or has_table_privilege('service_role', 'public.academic_calendar_revisions', 'update')
    or has_function_privilege('authenticated', 'public.read_club_school_catalog(uuid,uuid)', 'execute')
    or has_function_privilege('anon', 'public.bind_club_school_catalog(uuid,uuid,uuid,uuid,uuid,text)', 'execute')
    or not has_function_privilege('service_role', 'public.read_club_school_catalog(uuid,uuid)', 'execute')
  then raise exception 'catalog privileges are outside the server boundary'; end if;

  delete from public.clubs where id = club_a;
  if exists (select 1 from public.club_school_catalog_bindings where club_id = club_a)
  then raise exception 'fixture club deletion did not clean up its links'; end if;
end;
$$;

rollback;
