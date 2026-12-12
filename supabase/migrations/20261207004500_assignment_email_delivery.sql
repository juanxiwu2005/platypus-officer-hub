-- The assignment worker leases only explicit delivery requests. Simulations stay held.
alter table public.notification_outbox
  add column lease_token uuid,
  add column lease_until timestamptz,
  add column first_attempt_at timestamptz,
  add column envelope_fingerprint text,
  add column provider_id text,
  add column last_error text,
  add column finished_at timestamptz;

create index notification_outbox_leases on public.notification_outbox(lease_until, club_id)
  where status = 'processing';

create or replace function public.record_task_outbox(p_club uuid, p_version bigint, p_before jsonb, p_after jsonb)
returns void language sql set search_path = '' as $$
  insert into public.notification_outbox(club_id, kind, intent_key, recipient_id, payload, source_version, status)
  select p_club, 'task_assigned', md5(entry.email::text), entry.email ->> 'toId',
    jsonb_build_object('emailId', entry.email ->> 'id', 'nodeId', entry.email ->> 'nodeId',
                       'senderId', entry.email ->> 'fromId', 'recordedOn', entry.email ->> 'sentOn',
                       'ownerVersion', entry.email -> 'ownerVersion'), p_version,
    case when entry.email -> 'deliveryRequested' = 'true'::jsonb and not c.is_test
      and entry.email ->> 'ownerVersion' ~ '^[0-9]+$' then 'pending' else 'held' end
  from public.clubs c cross join lateral jsonb_array_elements(case when jsonb_typeof(p_after -> 'taskEmails') = 'array'
    then p_after -> 'taskEmails' else '[]'::jsonb end) entry(email)
  where c.id = p_club and nullif(entry.email ->> 'id', '') is not null and nullif(entry.email ->> 'toId', '') is not null
    and nullif(entry.email ->> 'nodeId', '') is not null
    and not exists (
      select 1 from jsonb_array_elements(case when jsonb_typeof(p_before -> 'taskEmails') = 'array'
        then p_before -> 'taskEmails' else '[]'::jsonb end) past(email)
      where past.email ->> 'id' = entry.email ->> 'id'
    )
  on conflict (club_id, kind, intent_key) do nothing;
$$;

create function public.claim_assignment_mail(p_limit integer)
returns table(club_id uuid, intent_key text, lease_token uuid, attempts integer, envelope_fingerprint text)
language plpgsql security definer set search_path = '' as $$
begin
  -- Stop inside the provider's 24-hour idempotency lifetime, including claims abandoned after a send.
  with expired as (
    select o.club_id, o.intent_key from public.notification_outbox o
    where o.kind = 'task_assigned'
      and (o.status = 'pending' or (o.status = 'processing' and o.lease_until <= now()))
      and (o.created_at < now() - interval '23 hours' or o.attempts >= 5)
    order by o.created_at limit 100 for update skip locked
  )
  update public.notification_outbox o set status = 'failed', last_error = 'retry_expired', finished_at = now(),
    lease_token = null, lease_until = null
  from expired e where o.club_id = e.club_id and o.kind = 'task_assigned' and o.intent_key = e.intent_key;

  return query
  with ready as (
    select o.club_id, o.intent_key from public.notification_outbox o
    where o.kind = 'task_assigned'
      and (o.status = 'pending' and o.next_attempt_at <= now() or o.status = 'processing' and o.lease_until <= now())
      and o.created_at >= now() - interval '23 hours' and o.attempts < 5
    order by o.next_attempt_at, o.club_id, o.intent_key
    limit greatest(0, least(coalesce(p_limit, 0), 4)) for update skip locked
  )
  update public.notification_outbox o set status = 'processing', attempts = o.attempts + 1,
    lease_token = gen_random_uuid(), lease_until = now() + interval '60 seconds', first_attempt_at = coalesce(o.first_attempt_at, now())
  from ready r where o.club_id = r.club_id and o.kind = 'task_assigned' and o.intent_key = r.intent_key
  returning o.club_id, o.intent_key, o.lease_token, o.attempts, o.envelope_fingerprint;
end;
$$;

