-- Daily reminder digests share the durable notification queue with explicit mail.
-- Preview and production share this database (Juanxi 2026-12-12: on Preview mail goes only to the allowlisted addresses; in
-- production that limit is removed). Every queue function therefore takes p_test, the calling job's scope: the Preview job
-- (PLATYPUS_MAIL_ALLOWLIST set) passes true and may queue, claim, prepare, finish and count only test clubs (clubs.is_test); the
-- production job passes false and may touch only real clubs. A null scope touches nothing.
alter table public.notification_outbox drop constraint notification_outbox_kind_check;
alter table public.notification_outbox add constraint notification_outbox_kind_check
  check (kind in ('task_assigned', 'reminder_digest', 'handover_invite'));

create or replace function public.phase_a_private_fields()
returns text[] language sql immutable set search_path = '' as $$
  select array[
    'asuId', 'calendarLink', 'careerGoal', 'interests', 'expectations',
    'busyWeeks', 'personalBufferDays', 'personalBufferEnabled', 'latestStartReminderDelay',
    'latestStartExtraWorkdays', 'reminderEmailConsent', 'retainBufferAtHandoff', 'bufferHistoryFrom', 'weeklyAvailabilityHistory'
  ]::text[];
$$;

create function public.reminder_mail_targets(p_club uuid)
returns table(person_id text, address text)
language sql stable security definer set search_path = '' as $$
  select m.person_id, u.email::text
  from public.club_members m join auth.users u on u.id = m.user_id
  where m.club_id = p_club and u.email_confirmed_at is not null
    and nullif(u.email, '') is not null and (u.banned_until is null or u.banned_until <= now());
$$;

create function public.reminder_mail_prior_assignments(p_club uuid, p_from timestamptz)
returns table(recipient_id text, node_id text, owner_version text)
language sql stable security definer set search_path = '' as $$
  select o.recipient_id, o.payload ->> 'nodeId', o.payload ->> 'ownerVersion'
  from public.notification_outbox o where o.club_id = p_club and o.kind = 'task_assigned'
    and o.status in ('accepted', 'delivered') and o.finished_at >= p_from;
$$;

create function public.uses_daily_reminder_mail(p_club uuid)
returns boolean language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.clubs c where c.id = p_club and c.state #>> '{org,settings,reminderMode}' = 'auto_email');
$$;

-- One row per club, person and club day. With p_error the day's email is recorded as not sent, with its reason (no, malformed or
-- reserved address, an unverified address, no consent, outside the Preview allowlist), instead of being queued.
create function public.enqueue_reminder_mail(p_club uuid, p_version bigint, p_person text, p_day date, p_test boolean,
  p_error text default null)
returns boolean language sql security definer set search_path = '' as $$
  with inserted as (
    insert into public.notification_outbox(club_id, kind, intent_key, recipient_id, payload, source_version, status,
      last_error, finished_at)
    select c.id, 'reminder_digest', p_day::text || '/' || p_person, p_person, jsonb_build_object('day', p_day), c.version,
      case when p_error is null then 'pending' else 'failed' end, p_error, case when p_error is not null then now() end
    from public.clubs c
    where c.id = p_club and c.version = p_version
      and c.state #>> '{org,settings,reminderMode}' = 'auto_email' and c.is_test = p_test
      and (p_error is null or p_error ~ '^[a-z_]{1,60}$')
      and exists (select 1 from public.club_members m where m.club_id = p_club and m.person_id = p_person)
    on conflict (club_id, kind, intent_key) do nothing
    returning 1
  ) select exists (select 1 from inserted);
$$;

