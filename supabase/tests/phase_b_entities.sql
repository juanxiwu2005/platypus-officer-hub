-- Run in an isolated database with all repository migrations applied.
begin;

do $$
declare
  account constant uuid := '1a98a172-b000-4000-8000-000000000001';
  other_account constant uuid := '1a98a172-b000-4000-8000-000000000002';
  import_id constant uuid := '1a98a172-b000-4000-8000-000000000020';
  club uuid;
  other_club uuid;
  fixture jsonb := '{
    "org":{"name":"Fictional club","workflowTemplates":[
      {"id":"template","draft":null,"versions":[
        {"version":2,"name":"Revised template","steps":[]},{"version":1,"name":"Original template","steps":[]}
      ]},{"id":"old-template","versions":null},{"id":"empty-template","versions":[]}
    ]},
    "workflowTemplates":{"legacyExtension":true},
    "people":[{"id":"president","roleId":"lead","calendarLink":"fictional-private-value"}],
    "roles":[{"id":"lead","holderId":"president","fn":"president"}],
    "events":[
      {"id":"event","name":"Fictional open day","date":"2026-12-07","budgetItems":[
        {"id":"meal","quantity":4,"pricePerUnit":2.5},{"id":"paper","quantity":3,"pricePerUnit":1}
      ],"fundingAllocation":{"source":"usg","amount":50,"spendBy":null,"spent":22,"extension":true},
      "workflowRun":{"id":"run","templateId":"template","templateVersion":1,"snapshot":{"version":1,"teams":[{"id":"events","name":"Original team"}],"steps":[]}}},
      {"id":"past","name":"Fictional past event","budgetItems":null,"fundingAllocation":null},
      {"id":"future","budgetItems":[]}, {"id":"older-legacy"}
    ],
    "nodes":[{"id":"second","eventId":"event","ownerId":"president","dependsOn":["first"],"status":"accepted"},
      {"id":"first","eventId":"event","dependsOn":[]},{"id":"legacy","dependsOn":null},{"id":"blank"}],
    "funding":[{"eventId":"event","amount":99,"stage":"budget_approved","spendBy":null},
      {"eventId":"older-legacy","source":"usg","amount":80,"stage":"budget_approved","spendBy":null,"spent":null}],
    "notifications":[{"id":"notice","nodeId":"second","recipientId":"president","createdOn":"2026-12-07","read":false},
      {"id":"general","nodeId":"","recipientId":"president","kind":"cheer"}],
    "deletedEvent":{"event":{"id":"retained","budgetItems":[{"id":"archived"}]},"nodes":[{"id":"removed"}],"funding":[]}
  }';
  other_fixture jsonb := '{
    "org":{"workflowTemplates":[{"id":"template","versions":[{"version":1,"name":"Other club"}]}]},
    "people":[{"id":"president"}],"events":[{"id":"event","name":"Fictional parallel event","budgetItems":[{"id":"meal","pricePerUnit":11}]},{"id":"other-only"}],
    "nodes":[{"id":"first"},{"id":"other-only"}],"notifications":null
  }';
  next_state jsonb;
  changed jsonb;
  link_hold jsonb;
  invalid_state jsonb;
  unchanged_task tid;
