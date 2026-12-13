-- Daily reminder emails (owner decision, 2026-12-12 America/Phoenix; docs/reminders/DAILY_EMAIL.md). The scheduled job
-- netlify/functions/reminder-email.mts records each person's one reminder email of the club day and sends it through Resend.
--   * notification_outbox accepts a second kind, 'reminder_digest': one intent per club, person and club day
--     (intent_key '<YYYY-MM-DD>/<person id>'), so retries and overlapping runs never send twice.
--   * save_reminder_mail: the job's compare-and-swap write of the club document, its audit row (actor system:reminders, no
--     account) and its new intents, in one transaction. A null state adds only the intents, still checked against the version.
--   * claim / prepare / finish: the same lease, fingerprint and retry rules as the assignment email, for the reminder kind.
-- The job decides 'held' for a test club with no PLATYPUS_MAIL_ALLOWLIST; a held intent is never claimed.
--   * Preview and production share this database. Every function takes p_test, the calling job's scope: the Preview job
--     (PLATYPUS_MAIL_ALLOWLIST set) passes true and may write, claim and count only test clubs (clubs.is_test); the production job
--     passes false and may touch only the other clubs. So a Preview run never claims, fails or marks a real club's reminder, and a
--     production run never mails a test club.

alter table public.notification_outbox drop constraint notification_outbox_kind_check;
alter table public.notification_outbox add constraint notification_outbox_kind_check
  check (kind in ('task_assigned', 'reminder_digest'));

create function public.save_reminder_mail(p_club uuid, p_from bigint, p_state jsonb, p_name text, p_intents jsonb, p_test boolean)
returns bigint language plpgsql security definer set search_path = '' as $$
declare v_version bigint;
begin
  perform 1 from public.clubs c where c.id = p_club and c.version = p_from and p_test is not null and c.is_test = p_test for update;
  if not found then return null; end if;
  if p_state is null then
    v_version := p_from;
  else
    v_version := public.write_club_document(p_club, p_from, p_state, p_name);
    if v_version is null then return null; end if;
    insert into public.audit_events (club_id, actor_user_id, person_id, kind, detail)
    values (p_club, null, 'system:reminders', 'actions_saved',
      jsonb_build_object('from', p_from, 'to', v_version, 'actions', jsonb_build_array('reminderEmail')));
  end if;
  insert into public.notification_outbox(club_id, kind, intent_key, recipient_id, payload, source_version, status)
  select p_club, 'reminder_digest', i.entry ->> 'intentKey', i.entry ->> 'recipientId', i.entry -> 'payload', v_version, i.entry ->> 'status'
  from jsonb_array_elements(case when jsonb_typeof(p_intents) = 'array' then p_intents else '[]'::jsonb end) i(entry)
  where (i.entry ->> 'intentKey') ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}/.{1,100}$'
    and nullif(i.entry ->> 'recipientId', '') is not null and char_length(i.entry ->> 'recipientId') <= 100
    and i.entry ->> 'intentKey' = left(i.entry ->> 'intentKey', 11) || (i.entry ->> 'recipientId')
    and jsonb_typeof(i.entry -> 'payload') = 'object' and nullif(i.entry -> 'payload' ->> 'emailKey', '') is not null
    and i.entry ->> 'status' in ('pending', 'held')
  on conflict (club_id, kind, intent_key) do nothing;
  return v_version;
end;
$$;

create function public.claim_reminder_mail(p_limit integer, p_test boolean)
returns table(club_id uuid, intent_key text, lease_token uuid, attempts integer, envelope_fingerprint text, payload jsonb)
language plpgsql security definer set search_path = '' as $$
begin
  if p_test is null then return; end if;
  -- Stop inside the provider's 24-hour idempotency lifetime, including claims abandoned after a send. Only this job's clubs.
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
    lease_token = gen_random_uuid(), lease_until = now() + interval '60 seconds', first_attempt_at = coalesce(o.first_attempt_at, now())
  from ready r where o.club_id = r.club_id and o.kind = 'reminder_digest' and o.intent_key = r.intent_key
  returning o.club_id, o.intent_key, o.lease_token, o.attempts, o.envelope_fingerprint, o.payload;
end;
$$;

create function public.prepare_reminder_mail(p_club uuid, p_intent text, p_lease uuid, p_fingerprint text)
returns boolean language sql security definer set search_path = '' as $$
  with changed as (
    update public.notification_outbox o set envelope_fingerprint = p_fingerprint
    where o.club_id = p_club and o.kind = 'reminder_digest' and o.intent_key = p_intent
      and o.status = 'processing' and o.lease_token = p_lease and o.lease_until > now()
      and p_fingerprint ~ '^[0-9a-f]{64}$' and (o.envelope_fingerprint is null or o.envelope_fingerprint = p_fingerprint)
    returning 1
  ) select exists(select 1 from changed);
$$;

create function public.finish_reminder_mail(p_club uuid, p_intent text, p_lease uuid, p_outcome text,
  p_provider_id text default null, p_error text default null, p_retry_seconds integer default null)
returns boolean language sql security definer set search_path = '' as $$
  with changed as (
    update public.notification_outbox o set status = p_outcome, lease_token = null, lease_until = null,
      next_attempt_at = case when p_outcome = 'pending' then now() + make_interval(secs => greatest(15, least(3600, coalesce(p_retry_seconds, 60)))) else o.next_attempt_at end,
      finished_at = case when p_outcome in ('accepted', 'failed') then now() end,
      provider_id = case when p_outcome = 'accepted' then left(p_provider_id, 100) end, last_error = left(p_error, 60)
    where o.club_id = p_club and o.kind = 'reminder_digest' and o.intent_key = p_intent
      and o.status = 'processing' and o.lease_token = p_lease and o.lease_until > now()
      and p_outcome in ('pending', 'accepted', 'failed')
      and (p_outcome <> 'accepted' or (o.envelope_fingerprint is not null and nullif(p_provider_id, '') is not null))
    returning 1
  ) select exists(select 1 from changed);
$$;

-- The daily cap counts the emails of both kinds that the provider accepted for this job's clubs only, so Preview tests and
-- production never use up each other's cap.
create function public.reminder_mail_sent_count(p_since timestamptz, p_limit integer, p_test boolean)
returns integer language sql stable security definer set search_path = '' as $$
  select count(*)::integer from (
    select 1 from public.notification_outbox o join public.clubs c on c.id = o.club_id and c.is_test = p_test
    where o.kind in ('task_assigned', 'reminder_digest') and o.status in ('accepted', 'delivered') and o.finished_at >= p_since
    limit greatest(0, least(coalesce(p_limit, 0), 100000))
  ) counted;
$$;

revoke all on function public.save_reminder_mail(uuid,bigint,jsonb,text,jsonb,boolean), public.claim_reminder_mail(integer,boolean),
  public.prepare_reminder_mail(uuid,text,uuid,text), public.finish_reminder_mail(uuid,text,uuid,text,text,text,integer),
  public.reminder_mail_sent_count(timestamptz,integer,boolean)
  from public, anon, authenticated;
grant execute on function public.save_reminder_mail(uuid,bigint,jsonb,text,jsonb,boolean), public.claim_reminder_mail(integer,boolean),
  public.prepare_reminder_mail(uuid,text,uuid,text), public.finish_reminder_mail(uuid,text,uuid,text,text,text,integer),
  public.reminder_mail_sent_count(timestamptz,integer,boolean)
  to service_role;
notify pgrst, 'reload schema';