-- Only the leased job can resolve Supabase Auth's confirmed address. Task ownership is checked again at send time.
create function public.assignment_mail_recipient(p_club uuid, p_intent text, p_lease uuid)
returns jsonb language sql stable security definer set search_path = '' as $$
  select jsonb_build_object('address', u.email, 'taskId', task.node ->> 'id', 'eventId', task.node ->> 'eventId')
  from public.notification_outbox o join public.clubs c on c.id = o.club_id
  join public.club_members m on m.club_id = o.club_id and m.person_id = o.recipient_id
  join auth.users u on u.id = m.user_id and u.email_confirmed_at is not null and nullif(u.email, '') is not null
  cross join lateral jsonb_array_elements(case when jsonb_typeof(c.state -> 'nodes') = 'array' then c.state -> 'nodes' else '[]'::jsonb end) task(node)
  where o.club_id = p_club and o.kind = 'task_assigned' and o.intent_key = p_intent
    and o.status = 'processing' and o.lease_token = p_lease and o.lease_until > now() and not c.is_test
    and task.node ->> 'id' = o.payload ->> 'nodeId' and task.node ->> 'ownerId' = o.recipient_id
    and coalesce(task.node ->> 'ownerVersion', '0') = o.payload ->> 'ownerVersion'
    and task.node ->> 'status' is distinct from 'done'
    and exists (select 1 from jsonb_array_elements(case when jsonb_typeof(c.state -> 'people') = 'array'
      then c.state -> 'people' else '[]'::jsonb end) person(entry) where person.entry ->> 'id' = o.recipient_id
      and nullif(person.entry ->> 'leftOn', '') is null and nullif(person.entry ->> 'incomingFor', '') is null)
  limit 1;
$$;

create function public.prepare_assignment_mail(p_club uuid, p_intent text, p_lease uuid, p_fingerprint text)
returns boolean language sql security definer set search_path = '' as $$
  with changed as (
    update public.notification_outbox o set envelope_fingerprint = p_fingerprint
    where o.club_id = p_club and o.kind = 'task_assigned' and o.intent_key = p_intent
      and o.status = 'processing' and o.lease_token = p_lease and o.lease_until > now()
      and p_fingerprint ~ '^[0-9a-f]{64}$' and (o.envelope_fingerprint is null or o.envelope_fingerprint = p_fingerprint)
    returning 1
  ) select exists(select 1 from changed);
$$;

create function public.finish_assignment_mail(p_club uuid, p_intent text, p_lease uuid, p_outcome text,
  p_provider_id text default null, p_error text default null, p_retry_seconds integer default null)
returns boolean language sql security definer set search_path = '' as $$
  with changed as (
    update public.notification_outbox o set status = p_outcome, lease_token = null, lease_until = null,
      next_attempt_at = case when p_outcome = 'pending' then now() + make_interval(secs => greatest(15, least(3600, coalesce(p_retry_seconds, 60)))) else o.next_attempt_at end,
      finished_at = case when p_outcome in ('accepted', 'failed') then now() end,
      provider_id = case when p_outcome = 'accepted' then left(p_provider_id, 100) end, last_error = left(p_error, 60)
    where o.club_id = p_club and o.kind = 'task_assigned' and o.intent_key = p_intent
      and o.status = 'processing' and o.lease_token = p_lease and o.lease_until > now()
      and p_outcome in ('pending', 'accepted', 'failed')
      and (p_outcome <> 'accepted' or (o.envelope_fingerprint is not null and nullif(p_provider_id, '') is not null))
    returning 1
  ) select exists(select 1 from changed);
$$;

revoke all on function public.claim_assignment_mail(integer), public.assignment_mail_recipient(uuid,text,uuid),
  public.prepare_assignment_mail(uuid,text,uuid,text), public.finish_assignment_mail(uuid,text,uuid,text,text,text,integer)
  from public, anon, authenticated;
grant execute on function public.claim_assignment_mail(integer), public.assignment_mail_recipient(uuid,text,uuid),
  public.prepare_assignment_mail(uuid,text,uuid,text), public.finish_assignment_mail(uuid,text,uuid,text,text,text,integer)
  to service_role;
notify pgrst, 'reload schema';