begin
  insert into auth.users(id) values (account), (other_account);
  select club_id into club from public.create_club(account, 'Fictional club',
    '1a98a172-b000-4000-8000-000000000010', 'president', fixture);
  select club_id into other_club from public.create_club(other_account, 'Fictional parallel club',
    '1a98a172-b000-4000-8000-000000000011', 'president', other_fixture);
  update public.clubs set is_test = true where id = club;

  if public.enable_club_phase_b(club, 2)
    or public.club_phase_b_status(club) -> 'ready' is distinct from 'false'::jsonb
    or exists (select 1 from public.club_phase_b_projection where club_id = club)
  then raise exception 'stale enable created a shadow'; end if;

  if not public.backfill_club_phase_a(club, 1) or not public.enable_club_phase_b(club, 1)
    or not public.enable_club_phase_b(other_club, 1)
  then raise exception 'per-club backfill unexpectedly held a valid club'; end if;
  if public.club_phase_b_status(club) -> 'ready' is distinct from 'true'::jsonb
    or public.restore_club_phase_b(club, 1, public.phase_b_base_state(fixture)) is distinct from fixture
    or public.restore_club_phase_b(other_club, 1, public.phase_b_base_state(other_fixture)) is distinct from other_fixture
    or public.restore_club_phase_a(club, 1, public.restore_club_phase_b(club, 1,
      public.phase_a_base_state(public.phase_b_base_state(fixture)))) is distinct from fixture
  then raise exception 'round trip lost order, old values, nested keys, or Phase A fields'; end if;

  if (select allocated_amount from public.club_event_budgets where club_id = club and event_id = 'event') is distinct from 50::numeric
    or (select spent_amount from public.club_event_budgets where club_id = club and event_id = 'event') is distinct from 22::numeric
    or (select payload ->> 'amount' from public.club_legacy_event_funding where club_id = club and event_id = 'event') is distinct from '99'
    or (select unit_price from public.club_event_budget_lines where club_id = other_club and event_id = 'event' and id = 'meal') is distinct from 11::numeric
    or (select required_task_id from public.club_task_dependencies where club_id = club and task_id = 'second' and ordinal = 1) is distinct from 'first'
    or (select template_version from public.club_events where club_id = club and id = 'event') is distinct from 1::bigint
  then raise exception 'event allocation, legacy funding, pinned template, or references were projected incorrectly'; end if;

  if public.save_club(club, 1, fixture, 'Incorrect account', other_account, 'president', array['saveClubProfile']) is not null
    or public.save_club(club, 0, fixture, 'Stale update', account, 'president', array['saveClubProfile']) is not null
  then raise exception 'an unauthorized or stale write advanced the shadow'; end if;

  select ctid into unchanged_task from public.club_tasks where club_id = club and id = 'first';
  if public.reserve_playbook_import(club, import_id, 'president', 'fictional.txt', 'text/plain', repeat('a',64), account, 1) <> 'ok'
  then raise exception 'could not stage the fictional Playbook fixture'; end if;
  update public.playbook_imports set archive_ready = true, status = 'review' where club_id = club and id = import_id;
  next_state := fixture || '{"playbook":{"extension":true}}';
  if not public.commit_playbook_import(club, import_id, 1, 'published', '{"answers":[]}', 1, next_state, 'Fictional club', account, 'president')
  then raise exception 'the fictional Playbook publication was refused'; end if;
  if public.restore_club_phase_b(club, 2, public.phase_b_base_state(next_state)) is distinct from next_state
  then raise exception 'Playbook publication did not advance the shadow'; end if;

  changed := jsonb_set(jsonb_set(next_state, '{org,workflowTemplates,0,versions,0,name}', '"Later publication"'),
    '{events,0,budgetItems,0,pricePerUnit}', '8');
  -- The first edit copies a legacy allocation without its unreported spent value.
  changed := jsonb_set(changed, '{events,3,fundingAllocation}',
    '{"source":"usg","amount":80,"spendBy":"2026-12-29"}');
  if public.save_club(club, 2, changed, 'Fictional club', account, 'president', array['saveEventBudget']) is distinct from 3::bigint
  then raise exception 'budget row update was refused'; end if;
  if public.restore_club_phase_b(club, 2, public.phase_b_base_state(next_state)) is not null
    or public.restore_club_phase_b(club, 3, public.phase_b_base_state(changed)) is distinct from changed
    or public.club_phase_b_status(club) -> 'ready' is distinct from 'true'::jsonb
    or (select spent_amount from public.club_event_budgets where club_id = club and event_id = 'older-legacy') is not null
    or (select payload -> 'spent' from public.club_legacy_event_funding where club_id = club and event_id = 'older-legacy') is distinct from 'null'::jsonb
    or (select payload #>> '{workflowRun,snapshot,teams,0,name}' from public.club_events where club_id = club and id = 'event') is distinct from 'Original team'
    or (select ctid from public.club_tasks where club_id = club and id = 'first') is distinct from unchanged_task
  then raise exception 'the event snapshot, stale version guard, or row-delta write failed'; end if;

  link_hold := jsonb_set(jsonb_set(changed, '{nodes,0,eventId}', '"other-only"'), '{nodes,0,dependsOn}', '["other-only",null]');
  if public.save_club(club, 3, link_hold, 'Fictional club', account, 'president', array['holdFixture']) is distinct from 4::bigint
  then raise exception 'the authoritative save refused an existing legacy reference'; end if;
  if public.club_phase_b_status(club) -> 'holdReasons' is distinct from '["unresolved_task_dependency","unresolved_task_event"]'::jsonb
    or public.restore_club_phase_b(club, 4, public.phase_b_base_state(link_hold)) is distinct from link_hold
    or (select event_id from public.club_tasks where club_id = club and id = 'second') is not null
    or exists(select 1 from public.club_task_dependencies where club_id = club and task_id = 'second' and required_task_id is not null)
  then raise exception 'a malformed or cross-club link was dropped or linked'; end if;

  invalid_state := jsonb_set(link_hold, '{nodes}', (link_hold -> 'nodes') || (link_hold #> '{nodes,0}'));
  if public.save_club(club, 4, invalid_state, 'Fictional club', account, 'president', array['holdFixture']) is distinct from 5::bigint
  then raise exception 'the authoritative save refused old ambiguous data'; end if;
  if public.club_phase_b_status(club) -> 'holdReasons' is distinct from '["invalid_tasks"]'::jsonb
    or public.club_phase_b_status(club) -> 'sourceVersion' is distinct from '4'::jsonb
    or public.restore_club_phase_b(club, 5, public.phase_b_base_state(invalid_state)) is not null
    or (select state from public.clubs where id = club) is distinct from invalid_state
  then raise exception 'identity collision corrupted the source or marked a stale shadow as writable'; end if;

  if public.save_club_test_change(club, 5, fixture, 'Fictional club', account, 'president', 'reset') is distinct from 6::bigint
  then raise exception 'the test reset was refused'; end if;
  if public.restore_club_phase_b(club, 6, public.phase_b_base_state(fixture)) is distinct from fixture
    or public.club_phase_b_status(club) -> 'ready' is distinct from 'true'::jsonb
    or not exists (select 1 from public.club_phase_b_checks where club_id = club and checked_version = 5 and hold_reasons = array['invalid_tasks'])
  then raise exception 'reset did not reconcile the shadow or record its hold'; end if;

  if public.disable_club_phase_b(club, 5) or not public.disable_club_phase_b(club, 6)
  then raise exception 'the disable operation ignored its expected version'; end if;
  if public.save_club(club, 6, other_fixture, 'Fictional club', account, 'president', array['disabledFixture']) is distinct from 7::bigint
  then raise exception 'the disabled projection blocked a save'; end if;
  if public.restore_club_phase_b(club, 7, public.phase_b_base_state(other_fixture)) is not null
    or public.club_phase_b_status(club) -> 'holdReasons' is distinct from '["disabled"]'::jsonb
  then raise exception 'a disabled shadow could still be used'; end if;
  if not public.enable_club_phase_b(club, 7) then raise exception 'could not re-enable the shadow'; end if;
  if public.restore_club_phase_b(club, 7, public.phase_b_base_state(other_fixture)) is distinct from other_fixture
  then raise exception 're-enabling the shadow left stale data'; end if;

  update public.club_events set payload = payload || '{"fixtureCorruption":true}' where club_id = club and id = 'event';
  if public.club_phase_b_status(club) -> 'holdReasons' is distinct from '["shadow_mismatch"]'::jsonb
  then raise exception 'the comparison did not detect a mismatched row'; end if;
  if not public.enable_club_phase_b(club, 7) then raise exception 'could not repair the shadow'; end if;
  if public.club_phase_b_status(club) -> 'ready' is distinct from 'true'::jsonb
  then raise exception 'the comparison did not clear a repaired mismatch'; end if;

  -- A diamond with mixed source order is a DAG. Overspend still belongs in the forecast.
  changed := jsonb_set(jsonb_set(fixture, '{nodes}', (fixture -> 'nodes') ||
    '[{"id":"middle","dependsOn":["first"]},{"id":"diamond","dependsOn":["second","middle"]}]'::jsonb),
    '{events,0,fundingAllocation,spent}', '75');
  if public.save_club(club, 7, changed, 'Fictional club', account, 'president', array['dagFixture']) is distinct from 8::bigint
  then raise exception 'could not save the acyclic graph fixture'; end if;
  if public.club_phase_b_status(club) -> 'ready' is distinct from 'true'::jsonb
    or public.restore_club_phase_b(club, 8, public.phase_b_base_state(changed)) is distinct from changed
  then raise exception 'mixed-order DAG or benign overspend incorrectly held the shadow'; end if;

  link_hold := jsonb_set(changed, '{nodes,1,dependsOn}', '["diamond"]');
  if public.save_club(club, 8, link_hold, 'Fictional club', account, 'president', array['cycleFixture']) is distinct from 9::bigint
  then raise exception 'the graph hold prevented the authoritative save'; end if;
  if public.club_phase_b_status(club) -> 'holdReasons' is distinct from '["cyclic_task_dependencies"]'::jsonb
    or public.restore_club_phase_b(club, 9, public.phase_b_base_state(link_hold)) is distinct from link_hold
  then raise exception 'a three-task cycle was missed or altered'; end if;

  invalid_state := jsonb_set(changed, '{people}', (changed -> 'people') || '{"id":"president","roleId":"conflict"}');
  if public.save_club(club, 9, invalid_state, 'Fictional club', account, 'president', array['duplicatePersonFixture']) is distinct from 10::bigint
  then raise exception 'the duplicate identities changed the authority of the original record'; end if;
  if public.club_phase_b_status(club) -> 'holdReasons' is distinct from '["duplicate_people_ids"]'::jsonb
    or public.club_phase_b_status(club) -> 'sourceVersion' is distinct from '9'::jsonb
    or (select state from public.clubs where id = club) is distinct from invalid_state
  then raise exception 'duplicate people were silently collapsed'; end if;

  invalid_state := jsonb_set(jsonb_set(jsonb_set(changed, '{events,0,fundingAllocation,amount}', '"50"'),
    '{events,0,budgetItems,0,pricePerUnit}', '-1'), '{funding,0,spent}', '-4');
  if public.save_club(club, 10, invalid_state, 'Fictional club', account, 'president', array['budgetFixture']) is distinct from 11::bigint
  then raise exception 'the invalid money hold prevented the authoritative save'; end if;
  if public.club_phase_b_status(club) -> 'holdReasons' is distinct from '["invalid_budget_line_amount","invalid_event_allocation","invalid_legacy_funding_amount"]'::jsonb
    or public.restore_club_phase_b(club, 11, public.phase_b_base_state(invalid_state)) is distinct from invalid_state
  then raise exception 'invalid values for quantity, price, or allocation must hold cutover without changing the source'; end if;

  if has_table_privilege('authenticated', 'public.club_tasks', 'select')
    or has_table_privilege('anon', 'public.club_event_budgets', 'select')
    or has_table_privilege('service_role', 'public.club_events', 'insert')
    or has_function_privilege('authenticated','public.restore_club_phase_b(uuid,bigint,jsonb)','execute')
    or has_function_privilege('service_role','public.phase_b_store_entities(uuid,jsonb)','execute')
    or not has_function_privilege('service_role','public.club_phase_b_status(uuid)','execute')
  then raise exception 'the shadow breached service-only access'; end if;
end;
$$;

-- Check deferred composite foreign keys even though the fixture transaction rolls back.
set constraints all immediate;
rollback;