create function public.claim_reminder_mail(p_limit integer, p_test boolean)
returns table(club_id uuid, intent_key text, recipient_id text, day text, lease_token uuid, attempts integer, envelope_fingerprint text)
language plpgsql security definer set search_path = '' as $$
begin
  if p_test is null then return; end if;
  -- Only this job's clubs: a Preview run never expires, claims or fails a real club's row, and production never a test club's.
  with expired as (
    select o.club_id, o.intent_key from public.notification_outbox o join public.clubs c on c.id = o.club_id and c.is_test = p_test
    where o.kind = 'reminder_digest'
      and (o.status = 'pending' or (o.status = 'processing' and o.lease_until <= now()))
      and (o.created_at < now() - interval '23 hours' or o.attempts >= 5)
    order by o.created_at limit 100 for update of o skip locked
  )
  update public.notification_outbox o set status = 'failed', last_error = 'retry_expired', finished_at = now(),
    lease_token = null, lease_until = null
  from expired e where o.club_id = e.club_id and o.kind = 'reminder_digest' and o.intent_key = e.intent_key;

  return query
  with ready as (
    select o.club_id, o.intent_key from public.notification_outbox o join public.clubs c on c.id = o.club_id and c.is_test = p_test
    where o.kind = 'reminder_digest'
      and (o.status = 'pending' and o.next_attempt_at <= now() or o.status = 'processing' and o.lease_until <= now())
      and o.created_at >= now() - interval '23 hours' and o.attempts < 5
    order by o.next_attempt_at, o.club_id, o.intent_key
    limit greatest(0, least(coalesce(p_limit, 0), 4)) for update of o skip locked
  )
  update public.notification_outbox o set status = 'processing', attempts = o.attempts + 1,
    lease_token = gen_random_uuid(), lease_until = now() + interval '60 seconds',
    first_attempt_at = coalesce(o.first_attempt_at, now())
  from ready r where o.club_id = r.club_id and o.kind = 'reminder_digest' and o.intent_key = r.intent_key
  returning o.club_id, o.intent_key, o.recipient_id, o.payload ->> 'day', o.lease_token, o.attempts, o.envelope_fingerprint;
end;
$$;

create function public.prepare_reminder_mail(p_club uuid, p_intent text, p_lease uuid, p_version bigint,
  p_address text, p_fingerprint text, p_test boolean)
returns boolean language sql security definer set search_path = '' as $$
  with prepared as (
    update public.notification_outbox o set envelope_fingerprint = p_fingerprint
    from public.clubs c
    where o.club_id = p_club and o.kind = 'reminder_digest' and o.intent_key = p_intent
      and o.status = 'processing' and o.lease_token = p_lease and o.lease_until > now()
      and c.id = o.club_id and c.version = p_version and c.state #>> '{org,settings,reminderMode}' = 'auto_email'
      and c.is_test = p_test
      and exists (select 1 from public.reminder_mail_targets(p_club) t
        where t.person_id = o.recipient_id and lower(t.address) = lower(p_address))
      and p_fingerprint ~ '^[0-9a-f]{64}$' and (o.envelope_fingerprint is null or o.envelope_fingerprint = p_fingerprint)
    returning 1
  ) select exists (select 1 from prepared);
$$;

-- A provider acceptance and the matching history change commit together. All writes lock the club before its outbox.
create function public.finish_reminder_mail(p_club uuid, p_intent text, p_lease uuid, p_outcome text,
  p_provider_id text, p_error text, p_retry_seconds integer, p_digest jsonb, p_deliveries jsonb, p_test boolean)
returns boolean language plpgsql security definer set search_path = '' as $$
declare
  club public.clubs;
  job public.notification_outbox;
  document jsonb;
  runtime jsonb;
  digest_id text;
  base_sequence bigint;
  send_snapshot jsonb;
  deliveries jsonb;
  entry_count integer;
  urgent_count integer;
