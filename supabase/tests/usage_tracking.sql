-- Run with the migrations in a disposable database (migration 20261212020000_usage_tracking.sql). Everything is rolled back.
begin;

do $$
declare
  admin_id constant uuid := '0b7d3f0e-6a51-4a3b-9b1e-6f0f6c1d2a01';
  lead_id constant uuid := '1c2e4a60-7b62-4c4c-8c2f-7a1a7d2e3b02';
  mate_id constant uuid := '2d3f5b71-8c73-4d5d-9d30-8b2b8e3f4c03';
  tester_id constant uuid := '3e406c82-9d84-4e6e-8e41-9c3c9f405d04';
  state jsonb := '{"people":[{"id":"lead"},{"id":"mate"}],"nodes":[]}';
  club uuid;
  test_club uuid;
  kept integer;
  rows jsonb;
  summary jsonb;
  page jsonb;
  seen integer;
  after text;
  pages integer;
  deleted bigint;
  remaining bigint;
  outcome text;
  expected_keys text[];
begin
  insert into auth.users(id) values (admin_id), (lead_id), (mate_id), (tester_id);
  insert into public.platform_admins(user_id, note) values (admin_id, 'fixture owner');
  select c.club_id into club from public.create_club(lead_id, 'Fictional Usage Club', 'a0a65c5e-2f7d-4e44-9e3e-0d9d0f2a1b10', 'lead', state) c;
  if (select j.outcome from public.join_club(mate_id, 'a0a65c5e-2f7d-4e44-9e3e-0d9d0f2a1b10', 'mate') j) <> 'joined'
  then raise exception 'fixture join failed'; end if;
  select c.club_id into test_club from public.create_club(tester_id, 'Fictional Test Club', 'b1b76d6f-3a8e-4f55-8f4f-1e0e1a3b2c21', 'lead', state) c;
  update public.clubs c set is_test = true where c.id = test_club;

  -- Mode filtering and the internal and test marks.
  rows := jsonb_build_array(
    jsonb_build_object('occurred_at', '2026-12-01T17:00:00Z', 'user_id', lead_id, 'club_id', club, 'event', 'page_view', 'route', '/tasks', 'props', '{}'::jsonb),
    jsonb_build_object('occurred_at', '2026-12-01T17:00:00Z', 'user_id', tester_id, 'club_id', test_club, 'event', 'page_view', 'route', '/tasks', 'props', '{}'::jsonb),
    jsonb_build_object('occurred_at', '2026-12-01T17:00:00Z', 'user_id', admin_id, 'club_id', club, 'event', 'page_view', 'route', '/tasks', 'props', '{}'::jsonb)
  );
  if public.record_usage_events(rows, 'off') <> 0 or public.record_usage_events(rows, 'bogus') <> 0 or public.record_usage_events(rows, null) <> 0
    or exists (select 1 from public.usage_events)
  then raise exception 'off mode stored usage rows'; end if;
  kept := public.record_usage_events(rows, 'test');
  if kept <> 2 then raise exception 'test mode kept the wrong rows'; end if;
  if exists (select 1 from public.usage_events e where e.user_id = lead_id)
    or not exists (select 1 from public.usage_events e where e.user_id = tester_id and e.is_test and not e.is_internal)
    or not exists (select 1 from public.usage_events e where e.user_id = admin_id and e.is_internal and not e.is_test)
  then raise exception 'test mode marks are wrong'; end if;
  delete from public.usage_events;

  -- Defensive validation: bad rows are skipped, values are cut to the column limits, at most 100 rows a call.
  rows := jsonb_build_array(
    jsonb_build_object('occurred_at', '2026-12-01T17:00:00Z', 'user_id', lead_id, 'club_id', club, 'event', 'unknown_event'),
    jsonb_build_object('occurred_at', '2026-12-01T17:00:00Z', 'user_id', lead_id, 'club_id', club, 'event', 'page_view', 'props', '[1]'::jsonb),
    jsonb_build_object('occurred_at', '2026-12-01T17:00:00Z', 'user_id', 'not-a-uuid', 'club_id', club, 'event', 'page_view'),
    jsonb_build_object('occurred_at', 'yesterday-ish', 'user_id', lead_id, 'club_id', club, 'event', 'page_view'),
    jsonb_build_object('user_id', lead_id, 'club_id', club, 'event', 'page_view'),
    jsonb_build_object('occurred_at', '2026-12-01T17:00:00Z', 'user_id', lead_id, 'club_id', gen_random_uuid(), 'event', 'page_view'),
    '"a string"'::jsonb,
    jsonb_build_object('occurred_at', '2026-12-01T17:00:00Z', 'user_id', lead_id, 'club_id', club, 'event', 'page_view',
      'route', repeat('r', 300), 'device', 'phone', 'session_id', 'abcdefgh12')
  );
  kept := public.record_usage_events(rows, 'on');
  if kept <> 1 or public.record_usage_events('{"not":"an array"}', 'on') <> 0 then raise exception 'invalid usage rows were stored'; end if;
  if not exists (select 1 from public.usage_events e where char_length(e.route) = 200 and e.device is null and e.props = '{}'::jsonb)
  then raise exception 'usage values were not clamped'; end if;
  delete from public.usage_events;
  select jsonb_agg(jsonb_build_object('occurred_at', '2026-12-01T17:00:00Z', 'user_id', lead_id, 'club_id', club, 'event', 'page_view'))
    into rows from generate_series(1, 120);
  kept := public.record_usage_events(rows, 'on');
  if kept <> 100 or (select count(*) from public.usage_events) <> 100 then raise exception 'a call stored more than 100 rows'; end if;
  delete from public.usage_events;

  -- Email events: mode rule, duplicate webhook deliveries, one sent row per ref. Each call is its own statement so that the
  -- checks after it see its row.
  outcome := public.record_email_event(jsonb_build_object('type', 'sent', 'ref', '0123456789abcdef', 'club_id', club, 'intent_key', 'k1',
    'task_id', 't1', 'occurred_at', '2026-12-01T17:06:00Z'), 'off');
  if outcome <> 'skipped' then raise exception 'off mode stored an email event'; end if;
  outcome := public.record_email_event(jsonb_build_object('type', 'sent', 'ref', '0123456789abcdef', 'club_id', club, 'intent_key', 'k1',
    'task_id', 't1', 'occurred_at', '2026-12-01T17:06:00Z'), 'test');
  if outcome <> 'skipped' then raise exception 'test mode stored a real club email event'; end if;
  outcome := public.record_email_event(jsonb_build_object('type', 'sent', 'ref', 'fedcba9876543210', 'club_id', test_club, 'intent_key', 'k9',
    'occurred_at', '2026-12-01T17:06:00Z'), 'test');
  if outcome <> 'ok' or not exists (select 1 from public.email_events x where x.ref = 'fedcba9876543210' and x.is_test and not x.is_internal)
  then raise exception 'test mode did not keep the test club email event'; end if;
  outcome := public.record_email_event(jsonb_build_object('type', 'sent', 'ref', '0123456789abcdef', 'provider_id', 'prov-1', 'club_id', club,
    'intent_key', 'k1', 'recipient_id', 'mate', 'task_id', 't1', 'occurred_at', '2026-12-01T17:06:00Z'), 'on');
  if outcome <> 'ok' then raise exception 'sent event was not stored'; end if;
  outcome := public.record_email_event(jsonb_build_object('type', 'sent', 'ref', '0123456789abcdef', 'club_id', club, 'intent_key', 'k1',
    'occurred_at', '2026-12-01T17:07:00Z'), 'on');
  if outcome <> 'duplicate' then raise exception 'a second sent row for one ref was stored'; end if;
  outcome := public.record_email_event(jsonb_build_object('type', 'delivered', 'ref', '0123456789abcdef', 'club_id', club, 'intent_key', 'k1',
    'svix_id', 'msg_1', 'occurred_at', '2026-12-01T17:06:30Z'), 'on');
  if outcome <> 'ok' then raise exception 'delivered event was not stored'; end if;
  outcome := public.record_email_event(jsonb_build_object('type', 'delivered', 'ref', '0123456789abcdef', 'club_id', club, 'intent_key', 'k1',
    'svix_id', 'msg_1', 'occurred_at', '2026-12-01T17:06:30Z'), 'on');
  if outcome <> 'duplicate' then raise exception 'a retried webhook was stored twice'; end if;
  outcome := public.record_email_event(jsonb_build_object('type', 'opened', 'ref', 'NOT-A-REF', 'club_id', club, 'intent_key', 'k1',
    'occurred_at', '2026-12-01T17:06:30Z'), 'on');
  if outcome <> 'skipped' then raise exception 'an invalid ref was stored'; end if;
  outcome := public.record_email_event(jsonb_build_object('type', 'opened', 'ref', '0123456789abcdef', 'club_id', gen_random_uuid(),
    'intent_key', 'k1', 'occurred_at', '2026-12-01T17:06:30Z'), 'on');
  if outcome <> 'skipped' then raise exception 'an unknown club was stored'; end if;
  outcome := public.record_email_event(jsonb_build_object('type', 'opened', 'ref', '0123456789abcdef', 'club_id', club, 'intent_key', 'k1',
    'svix_id', 'msg_2', 'occurred_at', '2026-12-01T17:10:00Z'), 'on');
  if outcome <> 'ok' then raise exception 'opened event was not stored'; end if;
  outcome := public.record_email_event(jsonb_build_object('type', 'clicked', 'ref', '0123456789abcdef', 'club_id', club, 'intent_key', 'k1',
    'svix_id', 'msg_3', 'link_kind', 'task', 'occurred_at', '2026-12-01T17:11:00Z'), 'on');
  if outcome <> 'ok' then raise exception 'clicked event was not stored'; end if;
  outcome := public.record_email_event(jsonb_build_object('type', 'landed', 'ref', '0123456789abcdef', 'club_id', club, 'intent_key', 'k1',
    'occurred_at', '2026-12-01T17:11:05Z'), 'on');
  if outcome <> 'ok' or (select count(*) from public.email_events) <> 6 then raise exception 'landed event was not stored'; end if;

  -- Summary on no data: every key is present, counts are 0, lists are [], medians null.
  summary := public.admin_usage_summary('2000-01-01T00:00:00Z', '2000-02-01T00:00:00Z', false, null);
  expected_keys := array['actions', 'clubs', 'devices', 'email', 'features', 'hours', 'onboarding', 'pages', 'range', 'retention', 'taskFlow', 'totals', 'weekly'];
  if (select array_agg(k order by k) from jsonb_object_keys(summary) k) <> expected_keys
    or (select array_agg(k order by k) from jsonb_object_keys(summary -> 'totals') k) <> array['activeMinutes', 'activeUsers', 'clubs',
      'medianSessionActiveMinutes', 'sessions', 'tasksDone', 'tasksDoneOnTime', 'tasksDoneWithDeadline']
    or (select array_agg(k order by k) from jsonb_object_keys(summary -> 'taskFlow') k) <> array['assignToClaimHoursMedian',
      'claimToDoneHoursMedian', 'gapBetweenActionsMinutesMedian', 'steps']
    or (select array_agg(k order by k) from jsonb_object_keys(summary -> 'email') k) <> array['actedWithin48h', 'bounced', 'clicked',
      'complained', 'delivered', 'landed', 'opened', 'sent']
    or (select array_agg(k order by k) from jsonb_object_keys(summary -> 'retention') k) <> array['cohortUsers', 'day1', 'day14', 'day7']
    or (select array_agg(k order by k) from jsonb_object_keys(summary -> 'onboarding') k) <> array['clubsCreated', 'joinedAndClaimed',
      'joinedAndDone', 'membersJoined']
    or summary -> 'range' <> '{"from":"2000-01-01T00:00:00.000Z","to":"2000-02-01T00:00:00.000Z"}'
    or summary -> 'weekly' <> '[]' or summary -> 'pages' <> '[]' or summary -> 'features' <> '[]' or summary -> 'actions' <> '[]'
    or summary -> 'hours' <> '[]' or summary -> 'devices' <> '[]' or summary #> '{taskFlow,steps}' <> '[]'
    or summary #> '{totals,activeUsers}' <> '0' or summary #> '{totals,activeMinutes}' <> '0' or summary #> '{email,sent}' <> '0'
    or summary #> '{retention,cohortUsers}' <> '0' or summary #> '{onboarding,clubsCreated}' <> '0'
    or summary #> '{totals,medianSessionActiveMinutes}' <> 'null' or summary #> '{taskFlow,claimToDoneHoursMedian}' <> 'null'
    or jsonb_typeof(summary -> 'clubs') <> 'array'
  then raise exception 'empty summary shape is wrong: %', summary; end if;

  -- Sample data in December 2026 (America/Phoenix is UTC-7). The owner's rows and the test club's rows must not count.
  rows := jsonb_build_array(
    jsonb_build_object('occurred_at', '2026-12-01T17:00:00Z', 'user_id', lead_id, 'club_id', club, 'person_id', 'lead', 'session_id', 'sessionaaa1',
      'event', 'session_start', 'props', '{"device":"desktop","referrer":"direct"}'::jsonb, 'device', 'desktop'),
    jsonb_build_object('occurred_at', '2026-12-01T17:00:10Z', 'user_id', lead_id, 'club_id', club, 'person_id', 'lead', 'session_id', 'sessionaaa1',
      'event', 'page_view', 'route', '/tasks'),
    jsonb_build_object('occurred_at', '2026-12-01T17:00:20Z', 'user_id', lead_id, 'club_id', club, 'person_id', 'lead', 'session_id', 'sessionaaa1',
      'event', 'page_view', 'route', '/tasks/:id'),
    jsonb_build_object('occurred_at', '2026-12-01T17:00:30Z', 'user_id', lead_id, 'club_id', club, 'person_id', 'lead', 'session_id', 'sessionaaa1',
      'event', 'session_ping', 'props', '{"activeMs":60000,"visibleMs":60000}'::jsonb),
    jsonb_build_object('occurred_at', '2026-12-01T17:01:00Z', 'user_id', lead_id, 'club_id', club, 'person_id', 'lead', 'session_id', 'sessionaaa1',
      'event', 'session_ping', 'props', '{"activeMs":60000,"visibleMs":90000}'::jsonb),
    jsonb_build_object('occurred_at', '2026-12-01T17:01:30Z', 'user_id', lead_id, 'club_id', club, 'person_id', 'lead', 'session_id', 'sessionaaa1',
      'event', 'feature', 'props', '{"name":"ask_ai","action":"open"}'::jsonb),
    jsonb_build_object('occurred_at', '2026-12-01T17:00:00Z', 'user_id', lead_id, 'club_id', club, 'person_id', 'lead', 'event', 'task_created', 'task_id', 't1'),
    jsonb_build_object('occurred_at', '2026-12-01T17:05:00Z', 'user_id', lead_id, 'club_id', club, 'person_id', 'lead', 'event', 'task_assigned',
      'task_id', 't1', 'template_id', 'tpl', 'step_key', 'book-room'),
    jsonb_build_object('occurred_at', '2026-12-01T17:05:00Z', 'user_id', lead_id, 'club_id', club, 'person_id', 'lead', 'event', 'action',
      'props', '{"type":"sendTaskEmail"}'::jsonb),
    jsonb_build_object('occurred_at', '2026-12-01T17:15:00Z', 'user_id', lead_id, 'club_id', club, 'person_id', 'lead', 'event', 'action',
      'props', '{"type":"sendTaskEmail"}'::jsonb),
    jsonb_build_object('occurred_at', '2026-12-01T19:05:00Z', 'user_id', mate_id, 'club_id', club, 'person_id', 'mate', 'event', 'task_claimed', 'task_id', 't1'),
    jsonb_build_object('occurred_at', '2026-12-02T19:05:00Z', 'user_id', mate_id, 'club_id', club, 'person_id', 'mate', 'event', 'task_done', 'task_id', 't1',
      'template_id', 'tpl', 'step_key', 'book-room', 'props', '{"deadline":"2026-12-03","doneOn":"2026-12-02"}'::jsonb),
    jsonb_build_object('occurred_at', '2026-12-02T20:00:00Z', 'user_id', mate_id, 'club_id', club, 'person_id', 'mate', 'event', 'task_done', 'task_id', 't2',
      'props', '{"deadline":"2026-12-01","doneOn":"2026-12-02"}'::jsonb),
    jsonb_build_object('occurred_at', '2026-12-08T20:00:00Z', 'user_id', mate_id, 'club_id', club, 'person_id', 'mate', 'session_id', 'sessionbbb2',
      'event', 'session_start', 'props', '{"device":"mobile"}'::jsonb, 'device', 'mobile'),
    jsonb_build_object('occurred_at', '2026-12-08T20:00:30Z', 'user_id', mate_id, 'club_id', club, 'person_id', 'mate', 'session_id', 'sessionbbb2',
      'event', 'session_ping', 'props', '{"activeMs":30000,"visibleMs":30000}'::jsonb),
    jsonb_build_object('occurred_at', '2026-12-01T18:00:00Z', 'user_id', admin_id, 'club_id', club, 'session_id', 'sessionccc3',
      'event', 'session_ping', 'props', '{"activeMs":600000}'::jsonb),
    jsonb_build_object('occurred_at', '2026-12-01T18:00:00Z', 'user_id', admin_id, 'club_id', club, 'event', 'task_done', 'task_id', 't9'),
    jsonb_build_object('occurred_at', '2026-12-01T18:00:00Z', 'user_id', tester_id, 'club_id', test_club, 'session_id', 'sessionddd4',
      'event', 'session_start', 'props', '{"device":"tablet"}'::jsonb)
  );
  kept := public.record_usage_events(rows, 'on');
  if kept <> jsonb_array_length(rows) then raise exception 'sample rows were not all kept: %', kept; end if;

  summary := public.admin_usage_summary('2026-11-30T07:00:00Z', '2026-12-31T07:00:00Z', false, null);
  if summary #> '{totals,activeUsers}' <> '2' or summary #> '{totals,sessions}' <> '2' or summary #> '{totals,clubs}' <> '1'
    or summary #> '{totals,activeMinutes}' <> '2.5' or summary #> '{totals,medianSessionActiveMinutes}' <> '1.3'
    or summary #> '{totals,tasksDone}' <> '2' or summary #> '{totals,tasksDoneWithDeadline}' <> '2' or summary #> '{totals,tasksDoneOnTime}' <> '1'
  then raise exception 'summary totals are wrong: %', summary -> 'totals'; end if;
  if summary -> 'weekly' <> '[{"week":"2026-11-30","sessions":1,"tasksDone":2,"activeUsers":2,"activeMinutes":2.0},
      {"week":"2026-12-07","sessions":1,"tasksDone":0,"activeUsers":1,"activeMinutes":0.5}]'::jsonb
  then raise exception 'weekly buckets are wrong: %', summary -> 'weekly'; end if;
  if jsonb_array_length(summary -> 'clubs') <> 1 or summary #>> '{clubs,0,clubId}' <> club::text or summary #> '{clubs,0,members}' <> '2'
    or summary #> '{clubs,0,activeUsers}' <> '2' or summary #> '{clubs,0,tasksDoneOnTime}' <> '1' or summary #> '{clubs,0,isTest}' <> 'false'
    or summary #>> '{clubs,0,lastSeen}' <> '2026-12-08T20:00:30.000Z'
  then raise exception 'club rows are wrong: %', summary -> 'clubs'; end if;
  if summary -> 'pages' <> '[{"route":"/tasks","views":1,"users":1},{"route":"/tasks/:id","views":1,"users":1}]'::jsonb
    or summary -> 'features' <> '[{"name":"ask_ai","uses":1,"users":1}]'::jsonb
    or summary -> 'actions' <> '[{"type":"sendTaskEmail","count":2,"users":1}]'::jsonb
  then raise exception 'pages, features or actions are wrong: %', summary; end if;
  -- Lead: moments 17:00, 17:05 (two rows, one moment), 17:15 -> gaps 5 and 10 minutes. Mate: 19:05, +24 h, +55 min.
  if summary #> '{taskFlow,assignToClaimHoursMedian}' <> '2.00' or summary #> '{taskFlow,claimToDoneHoursMedian}' <> '24.00'
    or summary #> '{taskFlow,gapBetweenActionsMinutesMedian}' <> '32.50'
    or summary #> '{taskFlow,steps}' <> '[{"templateId":"tpl","stepKey":"book-room","done":1,"medianHoursToDone":26.00},
      {"templateId":null,"stepKey":null,"done":1,"medianHoursToDone":null}]'::jsonb
  then raise exception 'task flow is wrong: %', summary -> 'taskFlow'; end if;
  if summary -> 'email' <> '{"sent":1,"delivered":1,"opened":1,"clicked":1,"landed":1,"actedWithin48h":1,"bounced":0,"complained":0}'::jsonb
  then raise exception 'email counts are wrong: %', summary -> 'email'; end if;
  if summary -> 'retention' <> '{"cohortUsers":2,"day1":1,"day7":1,"day14":0}'::jsonb
  then raise exception 'retention is wrong: %', summary -> 'retention'; end if;
  -- 2026-12-01T19:05Z is Tuesday 12:05 in Phoenix.
  -- Pings are left out: Tuesday 10:00 holds 8 of the lead's events, not 10.
  if not summary -> 'hours' @> '[{"dow":2,"hour":12,"events":1},{"dow":2,"hour":10,"events":8}]'::jsonb
  then raise exception 'hours are wrong: %', summary -> 'hours'; end if;
  if summary -> 'devices' <> '[{"device":"desktop","users":1},{"device":"mobile","users":1}]'::jsonb
  then raise exception 'devices are wrong: %', summary -> 'devices'; end if;

  summary := public.admin_usage_summary('2026-11-30T07:00:00Z', '2026-12-31T07:00:00Z', true, null);
  if summary #> '{totals,activeUsers}' <> '3' or summary -> 'devices' @> '[{"device":"tablet","users":1}]'::jsonb is not true
    or jsonb_array_length(summary -> 'clubs') <> 2
  then raise exception 'include_test did not add the test club: %', summary; end if;
  summary := public.admin_usage_summary('2026-11-30T07:00:00Z', '2026-12-31T07:00:00Z', false, test_club);
  if summary #> '{totals,activeUsers}' <> '0' or summary -> 'clubs' <> '[]' or summary #> '{email,sent}' <> '0'
  then raise exception 'club filter leaked rows: %', summary; end if;

  -- Export pages: events and emails by id, sessions by session id; internal rows never appear.
  seen := 0; after := null; pages := 0;
  loop
    page := public.admin_usage_export('events', '2026-11-30T07:00:00Z', '2026-12-31T07:00:00Z', false, null, after, 4);
    seen := seen + jsonb_array_length(page -> 'rows');
    pages := pages + 1;
    if exists (select 1 from jsonb_array_elements(page -> 'rows') r where r ->> 'user_id' = admin_id::text)
    then raise exception 'export included internal rows'; end if;
    exit when page -> 'next' = 'null'::jsonb;
    if (page #>> '{rows,3,id}') <> page ->> 'next' then raise exception 'next is not the last id of the page'; end if;
    after := page ->> 'next';
    if pages > 10 then raise exception 'export did not end'; end if;
  end loop;
  if seen <> (select count(*) from public.usage_events e where not e.is_internal and not e.is_test
               and e.occurred_at >= '2026-11-30T07:00:00Z' and e.occurred_at < '2026-12-31T07:00:00Z')
    or seen <> 15 or pages <> 4
  then raise exception 'event export pages are wrong: % rows in % pages', seen, pages; end if;
  page := public.admin_usage_export('sessions', '2026-11-30T07:00:00Z', '2026-12-31T07:00:00Z', false, null, null, 1);
  if page #>> '{rows,0,session_id}' <> 'sessionaaa1' or page ->> 'next' <> 'sessionaaa1' or page #> '{rows,0,active_ms}' <> '120000'
    or page #> '{rows,0,visible_ms}' <> '150000' or page #> '{rows,0,pings}' <> '2' or page #> '{rows,0,pages}' <> '2'
    or page #>> '{rows,0,device}' <> 'desktop' or page #>> '{rows,0,started_at}' <> '2026-12-01T17:00:00.000Z'
  then raise exception 'session export page 1 is wrong: %', page; end if;
  page := public.admin_usage_export('sessions', '2026-11-30T07:00:00Z', '2026-12-31T07:00:00Z', false, null, 'sessionaaa1', 1);
  if page #>> '{rows,0,session_id}' <> 'sessionbbb2' or page -> 'next' <> 'null'::jsonb
  then raise exception 'session export page 2 is wrong: %', page; end if;
  page := public.admin_usage_export('emails', '2026-11-30T07:00:00Z', '2026-12-31T07:00:00Z', false, null, null, 5000);
  if jsonb_array_length(page -> 'rows') <> 5 or page -> 'next' <> 'null'::jsonb or page #>> '{rows,0,type}' <> 'sent'
    or page #> '{rows,0}' ? 'svix_id'
  then raise exception 'email export is wrong: %', page; end if;
  if jsonb_array_length(public.admin_usage_export('emails', '2026-11-30T07:00:00Z', '2026-12-31T07:00:00Z', true, null, null, 99999) -> 'rows') <> 6
  then raise exception 'email export did not include the test club on request'; end if;
  begin
    perform public.admin_usage_export('tasks', '2026-11-30T07:00:00Z', '2026-12-31T07:00:00Z', false, null, null, 10);
    raise exception 'unknown export kind was accepted';
  exception when invalid_parameter_value then null;
  end;

  -- Onboarding comes from the audit trail written by create_club and join_club in this transaction.
  perform public.record_usage_events(jsonb_build_array(jsonb_build_object('occurred_at', now() + interval '1 minute', 'user_id', mate_id,
    'club_id', club, 'person_id', 'mate', 'event', 'task_claimed', 'task_id', 't3')), 'on');
  summary := public.admin_usage_summary(now() - interval '1 hour', now() + interval '1 hour', false, null);
  if summary -> 'onboarding' <> '{"clubsCreated":1,"membersJoined":1,"joinedAndClaimed":1,"joinedAndDone":0}'::jsonb
  then raise exception 'onboarding is wrong: %', summary -> 'onboarding'; end if;

  -- Retention purge.
  seen := (select count(*) from public.usage_events e where e.occurred_at < '2026-12-02T00:00:00Z')
        + (select count(*) from public.email_events x where x.occurred_at < '2026-12-02T00:00:00Z');
  remaining := (select count(*) from public.usage_events e where e.occurred_at >= '2026-12-02T00:00:00Z');
  deleted := public.purge_usage_before('2026-12-02T00:00:00Z');
  if deleted <> seen or seen <> 14 + 6 then raise exception 'purge deleted % rows, expected %', deleted, seen; end if;
  if exists (select 1 from public.usage_events e where e.occurred_at < '2026-12-02T00:00:00Z')
    or exists (select 1 from public.email_events x where x.occurred_at < '2026-12-02T00:00:00Z')
    or (select count(*) from public.usage_events) <> remaining
  then raise exception 'purge left old rows or removed new ones'; end if;

  -- Browsers get nothing; the server role reads the tables and runs the functions but cannot write the tables directly.
  if has_table_privilege('anon', 'public.usage_events', 'select') or has_table_privilege('authenticated', 'public.email_events', 'select')
    or has_table_privilege('authenticated', 'public.platform_admins', 'select')
    or has_function_privilege('anon', 'public.record_usage_events(jsonb,text)', 'execute')
    or has_function_privilege('authenticated', 'public.admin_usage_summary(timestamptz,timestamptz,boolean,uuid)', 'execute')
    or has_function_privilege('authenticated', 'public.purge_usage_before(timestamptz)', 'execute')
    or has_table_privilege('service_role', 'public.usage_events', 'insert')
    or has_table_privilege('service_role', 'public.email_events', 'update')
    or not has_table_privilege('service_role', 'public.email_events', 'select')
    or not has_table_privilege('service_role', 'public.platform_admins', 'select')
    or not has_function_privilege('service_role', 'public.record_email_event(jsonb,text)', 'execute')
    or not has_function_privilege('service_role', 'public.admin_usage_export(text,timestamptz,timestamptz,boolean,uuid,text,integer)', 'execute')
    or has_function_privilege('service_role', 'public.usage_events_in_range(timestamptz,timestamptz,boolean,uuid)', 'execute')
  then raise exception 'usage privileges are wrong'; end if;
end;
$$;

rollback;