begin
  if p_outcome is null or p_outcome not in ('pending', 'accepted', 'failed') or p_test is null then return false; end if;
  if p_outcome = 'accepted' then
    select c.* into club from public.clubs c where c.id = p_club and c.is_test = p_test for update;
    if not found then return false; end if;
  elsif not exists (select 1 from public.clubs c where c.id = p_club and c.is_test = p_test) then
    return false;
  end if;
  select o.* into job from public.notification_outbox o where o.club_id = p_club
    and o.kind = 'reminder_digest' and o.intent_key = p_intent and o.status = 'processing'
    and o.lease_token = p_lease and o.lease_until > now() for update;
  if not found then return false; end if;

  if p_outcome = 'accepted' then
    if nullif(p_provider_id, '') is null or job.envelope_fingerprint is null
      or jsonb_typeof(p_digest) is distinct from 'object' or jsonb_typeof(p_deliveries) is distinct from 'array'
      or p_digest ->> 'recipientId' is distinct from job.recipient_id then return false; end if;
    entry_count := jsonb_array_length(p_deliveries);
    urgent_count := case when jsonb_typeof(p_digest -> 'urgentNodeIds') = 'array'
      then jsonb_array_length(p_digest -> 'urgentNodeIds') else 0 end;
    if entry_count + urgent_count < 1 or entry_count > 8 or urgent_count > 8 or exists (
      select 1 from jsonb_array_elements(p_deliveries) d
      where d ->> 'recipientId' is distinct from job.recipient_id or d ->> 'ownerId' is distinct from job.recipient_id
    ) then return false; end if;
    document := public.club_workspace_record(club) -> 'state';
    runtime := document -> 'reminderRuntime';
    if jsonb_typeof(runtime -> 'sequence') is distinct from 'number' then return false; end if;
    base_sequence := (runtime ->> 'sequence')::bigint;
    digest_id := 'reminder-digest:' || (base_sequence + 1)::text;
    send_snapshot := jsonb_build_object('sentOn', job.payload ->> 'day', 'via', 'automatic',
      'providerId', left(p_provider_id, 100), 'acceptedAt', now());
    select jsonb_agg(entry || send_snapshot || jsonb_build_object('id', 'reminder-delivery:' || (base_sequence + 1 + position)::text,
      'sequence', base_sequence + 1 + position, 'digestId', digest_id, 'outcome', 'accepted') order by position)
      into deliveries from jsonb_array_elements(p_deliveries) with ordinality as items(entry, position);
    runtime := runtime || jsonb_build_object('sequence', base_sequence + 1 + entry_count,
      'deliveries', (runtime -> 'deliveries') || coalesce(deliveries, '[]'::jsonb),
      'digests', coalesce(runtime -> 'digests', '[]'::jsonb) || jsonb_build_array(p_digest || send_snapshot || jsonb_build_object('id', digest_id)));
    if public.write_club_document(p_club, club.version, jsonb_set(document, '{reminderRuntime}', runtime), club.name) is null then
      return false;
    end if;
  end if;

  update public.notification_outbox o set status = p_outcome, lease_token = null, lease_until = null,
    next_attempt_at = case when p_outcome = 'pending'
      then now() + make_interval(secs => greatest(15, least(3600, coalesce(p_retry_seconds, 60)))) else o.next_attempt_at end,
    finished_at = case when p_outcome in ('accepted', 'failed') then now() end,
    provider_id = case when p_outcome = 'accepted' then left(p_provider_id, 100) end, last_error = left(p_error, 60)
  where o.club_id = p_club and o.kind = 'reminder_digest' and o.intent_key = p_intent;
  return true;
end;
$$;

-- The daily cap counts emails of either kind that the provider accepted for this job's clubs only, so Preview tests and
-- production never use up each other's cap.
create function public.reminder_mail_sent_count(p_since timestamptz, p_limit integer, p_test boolean)
returns integer language sql stable security definer set search_path = '' as $$
  select count(*)::integer from (
    select 1 from public.notification_outbox o join public.clubs c on c.id = o.club_id and c.is_test = p_test
    where o.kind in ('task_assigned', 'reminder_digest') and o.status in ('accepted', 'delivered') and o.finished_at >= p_since
    limit greatest(0, least(coalesce(p_limit, 0), 100000))
  ) counted;
$$;

revoke all on function public.reminder_mail_targets(uuid), public.reminder_mail_prior_assignments(uuid,timestamptz),
  public.uses_daily_reminder_mail(uuid), public.enqueue_reminder_mail(uuid,bigint,text,date,boolean,text),
  public.claim_reminder_mail(integer,boolean), public.prepare_reminder_mail(uuid,text,uuid,bigint,text,text,boolean),
  public.finish_reminder_mail(uuid,text,uuid,text,text,text,integer,jsonb,jsonb,boolean),
  public.reminder_mail_sent_count(timestamptz,integer,boolean) from public, anon, authenticated;
grant execute on function public.reminder_mail_targets(uuid), public.reminder_mail_prior_assignments(uuid,timestamptz),
  public.uses_daily_reminder_mail(uuid), public.enqueue_reminder_mail(uuid,bigint,text,date,boolean,text),
  public.claim_reminder_mail(integer,boolean), public.prepare_reminder_mail(uuid,text,uuid,bigint,text,text,boolean),
  public.finish_reminder_mail(uuid,text,uuid,text,text,text,integer,jsonb,jsonb,boolean),
  public.reminder_mail_sent_count(timestamptz,integer,boolean) to service_role;
notify pgrst, 'reload schema';
